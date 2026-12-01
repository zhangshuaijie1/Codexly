import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import type { AcpConfigPreview, TaskCollaboration } from "@codexly/protocol";
import { I18nextProvider, i18n } from "../../../i18n/i18n.js";
import { resolveAcpCollaborationReviewer } from "./composer-collaboration-state.js";
import { TurnCollaborationCard } from "./task-collaboration.js";
import { fetchTaskCollaborations } from "./task-collaboration-queries.js";
import { WorkbenchInspectorReviews } from "./workbench-inspector-reviews.js";

const catalog: Partial<Record<"codex" | "acp-antigravity-acp", AcpConfigPreview>> = {
  codex: {
    configOptions: [
      {
        id: "model",
        name: "Model",
        type: "select",
        category: "model",
        currentValue: "gpt-5.4",
        options: [{ value: "gpt-5.4", name: "GPT-5.4" }],
      },
      {
        id: "thought_level",
        name: "Reasoning",
        type: "select",
        category: "thought_level",
        currentValue: "high",
        options: [{ value: "high", name: "High" }],
      },
    ],
    values: { model: "gpt-5.4", thought_level: "high" },
  },
  "acp-antigravity-acp": {
    configOptions: [
      {
        id: "model",
        name: "Model",
        type: "select",
        category: "model",
        currentValue: "gemini-2.5-pro",
        options: [{ value: "gemini-2.5-pro", name: "Gemini 2.5 Pro" }],
      },
    ],
    values: { model: "gemini-2.5-pro" },
  },
};

describe("collaboration controls and views", () => {
  it("picks cross-engine reviewer defaults when enabled and returns undefined when disabled", () => {
    expect(
      resolveAcpCollaborationReviewer({
        state: { enabled: false },
        leadEngine: "acp-antigravity-acp",
        availableEngines: ["acp-antigravity-acp", "codex"],
        catalog,
      }).selection,
    ).toBeUndefined();

    expect(
      resolveAcpCollaborationReviewer({
        state: { enabled: true },
        leadEngine: "acp-antigravity-acp",
        availableEngines: ["acp-antigravity-acp", "codex"],
        catalog,
      }).selection,
    ).toEqual({
      engine: "codex",
      model: "gpt-5.4",
      reasoningEffort: "high",
      configValues: { model: "gpt-5.4", thought_level: "high" },
      mode: "orchestrate",
      autoExecute: true,
      autoVerify: false,
      maxRounds: 2,
    });

    expect(
      resolveAcpCollaborationReviewer({
        state: { enabled: true, mode: "review" },
        leadEngine: "codex",
        availableEngines: ["codex", "acp-antigravity-acp"],
        catalog,
      }).selection,
    ).toEqual({
      engine: "acp-antigravity-acp",
      model: "gemini-2.5-pro",
      reasoningEffort: "",
      configValues: { model: "gemini-2.5-pro" },
      mode: "review",
    });
  });

  it("renders orchestrate card, stop action, and right-side sub-review cards", () => {
    const collaboration: TaskCollaboration = {
      id: "task-1:turn-1",
      taskId: "task-1",
      leadTurnId: "turn-1",
      createdAt: "2026-12-01T00:00:00.000Z",
      promptSummary: "Check callback idempotency",
      mode: "orchestrate",
      round: 1,
      maxRounds: 2,
      lead: { engine: "acp-antigravity-acp", model: "gemini-2.5-pro", reasoningEffort: "" },
      reviewer: { engine: "codex", model: "gpt-5.4", reasoningEffort: "high" },
      reviewerTaskId: "task-exec-1",
      executorTaskIds: ["task-exec-1"],
      phase: "executingRunning",
      plan: "Edit callback.py line 10.",
      canRetry: false,
    };

    const inlineHtml = renderToStaticMarkup(
      <I18nextProvider i18n={i18n}>
        <TurnCollaborationCard
          collaboration={collaboration}
          onCancel={() => undefined}
          onInspectReview={() => undefined}
        />
      </I18nextProvider>,
    );
    expect(inlineHtml).toContain("Codex · gpt-5.4 (high)");
    expect(inlineHtml).toContain("停止");

    const inspectorHtml = renderToStaticMarkup(
      <I18nextProvider i18n={i18n}>
        <WorkbenchInspectorReviews
          collaboration={{
            items: [collaboration],
            onCancel: () => undefined,
          }}
          onOpenSubagent={() => undefined}
        />
      </I18nextProvider>,
    );
    expect(inspectorHtml).toContain("Check callback idempotency");
    expect(inspectorHtml).toContain("Codex · gpt-5.4 (high)");
  });

  it("returns empty collaborations when taskId is undefined", async () => {
    await expect(fetchTaskCollaborations({}, "codexly", undefined)).resolves.toEqual({
      collaboration: null,
      collaborations: [],
    });
  });
});
