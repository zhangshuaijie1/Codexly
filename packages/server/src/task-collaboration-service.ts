import type { LocalCatalogStore, TaskCollaborationRecord } from "@codexly/core";
import type {
  AcpConfigValues,
  AgentEngine,
  AgentTurn,
  AgentTurnOptions,
  ApproveTaskCollaborationRequest,
  CollaborationReviewerSelection,
  StartTaskCollaboration,
  SubmitTaskRequest,
  TaskCollaboration,
} from "@codexly/protocol";
import { ProjectRuntimeLifecycleLock } from "./project-runtime-lifecycle-lock.js";
import {
  MutationHttpError,
  type ServerRouteContext,
  type TaskCollaborationCoordinator,
} from "./routes/context.js";
import {
  acpPromptSubmission,
  assistantText,
  executorTurnOptions,
  PLANNER_SYSTEM_INSTRUCTION,
  plannerTurnOptions,
  prepareOrchestrateLeadSubmission,
  promptSubmission,
  reviewerTurnOptions,
} from "./task-collaboration-prompts.js";
import {
  advanceLeadCompletedRecord,
  buildVerificationCompletedRecord,
  cleanupCollaborationSubtask,
  completeCollaborationExecution,
  completeCollaborationReview,
  deleteCollaborationSubtaskTask,
  hasAcpConfiguredTurn,
  resolveCollaborationWorkspacePath,
} from "./task-collaboration-completion.js";
import {
  applyApproveTransition,
  applyCancelTransition,
  applyRetryTransition,
  applyVerifyTransition,
  runCollaborationChildTask,
  runCollaborationVerification,
} from "./task-collaboration-runner.js";
import { executeTaskSubmission } from "./task-submission-service.js";

const activePhases = new Set<TaskCollaboration["phase"]>([
  "leadRunning",
  "reviewStarting",
  "reviewRunning",
  "executingStarting",
  "executingRunning",
  "verifyingStarting",
  "verifyingRunning",
]);

export class TaskCollaborationService implements TaskCollaborationCoordinator {
  readonly #lock = new ProjectRuntimeLifecycleLock();
  readonly #watched = new Map<string, { taskId: string; id: string }>();
  readonly #watchedById = new Map<string, Set<string>>();
  #closed = false;

  constructor(
    private readonly store: LocalCatalogStore,
    private readonly context: ServerRouteContext,
    private readonly onError: (error: unknown) => void,
  ) {}

