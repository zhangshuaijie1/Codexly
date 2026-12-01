import type {
  AgentTask,
  AgentTurn,
  ExternalChatRecord,
  ExternalChatSource,
} from "@codexly/protocol";
import { v4 as createUuid } from "uuid";
import type { PromptInputAttachment } from "../../../shared/components/agent/prompt-input.js";
import type { CodexlyMutationClient } from "../../projects/project-queries.js";

const DEFAULT_MAX_REFERENCE_CHARS = 24_000;
const MAX_TURN_PART_CHARS = 6_000;

export function engineShortLabel(engine?: string): string {
  if (!engine || engine === "codex") return "Codex";
  if (engine === "claude") return "Claude";
  if (engine === "antigravity" || engine === "acp-antigravity-acp") return "Gemini";
  if (engine === "acp-codefree-o") return "CodeFree";
  if (engine === "acp-opencode") return "OpenCode";
  const stripped = engine.replace(/^acp-/u, "").replace(/-acp$/u, "");
  return stripped.charAt(0).toUpperCase() + stripped.slice(1);
}

export function externalChatSourceLabel(source: ExternalChatSource, isChinese = true): string {
  if (source === "chatgpt") return isChinese ? "ChatGPT 网页" : "ChatGPT Web";
  if (source === "gemini") return isChinese ? "Gemini 网页" : "Gemini Web";
  if (source === "deepseek") return isChinese ? "DeepSeek 网页" : "DeepSeek Web";
  return isChinese ? "网页对话" : "Web Chat";
}

