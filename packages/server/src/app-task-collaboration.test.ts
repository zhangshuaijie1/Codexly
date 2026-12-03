import { expect, it, vi } from "vitest";
import { localTaskMetadata, type AgentProvider } from "@codexly/core";
import { DEFAULT_CLAUDE_SETTINGS, type AgentTurn, type TaskCollaboration } from "@codexly/protocol";
import { createCodexlyServer } from "./app.js";
import { closeCallbacks, createProvider, createServerOptions } from "./app-all.test-support.js";
import { createWorkspace, openRepository } from "./sqlite-state-repository.test-support.js";

it(
  "hands off the lead once and retries only the read-only reviewer",
  { timeout: 15000 },
  async () => {
    const root = await createWorkspace();
    const store = await openRepository(root);
    const h = createProvider();
    let turnSeq = 0;
    const makeTurn = (taskId: string, status: AgentTurn["status"], text = ""): AgentTurn => {
      const seq = String(++turnSeq);
      return {
        id: `turn-${taskId}-${seq}`,
        items: text
          ? [{ id: `reply-${taskId}-${seq}`, type: "message", role: "assistant", text }]
          : [],
        status,
        error: status === "failed" ? "fake provider error" : null,
        startedAt: null,
        completedAt: null,
      };
    };
    let created = 0;
    const turnsByTask = new Map<string, AgentTurn[]>();
    h.provider.startTask = vi.fn<AgentProvider["startTask"]>(async (options) => {
      const id = `collaboration-test-${String(++created)}`;
      const engine = options?.engine ?? "codex";
      const task = await store.catalog("task.put", {
        id,
        provider: engine,
        projectId: null,
        title: "",
        cwd: root,
        sessionId: null,
        updatedAt: 1,
        archived: false,
        pinned: false,
        status: "idle",
      });
      turnsByTask.set(id, []);
      return localTaskMetadata(task);
    });
    h.provider.readTask = vi.fn<AgentProvider["readTask"]>(async (id) => {
      const task = await store.catalog("task.read", { id });
      if (!task) return undefined;
      return {
        ...localTaskMetadata(task),
        turns: turnsByTask.get(id) ?? [],
        pendingRequests: [],
        status: "idle",
        plan: null,
        contextUsage: null,
        goal: null,
        turnsNextCursor: null,
      };
    });
    let currentLeadTurn: AgentTurn | undefined;
    let currentReviewTurn: AgentTurn | undefined;
    h.startTurn.mockImplementation((id, input) => {
      const turn = makeTurn(id, "running");
      turnsByTask.get(id)?.push(turn);
      if (input.readOnlyReview) currentReviewTurn = turn;
      else currentLeadTurn = turn;
      return Promise.resolve(turn);
    });
    const base = createServerOptions(h.provider);
    const profile = {
      engine: "acp-antigravity-acp" as const,
      capabilities: { ...(await h.provider.getCapabilities()), provider: "acp-antigravity-acp" },
      models: {
        ...(await h.provider.listModels()),
        data: [
          {
            id: "gemini-test",
            displayName: "Gemini Test",
            description: "",
            isDefault: true,
            defaultReasoningEffort: "",
            supportedReasoningEfforts: [],
          },
        ],
      },
      commands: [],
      connection: {
        state: "connected" as const,
        mode: "official" as const,
        account: null,
        customBaseUrl: null,
        pendingLogin: null,
      },
    };
    const app = await createCodexlyServer({
      ...base,
      localCatalogStore: store,
      submissionRepository: store,
      provider: {
        ...base.provider,
        engines: {
          "acp-antigravity-acp": {
            inspect: () => Promise.resolve(profile),
            readSettings: () => Promise.resolve(DEFAULT_CLAUDE_SETTINGS),
            writeSettings: (settings) => Promise.resolve(settings),
            configure: () =>
              Promise.resolve({ status: profile.connection, models: profile.models }),
            disconnect: () => Promise.resolve({ status: profile.connection }),
          },
        },
      },
    });
    closeCallbacks.push(() => app.close());
    const request = {
      method: "POST" as const,
      url: "/v1/temporary/collaborations",
      headers: { "idempotency-key": "collaboration-test" },
      payload: {
        prompt: "Check the callback contract",
        lead: { model: "gemini-test", reasoningEffort: "" },
        reviewer: { model: "gpt-5.6-sol", reasoningEffort: "high" },
      },
    };
    const bad = await app.inject({
      ...request,
      headers: { "idempotency-key": "bad-reviewer" },
      payload: { ...request.payload, reviewer: { model: "unavailable", reasoningEffort: "" } },
    });
    expect(bad.statusCode, bad.body).toBe(400);
    expect(h.startTurn).not.toHaveBeenCalled();
    const started = await app.inject(request);
    expect(started.statusCode, started.body).toBe(201);
    expect((await app.inject(request)).body).toBe(started.body);
    const id = "collaboration-test-1";
    const route = `/v1/temporary/tasks/${id}/collaboration`;
    const phase = async (expected: string) =>
      vi.waitFor(async () => {
        const result = await app.inject(route);
        const body = result.json<{
          collaboration: TaskCollaboration | null;
          collaborations: TaskCollaboration[];
        }>();
        expect(body.collaboration?.phase).toBe(expected);
        if (!body.collaboration) throw new Error("Missing collaboration");
        return body.collaboration;
      });
    const complete = (
      taskId: string,
      status: AgentTurn["status"],
      text?: string,
      turnId?: string,
    ) => {
      const turn: AgentTurn = {
        id: turnId ?? `turn-${taskId}`,
        items: text
          ? [
              {
                id: `reply-${taskId}-${String(++turnSeq)}`,
                type: "message",
                role: "assistant",
                text,
              },
            ]
          : [],
        status,
        error: status === "failed" ? "fake provider error" : null,
        startedAt: null,
        completedAt: null,
      };
      h.emitEvent({ taskId, turnId: turn.id, type: "turn.completed", payload: { turn } });
    };
    complete(id, "completed", "Lead evidence 482", currentLeadTurn?.id);
    complete(id, "completed", "Lead evidence 482", currentLeadTurn?.id);
    await phase("reviewRunning");
    expect(h.startTurn).toHaveBeenCalledTimes(2);
    expect(h.startTurn).toHaveBeenLastCalledWith(
      "collaboration-test-2",
      expect.objectContaining({
        readOnlyReview: true,
        text: expect.stringContaining("Lead evidence 482") as unknown as string,
      }),
      expect.objectContaining({ sandboxMode: "read-only", approvalPolicy: "never" }),
    );
    complete("collaboration-test-2", "failed", undefined, currentReviewTurn?.id);
    expect((await phase("reviewFailed")).canRetry).toBe(true);
    const retry = await app.inject({
      method: "POST",
      url: `${route}/retry`,
      headers: { "idempotency-key": "review-retry" },
      payload: {},
    });
    expect(retry.statusCode, retry.body).toBe(200);
    await phase("reviewRunning");
    complete(
      "collaboration-test-3",
      "completed",
      "Check idempotency in the callback handler",
      currentReviewTurn?.id,
    );
    const completedReview = await phase("completed");
    expect(completedReview.review).toBe("Check idempotency in the callback handler");
    expect(completedReview.reviewerTaskId).toBeUndefined();
    expect(h.deleteTask).toHaveBeenCalledWith("collaboration-test-2");
    expect(h.deleteTask).toHaveBeenCalledWith("collaboration-test-3");

    const followUp = await app.inject({
      method: "POST",
      url: "/v1/temporary/submissions",
      headers: { "idempotency-key": "collaboration-followup" },
      payload: {
        type: "prompt",
        engine: "acp-antigravity-acp",
        taskId: id,
        input: { type: "prompt", text: "Revise based on feedback", attachments: [], skills: [] },
        options: {
          model: "gemini-test",
          reasoningEffort: "",
          approvalPolicy: "on-request",
          approvalsReviewer: "user",
          sandboxMode: "workspace-write",
        },
        collaboration: {
          prompt: "Revise based on feedback",
          lead: { engine: "acp-antigravity-acp", model: "gemini-test", reasoningEffort: "" },
          reviewer: { engine: "acp-antigravity-acp", model: "gemini-test", reasoningEffort: "" },
        },
      },
    });
    expect(followUp.statusCode, followUp.body).toBe(201);
    const followUpBody = followUp.json<{ collaboration?: TaskCollaboration }>();
    expect(followUpBody.collaboration).toMatchObject({
      taskId: id,
      leadTurnId: currentLeadTurn?.id,
      phase: "leadRunning",
    });
    complete(id, "completed", "Revised callback handler", currentLeadTurn?.id);
    await phase("reviewRunning");
    complete(
      "collaboration-test-4",
      "completed",
      "Revision verified cleanly",
      currentReviewTurn?.id,
    );
    await phase("completed");
    const listResponse = (await app.inject(route)).json<{
      collaboration: TaskCollaboration | null;
      collaborations: TaskCollaboration[];
    }>();
    expect(listResponse.collaborations).toHaveLength(2);
    expect(listResponse.collaborations[1]).toMatchObject({
      review: "Revision verified cleanly",
    });
    expect(listResponse.collaborations[1]?.reviewerTaskId).toBeUndefined();
    expect(h.deleteTask).toHaveBeenCalledWith("collaboration-test-4");
    const sidebarTasks = await store.catalog("task.list", { projectId: null });
    expect(sidebarTasks.data.map((task) => task.id)).toEqual([id]);

    expect(h.startTurn.mock.calls.map(([calledId]) => calledId)).toEqual([
      id,
      "collaboration-test-2",
      "collaboration-test-3",
      id,
      "collaboration-test-4",
    ]);
    expect((await app.inject(`/v1/projects/codexly/tasks/${id}/collaboration`)).json()).toEqual({
      collaboration: null,
      collaborations: [],
    });
  },
);