  #turnKey(projectId: string, taskId: string, turnId: string) {
    return JSON.stringify([projectId, taskId, turnId]);
  }

  #runKey(projectId: string, id: string) {
    return JSON.stringify([projectId, id]);
  }

  #watch(record: TaskCollaborationRecord) {
    const { collaboration, leadTurnId, activeLeadTurnId, reviewerTurnId, projectId, id } = record;
    const prev = this.#watchedById.get(id);
    if (prev) {
      for (const key of prev) this.#watched.delete(key);
      prev.clear();
    }
    if (!activePhases.has(collaboration.phase)) return;
    const keys = new Set<string>();
    if (collaboration.phase === "leadRunning") {
      keys.add(this.#turnKey(projectId, collaboration.taskId, leadTurnId));
    } else if (collaboration.phase === "verifyingRunning") {
      keys.add(this.#turnKey(projectId, collaboration.taskId, activeLeadTurnId ?? leadTurnId));
    } else if (
      (collaboration.phase === "reviewRunning" || collaboration.phase === "executingRunning") &&
      collaboration.reviewerTaskId &&
      reviewerTurnId
    ) {
      keys.add(this.#turnKey(projectId, collaboration.reviewerTaskId, reviewerTurnId));
    }
    for (const key of keys) this.#watched.set(key, { taskId: collaboration.taskId, id });
    if (keys.size > 0) this.#watchedById.set(id, keys);
  }

  async restore() {
    for (const record of await this.store.catalog("collaboration.active", undefined)) {
      if (this.#closed) return;
      this.#watch(record);
      this.#schedule(record.projectId, record.collaboration.taskId, record.id);
    }
  }

  close() {
    this.#closed = true;
    this.#watched.clear();
    this.#watchedById.clear();
  }

  async validateReviewer(reviewer: CollaborationReviewerSelection) {
    // ACP 选择以 configValues 承载；没有注册旧 engines 服务的引擎由 ACP 运行时自行应用配置。
    if (
      reviewer.configValues !== undefined ||
      (reviewer.engine !== "codex" && !this.context.provider.engines?.[reviewer.engine])
    ) {
      return;
    }
    const models = await this.context.listModels(reviewer.engine);
    const options =
      reviewer.mode === "orchestrate"
        ? executorTurnOptions(reviewer)
        : reviewerTurnOptions(reviewer);
    this.context.assertValidProjectDefaults(models, options);
  }

  async validateStart(_projectId: string, request: SubmitTaskRequest) {
    if ((request.type !== "prompt" && request.type !== "acp-prompt") || !request.collaboration) {
      return;
    }
    const reviewer = request.collaboration.reviewer;
    const selected: CollaborationReviewerSelection = {
      engine: reviewer.engine ?? "codex",
      model: reviewer.model,
      reasoningEffort: reviewer.reasoningEffort,
      ...(reviewer.configValues === undefined ? {} : { configValues: reviewer.configValues }),
      ...(reviewer.mode === undefined ? {} : { mode: reviewer.mode }),
      ...(reviewer.autoExecute === undefined ? {} : { autoExecute: reviewer.autoExecute }),
      ...(reviewer.autoVerify === undefined ? {} : { autoVerify: reviewer.autoVerify }),
      ...(reviewer.maxRounds === undefined ? {} : { maxRounds: reviewer.maxRounds }),
    };
    await this.validateReviewer(selected);
  }

  leadSystemInstruction(request: SubmitTaskRequest) {
    if ((request.type !== "prompt" && request.type !== "acp-prompt") || !request.collaboration) {
      return undefined;
    }
    if (request.collaboration.reviewer.mode !== "orchestrate") return undefined;
    const prepared = prepareOrchestrateLeadSubmission(request);
    return {
      readOnlyReview: prepared.readOnlyReview,
      ...(prepared.systemInstruction ? { systemInstruction: prepared.systemInstruction } : {}),
    };
  }

  async start(projectId: string, key: string, input: StartTaskCollaboration) {
    const prompt = input.prompt.trim();
    if (!prompt) throw new MutationHttpError("INVALID_REQUEST", "Enter a collaboration task", 400);
    const leadEngine: AgentEngine = input.lead.engine ?? "acp-antigravity-acp";
    const mode = input.reviewer.mode ?? "review";
    const reviewer: CollaborationReviewerSelection = {
      engine: input.reviewer.engine ?? "codex",
      model: input.reviewer.model,
      reasoningEffort: input.reviewer.reasoningEffort,
      ...(input.reviewer.configValues === undefined
        ? {}
        : { configValues: input.reviewer.configValues }),
      ...(input.reviewer.mode === undefined ? {} : { mode: input.reviewer.mode }),
      ...(input.reviewer.autoExecute === undefined ? {} : { autoExecute: input.reviewer.autoExecute }),
      ...(input.reviewer.autoVerify === undefined ? {} : { autoVerify: input.reviewer.autoVerify }),
      ...(input.reviewer.maxRounds === undefined ? {} : { maxRounds: input.reviewer.maxRounds }),
    };
    await this.validateReviewer(reviewer);
    const runtime = await this.context.getProjectContext(projectId);
    const useAcp =
      hasAcpConfiguredTurn(runtime) &&
      (input.lead.configValues !== undefined || reviewer.configValues !== undefined);
    const leadOptions: AgentTurnOptions =
      mode === "orchestrate"
        ? plannerTurnOptions({
            engine: leadEngine,
            model: input.lead.model,
            reasoningEffort: input.lead.reasoningEffort,
          })
        : {
            model: input.lead.model,
            reasoningEffort: input.lead.reasoningEffort,
            approvalPolicy: "on-request",
            approvalsReviewer: "user",
            sandboxMode: "workspace-write",
            ...(leadEngine === "claude"
              ? { engineOptions: { engine: "claude", permissionMode: "default" } }
              : {}),
          };
    const submission = useAcp
      ? acpPromptSubmission(leadEngine, prompt, input.lead.configValues, input.workspacePath)
      : promptSubmission(leadEngine, prompt, leadOptions, input.workspacePath);
    const result = await executeTaskSubmission(
      this.context,
      this.context.submissionRepository,
      projectId,
      `collaboration-lead:${key}`,
      submission,
      mode === "orchestrate"
        ? {
            readOnlyReview: useAcp || leadEngine === "acp-antigravity-acp",
            systemInstruction: PLANNER_SYSTEM_INSTRUCTION,
          }
        : false,
    );
    const task = result.createdTask;
    if (!task) throw new Error("Collaboration lead task is unavailable");
    const collaboration = await this.attachLeadSubmission({
      projectId,
      taskId: task.id,
      leadEngine,
      leadTurn: result.turn,
      options: leadOptions,
      ...(input.lead.configValues === undefined ? {} : { configValues: input.lead.configValues }),
      prompt,
      reviewer,
      ...(input.workspacePath === undefined ? {} : { workspacePath: input.workspacePath }),
      leadSelection: {
        model: input.lead.model,
        reasoningEffort: input.lead.reasoningEffort,
      },
    });
    return { task, collaboration };
  }

  async attachLeadSubmission(params: {
    projectId: string;
    taskId: string;
    leadEngine: AgentEngine;
    leadTurn: AgentTurn;
    options?: AgentTurnOptions;
    configValues?: AcpConfigValues;
    prompt: string;
    reviewer: CollaborationReviewerSelection;
    workspacePath?: string;
    leadSelection?: { model: string; reasoningEffort: string };
  }) {
    const {
      projectId,
      taskId,
      leadEngine,
      leadTurn,
      options,
      configValues,
      prompt,
      reviewer,
      workspacePath,
      leadSelection,
    } = params;
    const id = `${taskId}:${leadTurn.id}`;
    const createdAt = Date.now();
    const trimmed = prompt.trim();
    const summary = trimmed.length > 120 ? `${trimmed.slice(0, 120)}…` : trimmed;
    const mode = reviewer.mode ?? "review";
    const isOrchestrate = mode === "orchestrate";
    const autoExecute = reviewer.autoExecute ?? true;
    const autoVerify = reviewer.autoVerify ?? false;
    const maxRounds = reviewer.maxRounds ?? 2;
    const leadModel = leadSelection?.model ?? options?.model ?? String(configValues?.["model"] ?? "");
    const leadReasoning =
      leadSelection?.reasoningEffort ??
      options?.reasoningEffort ??
      String(configValues?.["reasoning_effort"] ?? "");
    const record = await this.store.catalog("collaboration.create", {
      id,
      attempt: 1,
      createdAt,
      collaboration: {
        id,
        taskId,
        leadTurnId: leadTurn.id,
        createdAt: new Date(createdAt).toISOString(),
        ...(summary ? { promptSummary: summary } : {}),
        mode,
        ...(isOrchestrate ? { autoExecute, autoVerify, round: 1, maxRounds } : {}),
        lead: {
          engine: leadEngine,
          model: leadModel,
          reasoningEffort: leadReasoning,
          ...(configValues === undefined ? {} : { configValues }),
        },
        reviewer,
        phase: "leadRunning",
        canRetry: false,
      },
      leadTurnId: leadTurn.id,
      activeLeadTurnId: leadTurn.id,
      ...(options === undefined ? {} : { leadOptions: options }),
      ...(configValues === undefined ? {} : { leadConfigValues: configValues }),
      projectId,
      prompt: trimmed,
      ...(workspacePath === undefined ? {} : { workspacePath }),
    });
    if (
      record.collaboration.reviewer.engine !== reviewer.engine ||
      record.collaboration.reviewer.model !== reviewer.model ||
      record.collaboration.reviewer.reasoningEffort !== reviewer.reasoningEffort ||
      (record.collaboration.mode ?? "review") !== mode
    ) {
      throw new MutationHttpError(
        "IDEMPOTENCY_CONFLICT",
        "Review settings changed for this submission",
        409,
      );
    }
    this.#watch(record);
    this.#schedule(
      projectId,
      taskId,
      record.id,
      leadTurn.status === "running" ? undefined : leadTurn,
    );
    return record.collaboration;
  }

  async list(projectId: string, taskId: string) {
    const records = await this.store.catalog("collaboration.list", { projectId, taskId });
    const collaborations = records.map((record) => record.collaboration);
    return { collaboration: collaborations.at(-1) ?? null, collaborations };
  }

  async read(projectId: string, taskId: string, id?: string) {
    const record = await this.store.catalog("collaboration.read", {
      projectId,
      taskId,
      ...(id === undefined ? {} : { id }),
    });
    return record?.collaboration ?? null;
  }

  async #transition(
    projectId: string,
    taskId: string,
    collaborationId: string | undefined,
    transform: (record: TaskCollaborationRecord) => TaskCollaborationRecord,
  ) {
    const target = await this.store.catalog("collaboration.read", {
      projectId,
      taskId,
      ...(collaborationId === undefined ? {} : { id: collaborationId }),
    });
    if (!target) throw new MutationHttpError("TASK_NOT_FOUND", "Collaboration not found", 404);
    const result = await this.#lock.run(this.#runKey(projectId, target.id), async () => {
      const record = await this.store.catalog("collaboration.read", {
        projectId,
        taskId,
        id: target.id,
      });
      if (!record) throw new MutationHttpError("TASK_NOT_FOUND", "Collaboration not found", 404);
      const next = transform(record);
      await this.#save(next);
      return next.collaboration;
    });
    this.#schedule(projectId, taskId, target.id);
    return result;
  }

  approve(projectId: string, taskId: string, input: ApproveTaskCollaborationRequest = {}) {
    return this.#transition(projectId, taskId, input.collaborationId, (record) =>
      applyApproveTransition(record, input),
    );
  }

  async retry(projectId: string, taskId: string, collaborationId?: string) {
    const existing = await this.store.catalog("collaboration.read", { projectId, taskId, ...(collaborationId === undefined ? {} : { id: collaborationId }) });
    const stale = existing && (existing.collaboration.phase === "reviewFailed" || existing.collaboration.phase === "executingFailed") ? existing.collaboration.reviewerTaskId : undefined;
    const result = await this.#transition(projectId, taskId, collaborationId, applyRetryTransition);
    if (stale) await deleteCollaborationSubtaskTask(this.context, projectId, stale);
    return result;
  }

  verify(projectId: string, taskId: string, collaborationId?: string) {
    return this.#transition(projectId, taskId, collaborationId, applyVerifyTransition);
  }

  async cancel(projectId: string, taskId: string, collaborationId?: string) {
    const target = await this.store.catalog("collaboration.read", {
      projectId,
      taskId,
      ...(collaborationId === undefined ? {} : { id: collaborationId }),
    });
    if (!target) throw new MutationHttpError("TASK_NOT_FOUND", "Collaboration not found", 404);
    const outcome = await this.#lock.run(this.#runKey(projectId, target.id), async () => {
      const record = await this.store.catalog("collaboration.read", {
        projectId,
        taskId,
        id: target.id,
      });
      if (!record) throw new MutationHttpError("TASK_NOT_FOUND", "Collaboration not found", 404);
      const transitioned = applyCancelTransition(record);
      await this.#save(transitioned.next);
      return transitioned;
    });
    if (outcome.interrupt) {
      const runtime = await this.context.getProjectContext(projectId);
      await runtime?.provider
        .interruptTurn(outcome.interrupt.taskId, outcome.interrupt.turnId)
        .catch(() => undefined);
    }
    return outcome.next.collaboration;
  }

  turnCompleted(projectId: string, taskId: string, turn: AgentTurn) {
    const entry = this.#watched.get(this.#turnKey(projectId, taskId, turn.id));
    if (entry) this.#schedule(projectId, entry.taskId, entry.id, turn);
  }

  #schedule(projectId: string, taskId: string, id: string, turn?: AgentTurn) {
    if (this.#closed) return;
    void this.#lock
      .run(this.#runKey(projectId, id), async () => {
        if (this.#closed) return;
        const record = await this.store.catalog("collaboration.read", { projectId, taskId, id });
        if (record) await this.#advance(record, turn);
      })
      .catch(this.onError);
  }

  #save = async (record: TaskCollaborationRecord) => {
    if (!(await this.store.catalog("collaboration.update", record)))
      throw new Error("Collaboration was removed during execution");
    this.#watch(record);
    return record;
  };

  #turn = async (projectId: string, taskId: string, turnId: string, event?: AgentTurn) => {
    if (event?.id === turnId && (event.status !== "completed" || assistantText(event)))
      return event;
    const runtime = await this.context.getProjectContext(projectId);
    const task = await runtime?.provider.readTask(taskId);
    return (
      task?.turns.find((turn) => turn.id === turnId) ?? (event?.id === turnId ? event : undefined)
    );
  };

  async #advance(record: TaskCollaborationRecord, event?: AgentTurn) {
    const { projectId, leadTurnId } = record;
    const { taskId, reviewerTaskId, phase } = record.collaboration;
    if (phase === "leadRunning") {
      const turn = await this.#turn(projectId, taskId, leadTurnId, event);
      if (!turn || turn.status === "running") return;
      const next = await advanceLeadCompletedRecord({ record, turn, save: this.#save });
      if (!next) return;
      record = next;
    }
    const currentPhase = record.collaboration.phase;
    if ((currentPhase === "reviewStarting" || currentPhase === "executingStarting") && !this.#closed) {
      await this.#startChildTask(record, currentPhase === "reviewStarting" ? "review" : "execute");
    } else if (currentPhase === "reviewRunning" && reviewerTaskId && record.reviewerTurnId) {
      const turn = await this.#turn(projectId, reviewerTaskId, record.reviewerTurnId, event);
      if (turn) await this.#finishReview(record, turn);
    } else if (currentPhase === "executingRunning" && reviewerTaskId && record.reviewerTurnId) {
      const turn = await this.#turn(projectId, reviewerTaskId, record.reviewerTurnId, event);
      if (turn) await this.#finishExecution(record, turn);
    } else if (currentPhase === "verifyingStarting" && !this.#closed) {
      await this.#startVerification(record);
    } else if (currentPhase === "verifyingRunning") {
      const turn = await this.#turn(projectId, taskId, record.activeLeadTurnId ?? leadTurnId, event);
      if (turn) await this.#finishVerification(record, turn);
    } else if (
      (currentPhase === "reviewFailed" || currentPhase === "executingFailed") &&
      reviewerTaskId &&
      record.reviewerTurnId &&
      event?.id === record.reviewerTurnId &&
      event.status !== "running"
    ) {
      await cleanupCollaborationSubtask({ context: this.context, record, subtaskId: reviewerTaskId, save: this.#save });
    }
  }

  async #startChildTask(record: TaskCollaborationRecord, kind: "review" | "execute") {
    await runCollaborationChildTask({ record, kind, workspacePath: await resolveCollaborationWorkspacePath(this.context, record), context: this.context, store: this.store, save: this.#save, readTurn: (pId, tId, turnId) => this.#turn(pId, tId, turnId), onComplete: (running, turn) => kind === "review" ? this.#finishReview(running, turn) : this.#finishExecution(running, turn) });
  }
  #finishReview(record: TaskCollaborationRecord, turn: AgentTurn) {
    return completeCollaborationReview({ context: this.context, record, turn, save: this.#save });
  }
  async #finishExecution(record: TaskCollaborationRecord, turn: AgentTurn) {
    if (turn.status === "running") return;
    const { cleaned, readyToVerify } = await completeCollaborationExecution({ context: this.context, record, turn, save: this.#save });
    if (readyToVerify && !this.#closed) await this.#startVerification(cleaned);
  }
  async #startVerification(record: TaskCollaborationRecord) {
    await runCollaborationVerification({ record, context: this.context, save: this.#save, readTurn: (pId, tId, turnId) => this.#turn(pId, tId, turnId), onComplete: (running, turn) => this.#finishVerification(running, turn) });
  }
  async #finishVerification(record: TaskCollaborationRecord, turn: AgentTurn) { if (turn.status === "running") return; const { next, nextRoundExecute } = buildVerificationCompletedRecord(record, turn); const saved = await this.#save(next); if (nextRoundExecute && !this.#closed) await this.#startChildTask(saved, "execute"); }
}
