import { randomUUID } from "node:crypto";
import { mkdir, readFile, readdir, rename, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import type {
  ExternalChatRecord,
  ExternalChatSource,
  ExternalChatSummary,
  ExternalChatTurn,
  UpsertExternalChatRequest,
} from "@codexly/protocol";

const EXTERNAL_CHAT_ID_PATTERN = /^ext-[\da-f-]{36}$/u;
const MAX_STORED_CHATS = 300;
const MAX_TURN_TEXT_CHARS = 80_000;
const SOURCE_KEYWORDS: Readonly<Record<ExternalChatSource, readonly string[]>> = {
  chatgpt: ["chatgpt", "gpt", "openai", "chatgpt 网页"],
  deepseek: ["deepseek", "ds", "deepseek 网页"],
  gemini: ["gemini", "google", "gemini 网页"],
  web: ["web", "网页", "网页对话"],
};

export function normalizeExternalSourceUrl(rawUrl?: string): string {
  const trimmed = rawUrl?.trim() ?? "";
  if (trimmed === "") return "";
  try {
    const parsed = new URL(trimmed);
    parsed.hash = "";
    const cleaned = parsed.toString();
    return cleaned.endsWith("/") && parsed.pathname !== "/" ? cleaned.slice(0, -1) : cleaned;
  } catch {
    return trimmed.split("#", 1)[0]?.replace(/\/+$/u, "") ?? "";
  }
}

function cleanTitleText(rawTitle: string | undefined): string {
  if (!rawTitle) return "";
  return rawTitle
    .replace(/\s+/gu, " ")
    .replace(/\s*[-|·—]\s*(ChatGPT|OpenAI|DeepSeek|Google Gemini|Gemini)\s*$/iu, "")
    .trim();
}

export function deriveExternalChatTitle(
  rawTitle: string | undefined,
  turns: readonly ExternalChatTurn[],
): string {
  const cleaned = cleanTitleText(rawTitle);
  const genericTitles = new Set([
    "chatgpt",
    "new chat",
    "gemini",
    "deepseek",
    "google gemini",
    "新对话",
  ]);
  if (cleaned.length > 0 && !genericTitles.has(cleaned.toLowerCase())) {
    return cleaned.slice(0, 120);
  }
  const firstUser = turns.find((turn) => turn.user.trim().length > 0)?.user.trim() ?? "";
  if (firstUser.length > 0) {
    const snippet = firstUser.replace(/\s+/gu, " ").slice(0, 28).trim();
    return snippet.length > 0 ? snippet : "外部网页对话";
  }
  return "外部网页对话";
}

function sanitizeTurns(turns: readonly ExternalChatTurn[]): ExternalChatTurn[] {
  const normalized: ExternalChatTurn[] = [];
  for (const turn of turns) {
    const user = turn.user.trim().slice(0, MAX_TURN_TEXT_CHARS);
    const assistant = turn.assistant.trim().slice(0, MAX_TURN_TEXT_CHARS);
    if (user.length === 0 && assistant.length === 0) continue;
    normalized.push({ assistant, user });
  }
  if (normalized.length === 0) {
    throw new TypeError("External chat must contain at least one non-empty turn");
  }
  return normalized;
}

function summarizeRecord(record: ExternalChatRecord): ExternalChatSummary {
  return {
    id: record.id,
    source: record.source,
    sourceUrl: record.sourceUrl,
    title: record.title,
    turnCount: record.turnCount,
    updatedAt: record.updatedAt,
  };
}

export class ExternalChatStore {
  readonly #directory: string;
  #writeChain: Promise<void> = Promise.resolve();

  public constructor(baseDirectory: string) {
    this.#directory = join(baseDirectory, "external-chats");
  }

  public async list(
    options: Readonly<{ searchTerm?: string; limit?: number }> = {},
  ): Promise<ExternalChatSummary[]> {
    const records = await this.#readAllRecords();
    const limit = Math.max(1, Math.min(100, options.limit ?? 12));
    const needle = options.searchTerm?.trim().toLowerCase() ?? "";
    const filtered =
      needle.length === 0
        ? records
        : records.filter((record) => {
            if (record.title.toLowerCase().includes(needle)) return true;
            return SOURCE_KEYWORDS[record.source].some((keyword) => keyword.includes(needle));
          });
    return filtered.slice(0, limit).map(summarizeRecord);
  }

  public async read(id: string): Promise<ExternalChatRecord | undefined> {
    if (!EXTERNAL_CHAT_ID_PATTERN.test(id)) return undefined;
    try {
      const content = await readFile(join(this.#directory, `${id}.json`), "utf8");
      return JSON.parse(content) as ExternalChatRecord;
    } catch (error: unknown) {
      if (
        error !== null &&
        typeof error === "object" &&
        "code" in error &&
        error.code === "ENOENT"
      ) {
        return undefined;
      }
      throw error;
    }
  }

  public upsert(input: UpsertExternalChatRequest): Promise<ExternalChatRecord> {
    const next = this.#writeChain.then(() => this.#upsertInternal(input));
    this.#writeChain = next.then(
      () => undefined,
      () => undefined,
    );
    return next;
  }

  public async remove(id: string): Promise<boolean> {
    if (!EXTERNAL_CHAT_ID_PATTERN.test(id)) return false;
    try {
      await rm(join(this.#directory, `${id}.json`), { force: false });
      return true;
    } catch (error: unknown) {
      if (
        error !== null &&
        typeof error === "object" &&
        "code" in error &&
        error.code === "ENOENT"
      ) {
        return false;
      }
      throw error;
    }
  }

  async #readAllRecords(): Promise<ExternalChatRecord[]> {
    const entries = await readdir(this.#directory).catch((error: unknown) => {
      if (
        error !== null &&
        typeof error === "object" &&
        "code" in error &&
        error.code === "ENOENT"
      ) {
        return [];
      }
      throw error;
    });
    const records: ExternalChatRecord[] = [];
    for (const entry of entries) {
      if (!entry.endsWith(".json")) continue;
      try {
        const raw = await readFile(join(this.#directory, entry), "utf8");
        const parsed = JSON.parse(raw) as ExternalChatRecord;
        if (typeof parsed.id === "string" && EXTERNAL_CHAT_ID_PATTERN.test(parsed.id)) {
          records.push(parsed);
        }
      } catch {
        // Ignore corrupted individual external chat files without blocking search.
      }
    }
    records.sort((left, right) => Date.parse(right.updatedAt) - Date.parse(left.updatedAt));
    return records;
  }

  async #upsertInternal(input: UpsertExternalChatRequest): Promise<ExternalChatRecord> {
    const turns = sanitizeTurns(input.turns);
    const sourceUrl = normalizeExternalSourceUrl(input.sourceUrl);
    const title = deriveExternalChatTitle(input.title, turns);
    await mkdir(this.#directory, { recursive: true });
    const records = await this.#readAllRecords();
    const existing =
      sourceUrl.length > 0
        ? records.find((item) => item.source === input.source && item.sourceUrl === sourceUrl)
        : undefined;
    const id = existing?.id ?? `ext-${randomUUID()}`;
    const record: ExternalChatRecord = {
      id,
      source: input.source,
      sourceUrl,
      title,
      turnCount: turns.length,
      turns,
      updatedAt: new Date().toISOString(),
    };
    const target = join(this.#directory, `${id}.json`);
    const temporary = `${target}.${randomUUID()}.tmp`;
    try {
      await writeFile(temporary, JSON.stringify(record), "utf8");
      await rename(temporary, target);
    } catch (error) {
      await rm(temporary, { force: true });
      throw error;
    }
    if (existing === undefined && records.length >= MAX_STORED_CHATS) {
      const obsolete = records.slice(MAX_STORED_CHATS - 1);
      await Promise.all(
        obsolete.map((item) => rm(join(this.#directory, `${item.id}.json`), { force: true })),
      );
    }
    return record;
  }
}