it(
  "orchestrates planner -> executor -> verification auto-loop, handles retries, and enforces manual approval gates",
  { timeout: 15000 },
  async () => {
    const root = await createWorkspace();
    const store = await openRepository(root);
    const h = createProvider();
    let turnSeq = 0;
    let created = 0;
    let failNextCreateError: string | undefined;
    const turnsByTask = new Map<string, AgentTurn[]>();
    const lastTurnByTask = new Map<string, AgentTurn>();
    h.provider.startTask = vi.fn<AgentProvider["startTask"]>(async (options) => {
      if (failNextCreateError) {
        const message = failNextCreateError;
        failNextCreateError = undefined;
        throw new Error(message);
      }
      const id = `orch-task-${String(++created)}`;
      const task = await store.catalog("task.put", {
        id,
        provider: options?.engine ?? "codex",
        projectId: null,
        title: "",
        cwd: root,
        sessionId: null,
        updatedAt: 1,
        archived: false,
        pinned: false,
        status: "idle",
      });
      turnsByTask.set(id, []);
      return localTaskMetadata(task);
    });
    h.provider.readTask = vi.fn<AgentProvider["readTask"]>(async (id) => {
      const task = await store.catalog("task.read", { id });
      if (!task) return undefined;
      return {
        ...localTaskMetadata(task),
        turns: turnsByTask.get(id) ?? [],
        pendingRequests: [],
        status: "idle",
        plan: null,
        contextUsage: null,
        goal: null,
        turnsNextCursor: null,
      };
    });
    h.startTurn.mockImplementation((id) => {
      const turn: AgentTurn = {
        id: `turn-${id}-${String(++turnSeq)}`,
        items: [],
        status: "running",
        error: null,
        startedAt: null,
        completedAt: null,
      };
      turnsByTask.get(id)?.push(turn);
      lastTurnByTask.set(id, turn);
      return Promise.resolve(turn);
    });
    const base = createServerOptions(h.provider);
    const agyProfile = {
      engine: "acp-antigravity-acp" as const,
      capabilities: { ...(await h.provider.getCapabilities()), provider: "acp-antigravity-acp" },
      models: {
        ...(await h.provider.listModels()),
        data: [
          {
            id: "gemini-exec",
            displayName: "Gemini Exec",
            description: "",
            isDefault: true,
            defaultReasoningEffort: "",
            supportedReasoningEfforts: [],
          },
        ],
      },
      commands: [],
      connection: {
        state: "connected" as const,
        mode: "official" as const,
        account: null,
        customBaseUrl: null,
        pendingLogin: null,
      },
    };
    const app = await createCodexlyServer({
      ...base,
      localCatalogStore: store,
      submissionRepository: store,
      provider: {
        ...base.provider,
        engines: {
          "acp-antigravity-acp": {
            inspect: () => Promise.resolve(agyProfile),
            readSettings: () => Promise.resolve(DEFAULT_CLAUDE_SETTINGS),
            writeSettings: (settings) => Promise.resolve(settings),
            configure: () =>
              Promise.resolve({ status: agyProfile.connection, models: agyProfile.models }),
            disconnect: () => Promise.resolve({ status: agyProfile.connection }),
          },
        },
      },
    });
    closeCallbacks.push(() => app.close());

    const waitPhase = async (taskId: string, expected: string) =>
      vi.waitFor(async () => {
        const res = await app.inject(`/v1/temporary/tasks/${taskId}/collaboration`);
        const body = res.json<{ collaboration: TaskCollaboration | null }>();
        expect(body.collaboration?.phase).toBe(expected);
        if (!body.collaboration) throw new Error("Missing collaboration");
        return body.collaboration;
      });

    const finishLatest = (taskId: string, status: AgentTurn["status"], text?: string) => {
      const latest = lastTurnByTask.get(taskId);
      const turn: AgentTurn = {
        id: latest?.id ?? `turn-${taskId}`,
        items: text
          ? [{ id: `msg-${String(++turnSeq)}`, type: "message", role: "assistant", text }]
          : [],
        status,
        error: status === "failed" ? "exec error" : null,
        startedAt: null,
        completedAt: null,
      };
      h.emitEvent({ taskId, turnId: turn.id, type: "turn.completed", payload: { turn } });
    };

    // 1) Auto-execute + auto-revise loop (maxRounds=2) + retry on round 2 executor failure
    const autoRes = await app.inject({
      method: "POST",
      url: "/v1/temporary/submissions",
      headers: { "idempotency-key": "orch-auto" },
      payload: {
        type: "prompt",
        engine: "codex",
        input: { type: "prompt", text: "Implement retry guard", attachments: [], skills: [] },
        options: {
          model: "gpt-5.6-sol",
          reasoningEffort: "high",
          approvalPolicy: "on-request",
          approvalsReviewer: "user",
          sandboxMode: "workspace-write",
        },
        collaboration: {
          prompt: "Implement retry guard",
          lead: { engine: "codex", model: "gpt-5.6-sol", reasoningEffort: "high" },
          reviewer: {
            engine: "acp-antigravity-acp",
            model: "gemini-exec",
            reasoningEffort: "",
            mode: "orchestrate",
            autoExecute: true,
            autoVerify: true,
            maxRounds: 2,
          },
        },
      },
    });
    expect(autoRes.statusCode, autoRes.body).toBe(201);
    const leadId = autoRes.json<{ taskId: string }>().taskId;
    expect(h.startTurn).toHaveBeenLastCalledWith(
      leadId,
      expect.objectContaining({
        text: "Implement retry guard",
        systemInstruction: expect.stringContaining("Orchestrator (Planner)") as unknown as string,
      }),
      expect.objectContaining({ sandboxMode: "read-only", approvalPolicy: "never" }),
    );
    failNextCreateError = "Simulated createTask workspace error";
    finishLatest(leadId, "completed", "Plan Step 1: edit handler.ts");
    const createFailed = await waitPhase(leadId, "executingFailed");
    expect(createFailed.canRetry).toBe(true);
    expect(createFailed.error).toBe("Simulated createTask workspace error");

    const retryCreate = await app.inject({
      method: "POST",
      url: `/v1/temporary/tasks/${leadId}/collaboration/retry`,
      headers: { "idempotency-key": "orch-retry-create" },
      payload: {},
    });
    expect(retryCreate.statusCode, retryCreate.body).toBe(200);
    const exec1 = await waitPhase(leadId, "executingRunning");
    expect(exec1.reviewerTaskId).toBe("orch-task-2");
    expect(h.startTurn).toHaveBeenLastCalledWith(
      "orch-task-2",
      expect.objectContaining({
        autoApprove: true,
        text: expect.stringContaining("Plan Step 1") as unknown as string,
      }),
      expect.objectContaining({ sandboxMode: "workspace-write", approvalPolicy: "never" }),
    );
    finishLatest("orch-task-2", "completed", "Edited handler.ts");
    await waitPhase(leadId, "verifyingRunning");
    finishLatest(leadId, "completed", "VERDICT: REVISE\nAdd null guard on line 12.");

    const exec2 = await waitPhase(leadId, "executingRunning");
    expect(exec2.round).toBe(2);
    expect(exec2.reviewerTaskId).toBe("orch-task-3");
    finishLatest("orch-task-3", "failed");
    expect((await waitPhase(leadId, "executingFailed")).canRetry).toBe(true);

    const retryRes = await app.inject({
      method: "POST",
      url: `/v1/temporary/tasks/${leadId}/collaboration/retry`,
      headers: { "idempotency-key": "orch-retry-r2" },
      payload: {},
    });
    expect(retryRes.statusCode, retryRes.body).toBe(200);
    await waitPhase(leadId, "executingRunning");
    finishLatest("orch-task-4", "completed", "Added null guard and tests passed");
    await waitPhase(leadId, "verifyingRunning");
    finishLatest(leadId, "completed", "VERDICT: PASS\nVerified handler.ts and tests.");
    const completedAuto = await waitPhase(leadId, "completed");
    expect(completedAuto).toMatchObject({
      mode: "orchestrate",
      round: 2,
      verdict: "passed",
    });
    expect(completedAuto.executorTaskIds).toBeUndefined();
    expect(h.deleteTask).toHaveBeenCalledWith("orch-task-2");
    expect(h.deleteTask).toHaveBeenCalledWith("orch-task-3");
    expect(h.deleteTask).toHaveBeenCalledWith("orch-task-4");

    // 2) Manual gate (autoExecute=false) & maxRounds=1 stops at awaitingApproval on REVISE
    const manualRes = await app.inject({
      method: "POST",
      url: "/v1/temporary/collaborations",
      headers: { "idempotency-key": "orch-manual" },
      payload: {
        prompt: "Add health probe",
        lead: { engine: "acp-antigravity-acp", model: "gemini-exec", reasoningEffort: "" },
        reviewer: {
          engine: "codex",
          model: "gpt-5.6-sol",
          reasoningEffort: "high",
          mode: "orchestrate",
          autoExecute: false,
          autoVerify: true,
          maxRounds: 1,
        },
      },
    });
    expect(manualRes.statusCode, manualRes.body).toBe(201);
    const manualId = manualRes.json<{ task: { id: string } }>().task.id;
    finishLatest(manualId, "completed", "Initial health probe plan");
    await waitPhase(manualId, "awaitingApproval");

    const approve1 = await app.inject({
      method: "POST",
      url: `/v1/temporary/tasks/${manualId}/collaboration/approve`,
      headers: { "idempotency-key": "orch-approve-1" },
      payload: {},
    });
    expect(approve1.statusCode, approve1.body).toBe(200);
    const manualExec1 = await waitPhase(manualId, "executingRunning");
    expect(manualExec1.reviewerTaskId).toBeTruthy();
    finishLatest(manualExec1.reviewerTaskId ?? "", "completed", "Added /health route");
    await waitPhase(manualId, "verifyingRunning");
    finishLatest(manualId, "completed", "VERDICT: REVISE\nInclude status json.");

    const pausedAfterRevise = await waitPhase(manualId, "awaitingApproval");
    expect(pausedAfterRevise.verdict).toBe("revise");

    const approve2 = await app.inject({
      method: "POST",
      url: `/v1/temporary/tasks/${manualId}/collaboration/approve`,
      headers: { "idempotency-key": "orch-approve-2" },
      payload: {},
    });
    expect(approve2.statusCode, approve2.body).toBe(200);
    const manualExec2 = await waitPhase(manualId, "executingRunning");
    expect(manualExec2.round).toBe(2);
    expect(manualExec2.reviewerTaskId).toBeTruthy();
    finishLatest(manualExec2.reviewerTaskId ?? "", "completed", "Returned status json");
    await waitPhase(manualId, "verifyingRunning");
    finishLatest(manualId, "completed", "VERDICT: PASS\nLooks good.");
    expect((await waitPhase(manualId, "completed")).verdict).toBe("passed");

    // 3) Default fast 2-step (autoVerify omitted/false) completes immediately & supports manual /verify
    const fastRes = await app.inject({
      method: "POST",
      url: "/v1/temporary/collaborations",
      headers: { "idempotency-key": "orch-fast" },
      payload: {
        prompt: "Create pelican HTML",
        lead: { engine: "acp-antigravity-acp", model: "gemini-exec", reasoningEffort: "" },
        reviewer: { engine: "codex", model: "gpt-5.6-sol", reasoningEffort: "high", mode: "orchestrate" },
      },
    });
    expect(fastRes.statusCode, fastRes.body).toBe(201);
    const fastId = fastRes.json<{ task: { id: string } }>().task.id;
    finishLatest(fastId, "completed", "Concise 6-line plan");
    const fastExec = await waitPhase(fastId, "executingRunning");
    const leadCallsBeforeFastComplete = h.startTurn.mock.calls.length;
    finishLatest(fastExec.reviewerTaskId ?? "", "completed", "Built pelican.html cleanly");
    const fastDone = await waitPhase(fastId, "completed");
    expect(fastDone.verdict).toBeUndefined();
    expect(fastDone.executionSummary).toBe("Built pelican.html cleanly");
    expect(h.startTurn.mock.calls.length).toBe(leadCallsBeforeFastComplete);

    const manualVerify = await app.inject({
      method: "POST",
      url: `/v1/temporary/tasks/${fastId}/collaboration/verify`,
      headers: { "idempotency-key": "orch-fast-verify" },
      payload: {},
    });
    expect(manualVerify.statusCode, manualVerify.body).toBe(200);
    await waitPhase(fastId, "verifyingRunning");
    finishLatest(fastId, "completed", "VERDICT: PASS\nVerified HTML");
    expect((await waitPhase(fastId, "completed")).verdict).toBe("passed");

    // 4) Blocker HAND_BACK signal escalates to Planner even when autoVerify=false
    const escalateRes = await app.inject({
      method: "POST",
      url: "/v1/temporary/collaborations",
      headers: { "idempotency-key": "orch-handback" },
      payload: {
        prompt: "Build widget",
        lead: { engine: "acp-antigravity-acp", model: "gemini-exec", reasoningEffort: "" },
        reviewer: { engine: "codex", model: "gpt-5.6-sol", reasoningEffort: "high", mode: "orchestrate" },
      },
    });
    expect(escalateRes.statusCode, escalateRes.body).toBe(201);
    const escId = escalateRes.json<{ task: { id: string } }>().task.id;
    finishLatest(escId, "completed", "Plan Step 1");
    const escExec1 = await waitPhase(escId, "executingRunning");
    finishLatest(escExec1.reviewerTaskId ?? "", "completed", "HAND_BACK: Missing test runner");
    await waitPhase(escId, "verifyingRunning");
    finishLatest(escId, "completed", "VERDICT: REVISE\nUse node --check instead.");
    const escExec2 = await waitPhase(escId, "executingRunning");
    expect(escExec2.round).toBe(2);
    finishLatest(escExec2.reviewerTaskId ?? "", "completed", "Fixed with node --check");
    expect((await waitPhase(escId, "completed")).executionSummary).toBe("Fixed with node --check");

    // 5) Manual /cancel stops running executor and permits subsequent /retry
    const cancelRun = await app.inject({
      method: "POST",
      url: "/v1/temporary/collaborations",
      headers: { "idempotency-key": "orch-cancel" },
      payload: {
        prompt: "Long script",
        lead: { engine: "acp-antigravity-acp", model: "gemini-exec", reasoningEffort: "" },
        reviewer: { engine: "codex", model: "gpt-5.6-sol", reasoningEffort: "high", mode: "orchestrate" },
      },
    });
    expect(cancelRun.statusCode, cancelRun.body).toBe(201);
    const cancelId = cancelRun.json<{ task: { id: string } }>().task.id;
    finishLatest(cancelId, "completed", "Write long_script.py");
    await waitPhase(cancelId, "executingRunning");
    const cancelled = await app.inject({
      method: "POST",
      url: `/v1/temporary/tasks/${cancelId}/collaboration/cancel`,
      headers: { "idempotency-key": "orch-cancel-btn" },
      payload: {},
    });
    expect(cancelled.statusCode, cancelled.body).toBe(200);
    expect(cancelled.json<TaskCollaboration>()).toMatchObject({
      phase: "executingFailed",
      canRetry: true,
      error: "已手动停止",
    });
    const retryAfterCancel = await app.inject({
      method: "POST",
      url: `/v1/temporary/tasks/${cancelId}/collaboration/retry`,
      headers: { "idempotency-key": "orch-retry-after-cancel" },
      payload: {},
    });
    expect(retryAfterCancel.statusCode, retryAfterCancel.body).toBe(200);
    const resumedExec = await waitPhase(cancelId, "executingRunning");
    finishLatest(resumedExec.reviewerTaskId ?? "", "completed", "Created long_script.py");
    expect((await waitPhase(cancelId, "completed")).executionSummary).toBe("Created long_script.py");

    // 6) Subtask stays preserved cleanly if deleteTask fails (e.g. engine without session/delete)
    h.deleteTask.mockRejectedValueOnce(new Error("ACP agent 不支持原生会话删除"));
    const keepRes = await app.inject({
      method: "POST",
      url: "/v1/temporary/collaborations",
      headers: { "idempotency-key": "orch-keep-on-unsupported-delete" },
      payload: {
        prompt: "Keep unsupported subtask",
        lead: { engine: "acp-antigravity-acp", model: "gemini-exec", reasoningEffort: "" },
        reviewer: { engine: "codex", model: "gpt-5.6-sol", reasoningEffort: "high", mode: "orchestrate" },
      },
    });
    expect(keepRes.statusCode, keepRes.body).toBe(201);
    const keepId = keepRes.json<{ task: { id: string } }>().task.id;
    finishLatest(keepId, "completed", "Plan keep");
    const keepExec = await waitPhase(keepId, "executingRunning");
    const keepSubtaskId = keepExec.reviewerTaskId;
    expect(keepSubtaskId).toBeTruthy();
    finishLatest(keepSubtaskId ?? "", "completed", "Kept summary");
    const keepDone = await waitPhase(keepId, "completed");
    expect(keepDone.executionSummary).toBe("Kept summary");
    expect(keepDone.reviewerTaskId).toBe(keepSubtaskId);
    expect(keepDone.executorTaskIds).toEqual([keepSubtaskId]);
  },
);
