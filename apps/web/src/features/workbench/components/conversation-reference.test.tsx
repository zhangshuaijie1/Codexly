import { ComposerPromptProjectsContext } from "@codexly/ui/core/composer-submit-actions";
import type { AgentTask, AgentTurn } from "@codexly/protocol";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { I18nextProvider, i18n } from "../../../i18n/i18n.js";
import {
  buildConversationReferenceMarkdown,
  uploadConversationReferenceAttachment,
} from "./conversation-reference.js";
import { ComposerFileMenu } from "./workbench-composer-file-menu.js";
import type { WorkbenchComposerViewProps } from "./workbench-composer-view-contracts.js";

const task: AgentTask = {
  id: "task-agy-1",
  engine: "acp-antigravity-acp",
  projectId: "codexly",
  title: "排查接口回调幂等",
  pinned: false,
  updatedAt: "2026-11-28T09:00:00.000Z",
};

const turns: AgentTurn[] = [
  {
    id: "turn-1",
    status: "completed",
    error: null,
    startedAt: null,
    completedAt: null,
    forkable: false,
    items: [
      { id: "u1", type: "message", role: "user", text: "检查 callback 是否幂等" },
      {
        id: "t1",
        type: "command",
        command: "cat server.py",
        cwd: "/repo",
        output: "very noisy output",
        outputOmitted: { bytes: 0, lines: 0 },
        status: "completed",
      },
      { id: "m1", type: "message", role: "assistant", phase: "commentary", text: "正在查看代码" },
      {
        id: "m2",
        type: "message",
        role: "assistant",
        phase: "final_answer",
        text: `已在 callback 前增加去重锁。${"补充细节".repeat(120)}`,
      },
      {
        id: "f1",
        type: "file_change",
        status: "completed",
        changes: [{ path: "api/callback.py", kind: "update", diff: "" }],
      },
    ],
  },
  {
    id: "turn-2",
    status: "completed",
    error: null,
    startedAt: null,
    completedAt: null,
    forkable: false,
    items: [
      { id: "u2", type: "message", role: "user", text: "再补充单测" },
      {
        id: "m3",
        type: "message",
        role: "assistant",
        phase: "final_answer",
        text: "已补充 test_callback.py。",
      },
    ],
  },
];

describe("conversation reference & @ menu", () => {
  it("extracts final answers and slices turns accurately when branching at a turn", () => {
    const branched = buildConversationReferenceMarkdown(task, turns, {
      upToTurnId: "turn-1",
      isChinese: true,
    });
    expect(branched.attachmentName).toBe("对话分支 - 排查接口回调幂等.txt");
    expect(branched.markdown).toContain("检查 callback 是否幂等");
    expect(branched.markdown).toContain("已在 callback 前增加去重锁。");
    expect(branched.markdown).toContain("api/callback.py");
    expect(branched.markdown).not.toContain("very noisy output");
    expect(branched.markdown).not.toContain("再补充单测");

    const capped = buildConversationReferenceMarkdown(task, turns, {
      maxChars: 520,
      isChinese: true,
      workspaceName: "blade_algo_service",
    });
    expect(capped.attachmentName).toBe("对话引用 - [blade_algo_service] 排查接口回调幂等.txt");
    expect(capped.markdown).toContain("blade_algo_service · Gemini");
    expect(capped.markdown).toContain("再补充单测");
    expect(capped.markdown).toContain("已省略较早的 1 轮对话");
  });

  it("uploads conversation references as text/plain attachments", async () => {
    const uploadAttachment = vi.fn().mockResolvedValue({
      attachment: {
        id: "att-1",
        kind: "text",
        mediaType: "text/plain",
        name: "对话引用 - 测试.txt",
        size: 12,
      },
    });
    await uploadConversationReferenceAttachment(
      { uploadAttachment },
      "codexly",
      "对话引用 - 测试.txt",
      "# 测试",
    );
    const input = uploadAttachment.mock.calls[0]?.[1] as {
      content: File;
      kind: string;
      name: string;
    };
    expect(input.kind).toBe("text");
    expect(input.name).toBe("对话引用 - 测试.txt");
    expect(input.content.type).toBe("text/plain");
  });

  it("renders current, temporary, and cross-workspace conversations in ComposerFileMenu", async () => {
    await i18n.changeLanguage("zh-CN");
    const tempTask: AgentTask = {
      id: "task-temp-1",
      engine: "acp-antigravity-acp",
      projectId: "temporary",
      title: "临时咨询问题",
      pinned: false,
      updatedAt: "2026-11-28T11:00:00.000Z",
    };
    const otherTask: AgentTask = {
      id: "task-gpt-2",
      engine: "codex",
      projectId: "blade-api",
      title: "修复鉴权超时",
      pinned: false,
      updatedAt: "2026-11-28T10:00:00.000Z",
    };
    const html = renderToStaticMarkup(
      <I18nextProvider i18n={i18n}>
        <ComposerPromptProjectsContext
          value={[
            { id: "codexly", name: "Codexly" },
            { id: "blade-api", name: "叶片服务" },
          ]}
        >
          <ComposerFileMenu
            props={
              {
                activeCommandIndex: 0,
                commandMenuId: "menu-1",
                conversationSearchPending: false,
                conversationSearchResults: [
                  {
                    kind: "external",
                    chat: {
                      id: "ext-11111111-1111-4111-8111-111111111111",
                      source: "chatgpt",
                      sourceUrl: "https://chatgpt.com/c/123",
                      title: "架构讨论定稿",
                      turnCount: 3,
                      updatedAt: "2026-11-30T09:00:00.000Z",
                    },
                  },
                  { kind: "task", task: tempTask },
                  { kind: "task", task },
                  { kind: "task", task: otherTask },
                ],
                fileMenuOpen: true,
                fileSearchError: null,
                fileSearchPending: false,
                fileSearchResults: [
                  { name: "app.ts", path: "src/app.ts", rootId: "r1", rootPath: "/repo" },
                ],
                onSelectConversationReference: vi.fn(),
                onSelectFileReference: vi.fn(),
                projectId: "codexly",
                turnControlsDisabled: false,
              } as unknown as WorkbenchComposerViewProps
            }
          />
        </ComposerPromptProjectsContext>
      </I18nextProvider>,
    );
    expect(html).toContain("历史对话（跨工作区）");
    expect(html).toContain("架构讨论定稿");
    expect(html).toContain("ChatGPT 网页");
    expect(html).toContain("临时咨询问题");
  });
});