function sanitizeAttachmentPart(value: string, maxLength: number): string {
  return value.replace(/[\\/:*?"<>|\r\n[\]]+/gu, " ").trim().slice(0, maxLength);
}

function truncateSegment(text: string, limit: number, suffix: string): string {
  const trimmed = text.trim();
  if (trimmed.length <= limit) return trimmed;
  return `${trimmed.slice(0, Math.max(0, limit - suffix.length)).trimEnd()}${suffix}`;
}

function formatTurnBlock(
  turn: AgentTurn,
  index: number,
  isChinese: boolean,
  truncatedSuffix: string,
): string | null {
  const userTexts = turn.items
    .filter(
      (item): item is Extract<AgentTurn["items"][number], { type: "message" }> =>
        item.type === "message" && item.role === "user",
    )
    .map((item) => item.text.trim())
    .filter(Boolean);

  const assistantMessages = turn.items.filter(
    (item): item is Extract<AgentTurn["items"][number], { type: "message" }> =>
      item.type === "message" && item.role === "assistant",
  );
  const finalMessages = assistantMessages.filter((item) => item.phase === "final_answer");
  const effectiveAssistant = (finalMessages.length > 0 ? finalMessages : assistantMessages)
    .map((item) => item.text.trim())
    .filter(Boolean);

  const changedFiles = [
    ...new Set(
      turn.items.flatMap((item) =>
        item.type === "file_change" ? item.changes.map((change) => change.path) : [],
      ),
    ),
  ];

  if (userTexts.length === 0 && effectiveAssistant.length === 0) return null;

  const lines = [`## ${isChinese ? `第 ${String(index + 1)} 轮` : `Turn ${String(index + 1)}`}`];
  if (userTexts.length > 0) {
    lines.push(
      `### ${isChinese ? "用户" : "User"}`,
      truncateSegment(userTexts.join("\n\n"), MAX_TURN_PART_CHARS, truncatedSuffix),
    );
  }
  if (effectiveAssistant.length > 0) {
    lines.push(
      `### ${isChinese ? "助手" : "Assistant"}`,
      truncateSegment(effectiveAssistant.join("\n\n"), MAX_TURN_PART_CHARS, truncatedSuffix),
    );
  }
  if (changedFiles.length > 0) {
    const label = isChinese ? "变更文件" : "Changed files";
    lines.push(`- ${label}: ${changedFiles.slice(0, 20).join(", ")}`);
  }
  return lines.join("\n");
}

function assembleReferenceBody(
  header: string,
  blocks: readonly string[],
  maxChars: number,
  isChinese: boolean,
  truncatedSuffix: string,
): string {
  const kept: string[] = [];
  let remaining = Math.max(400, maxChars - header.length - 80);
  for (let index = blocks.length - 1; index >= 0; index -= 1) {
    const block = blocks[index];
    if (!block) continue;
    const cost = block.length + 2;
    if (cost <= remaining) {
      kept.unshift(block);
      remaining -= cost;
    } else if (kept.length === 0) {
      kept.unshift(truncateSegment(block, remaining, truncatedSuffix));
      break;
    } else {
      break;
    }
  }
  const omittedCount = blocks.length - kept.length;
  const omittedNote =
    omittedCount > 0
      ? isChinese
        ? `> 已省略较早的 ${String(omittedCount)} 轮对话\n`
        : `> Omitted ${String(omittedCount)} earlier turn(s)\n`
      : "";
  const body =
    kept.length > 0
      ? kept.join("\n\n")
      : isChinese
        ? "> 该对话暂无可提取的文字回合。"
        : "> No text turns available in this conversation.";
  return `${header}${omittedNote}\n${body}\n`;
}

export interface ConversationReferenceOptions {
  upToTurnId?: string;
  maxChars?: number;
  isChinese?: boolean;
  workspaceName?: string;
}

export function buildConversationReferenceMarkdown(
  task: Pick<AgentTask, "id" | "title" | "engine">,
  turns: readonly AgentTurn[],
  options: ConversationReferenceOptions = {},
): { attachmentName: string; markdown: string } {
  const isChinese = options.isChinese ?? true;
  const maxChars = options.maxChars ?? DEFAULT_MAX_REFERENCE_CHARS;
  const truncatedSuffix = isChinese ? "\n...[已截断]" : "\n...[truncated]";
  const stopIndex = options.upToTurnId
    ? turns.findIndex((turn) => turn.id === options.upToTurnId)
    : -1;
  const scopedTurns = stopIndex >= 0 ? turns.slice(0, stopIndex + 1) : turns;
  const blocks = scopedTurns
    .map((turn, index) => formatTurnBlock(turn, index, isChinese, truncatedSuffix))
    .filter((block): block is string => block !== null);

  const safeTitle =
    (task.title || task.id)
      .replace(/[\\/:*?"<>|\r\n]+/gu, " ")
      .trim()
      .slice(0, 36) || task.id;
  const safeWorkspace = options.workspaceName
    ? sanitizeAttachmentPart(options.workspaceName, 20)
    : "";
  const heading = options.upToTurnId
    ? isChinese
      ? "对话分支上下文"
      : "Branched Conversation Context"
    : isChinese
      ? "历史对话引用"
      : "Referenced Conversation";
  const contextLabel = safeWorkspace
    ? `${safeWorkspace} · ${engineShortLabel(task.engine)}`
    : engineShortLabel(task.engine);
  const header = `# ${heading}：${safeTitle} (${contextLabel})\n`;

  const prefix = options.upToTurnId
    ? isChinese
      ? "对话分支"
      : "Branch"
    : isChinese
      ? "对话引用"
      : "Chat";
  const titlePart = safeWorkspace ? `[${safeWorkspace}] ${safeTitle}` : safeTitle;
  return {
    attachmentName: `${prefix} - ${titlePart}.txt`,
    markdown: assembleReferenceBody(header, blocks, maxChars, isChinese, truncatedSuffix),
  };
}

export function buildExternalChatReferenceMarkdown(
  chat: ExternalChatRecord,
  options: Readonly<{ maxChars?: number; isChinese?: boolean }> = {},
): { attachmentName: string; markdown: string } {
  const isChinese = options.isChinese ?? true;
  const maxChars = options.maxChars ?? DEFAULT_MAX_REFERENCE_CHARS;
  const truncatedSuffix = isChinese ? "\n...[已截断]" : "\n...[truncated]";
  const sourceLabel = externalChatSourceLabel(chat.source, isChinese);
  const safeTitle =
    (chat.title || chat.id)
      .replace(/[\\/:*?"<>|\r\n]+/gu, " ")
      .trim()
      .slice(0, 36) || chat.id;
  const heading = isChinese ? "历史网页对话引用" : "Referenced Web Chat";
  const sourceLine = chat.sourceUrl
    ? `${isChinese ? "> 来源" : "> Source"}: ${chat.sourceUrl}\n`
    : "";
  const header = `# ${heading}：${safeTitle} (${sourceLabel})\n${sourceLine}`;
  const blocks = chat.turns
    .map((turn, index): string | null => {
      const userText = turn.user.trim();
      const assistantText = turn.assistant.trim();
      if (userText.length === 0 && assistantText.length === 0) return null;
      const lines = [
        `## ${isChinese ? `第 ${String(index + 1)} 轮` : `Turn ${String(index + 1)}`}`,
      ];
      if (userText.length > 0) {
        lines.push(
          `### ${isChinese ? "用户" : "User"}`,
          truncateSegment(userText, MAX_TURN_PART_CHARS, truncatedSuffix),
        );
      }
      if (assistantText.length > 0) {
        lines.push(
          `### ${isChinese ? "助手" : "Assistant"}`,
          truncateSegment(assistantText, MAX_TURN_PART_CHARS, truncatedSuffix),
        );
      }
      return lines.join("\n");
    })
    .filter((block): block is string => block !== null);
  const prefix = isChinese ? "对话引用" : "Chat";
  return {
    attachmentName: `${prefix} - [${sourceLabel}] ${safeTitle}.txt`,
    markdown: assembleReferenceBody(header, blocks, maxChars, isChinese, truncatedSuffix),
  };
}

export async function uploadConversationReferenceAttachment(
  client: Pick<CodexlyMutationClient, "uploadAttachment">,
  projectId: string,
  attachmentName: string,
  markdown: string,
): Promise<PromptInputAttachment> {
  const file = new File([markdown], attachmentName, { type: "text/plain" });
  const response = await client.uploadAttachment(
    projectId,
    { content: file, kind: "text", name: attachmentName },
    { idempotencyKey: createUuid() },
  );
  return {
    attachment: response.attachment,
    ...response.attachment,
    previewUrl: "",
    source: "host",
  };
}
