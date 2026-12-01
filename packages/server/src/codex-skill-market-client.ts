import { execFile, spawn, type ChildProcessByStdio } from "node:child_process";
import type { Readable, Writable } from "node:stream";
import type { SkillMarketRpcClient } from "./codex-skill-market-mapping.js";

interface PendingRpc {
  resolve: (value: unknown) => void;
  reject: (reason?: unknown) => void;
  timer: ReturnType<typeof setTimeout>;
}

export class CodexSkillMarketClient implements SkillMarketRpcClient {
  #child: ChildProcessByStdio<Writable, Readable, Readable> | undefined;
  #ready: Promise<void> | undefined;
  #idleTimer: ReturnType<typeof setTimeout> | undefined;
  #nextId = 1;
  #buffer = "";
  #closed = false;
  readonly #pending = new Map<number, PendingRpc>();

  constructor(private readonly idleTtlMs = 15_000) {}

  #resetIdle() {
    if (this.#idleTimer) clearTimeout(this.#idleTimer);
    this.#idleTimer = setTimeout(() => {
      if (this.#pending.size === 0) void this.close();
      else this.#resetIdle();
    }, this.idleTtlMs);
    this.#idleTimer.unref();
  }

  async #ensureConnected(): Promise<void> {
    if (this.#closed) throw new Error("Codex 扩展客户端已关闭");
    if (this.#ready) return this.#ready;
    const rawCmd = process.env["CODEXLY_CODEX_PATH"]?.trim();
    const cmd = rawCmd && rawCmd.length > 0 ? rawCmd : "codex";
    const child = spawn(cmd, ["app-server", "--listen", "stdio://"], {
      stdio: ["pipe", "pipe", "pipe"],
      windowsHide: true,
      shell: process.platform === "win32" && !cmd.toLowerCase().endsWith(".exe"),
    });
    this.#child = child;
    this.#buffer = "";
    const cleanup = (error: Error) => {
      this.#ready = undefined;
      this.#child = undefined;
      for (const [, pending] of this.#pending) {
        clearTimeout(pending.timer);
        pending.reject(error);
      }
      this.#pending.clear();
    };
    child.stdout.setEncoding("utf8");
    child.stdout.on("data", (chunk: string) => {
      this.#buffer += chunk;
      let newlineIndex = this.#buffer.indexOf("\n");
      while (newlineIndex >= 0) {
        const line = this.#buffer.slice(0, newlineIndex).trim();
        this.#buffer = this.#buffer.slice(newlineIndex + 1);
        newlineIndex = this.#buffer.indexOf("\n");
        if (!line) continue;
        try {
          const msg = JSON.parse(line) as {
            id?: unknown;
            result?: unknown;
            error?: { message?: string; code?: number };
          };
          if (typeof msg.id === "number") {
            const entry = this.#pending.get(msg.id);
            if (entry) {
              this.#pending.delete(msg.id);
              clearTimeout(entry.timer);
              if (msg.error) {
                entry.reject(new Error(msg.error.message ?? "Codex RPC request failed"));
              } else {
                entry.resolve(msg.result);
              }
            }
          }
        } catch {
          // 忽略非 JSONL 诊断行
        }
      }
    });
    child.once("error", (error) => {
      cleanup(error);
    });
    child.once("close", (code) => {
      cleanup(new Error(`Codex App Server 已退出 (${String(code ?? "signal")})`));
    });
    this.#ready = (async () => {
      await this.#rawRequest("initialize", {
        clientInfo: { name: "codexly-extensions", version: "0.54.0" },
        capabilities: {},
      });
      child.stdin.write(`${JSON.stringify({ jsonrpc: "2.0", method: "initialized", params: {} })}\n`);
    })().catch((error: unknown) => {
      void this.close();
      throw error;
    });
    return this.#ready;
  }

  #rawRequest(method: string, params?: unknown, timeoutMs = 45_000): Promise<unknown> {
    const child = this.#child;
    if (!child || !child.stdin.writable) {
      return Promise.reject(new Error("Codex App Server 进程不可用"));
    }
    const id = this.#nextId++;
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this.#pending.delete(id);
        reject(new Error(`Codex ${method} 请求超时`));
      }, timeoutMs);
      this.#pending.set(id, { resolve, reject, timer });
      child.stdin.write(
        `${JSON.stringify({ jsonrpc: "2.0", id, method, ...(params === undefined ? {} : { params }) })}\n`,
        (error) => {
          if (error) {
            this.#pending.delete(id);
            clearTimeout(timer);
            reject(error);
          }
        },
      );
    });
  }

  async request(method: string, params?: unknown): Promise<unknown> {
    await this.#ensureConnected();
    this.#resetIdle();
    try {
      return await this.#rawRequest(method, params);
    } finally {
      this.#resetIdle();
    }
  }

  async close(): Promise<void> {
    if (this.#idleTimer) {
      clearTimeout(this.#idleTimer);
      this.#idleTimer = undefined;
    }
    const child = this.#child;
    this.#child = undefined;
    this.#ready = undefined;
    for (const [, pending] of this.#pending) {
      clearTimeout(pending.timer);
      pending.reject(new Error("Codex 扩展客户端已关闭"));
    }
    this.#pending.clear();
    if (child?.exitCode !== null) return;
    if (process.platform === "win32" && child.pid) {
      await new Promise<void>((resolve) => {
        execFile("taskkill", ["/PID", String(child.pid), "/T", "/F"], { windowsHide: true }, () => {
          resolve();
        });
      });
    } else {
      child.kill("SIGKILL");
    }
  }

  dispose(): Promise<void> {
    this.#closed = true;
    return this.close();
  }
}
