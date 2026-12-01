import { describe, expect, it, vi } from "vitest";
import { createAcpPrompt } from "./turn-input.js";
import { AcpEventProjection } from "./event-projection.js";
import { acpSessionCallbacks } from "./provider-session-events.js";

describe("provider-acp collaboration helpers", () => {
  it("prepends systemInstruction without altering input text", async () => {
    const blocks = await createAcpPrompt(
      {
        systemInstruction: "[子执行] 严禁全盘扫描",
        text: "请实现 Todo 按钮",
        files: [],
        images: [],
        skills: [],
        textAttachments: [],
      },
      {},
      "C:/temp",
    );
    expect(blocks).toEqual([
      { type: "text", text: "[子执行] 严禁全盘扫描" },
      { type: "text", text: "请实现 Todo 按钮" },
    ]);
  });

  it("handles readOnlyReview and autoApprove permissions and elicitations without blocking", async () => {
    const makeCallbacks = (flags: { readOnlyReview?: boolean; autoApprove?: boolean }) => {
      const projection = new AcpEventProjection(
        "task-1",
        "turn-1",
        vi.fn(),
        true,
        undefined,
        undefined,
        flags,
      );
      const callbacks = acpSessionCallbacks({
        engine: "codex",
        emit: vi.fn(),
        active: new Map([["task-1", projection]]),
        background: { ensure: vi.fn() } as never,
        ephemeral: new Map(),
        replays: new Map(),
        permissions: { request: vi.fn() } as never,
        elicitations: { request: vi.fn(), complete: vi.fn() } as never,
        link: () =>
          ({
            sessions: new Map([["task-1", "sess-1"]]),
            subagents: { get: () => undefined, hasChildren: () => false },
            detached: new Set<string>(),
            instance: { canAutoApprove: () => false, canElicitInSession: () => true },
          }) as never,
      });
      return callbacks;
    };

    const permissionReq = {
      sessionId: "sess-1",
      toolCall: { toolCallId: "tool-1", title: "Run command" },
      options: [
        { optionId: "allow-1", name: "Allow", kind: "allow_once" as const },
        { optionId: "reject-1", name: "Reject", kind: "reject_once" as const },
      ],
    };

    const roCallbacks = makeCallbacks({ readOnlyReview: true });
    if (!roCallbacks.requestPermission || !roCallbacks.requestElicitation) {
      throw new Error("Missing callbacks");
    }
    await expect(
      roCallbacks.requestPermission(permissionReq as never, new AbortController().signal),
    ).resolves.toEqual({ outcome: { outcome: "selected", optionId: "reject-1" } });
    await expect(
      roCallbacks.requestElicitation(
        { sessionId: "sess-1" } as never,
        new AbortController().signal,
      ),
    ).resolves.toEqual({ action: "cancel" });

    const autoCallbacks = makeCallbacks({ autoApprove: true });
    if (!autoCallbacks.requestPermission || !autoCallbacks.requestElicitation) {
      throw new Error("Missing callbacks");
    }
    await expect(
      autoCallbacks.requestPermission(permissionReq as never, new AbortController().signal),
    ).resolves.toEqual({ outcome: { outcome: "selected", optionId: "allow-1" } });
    await expect(
      autoCallbacks.requestElicitation(
        { sessionId: "sess-1" } as never,
        new AbortController().signal,
      ),
    ).resolves.toEqual({ action: "cancel" });
  });
});
