import type { LocalCatalogStore, TaskCollaborationRecord } from "@codexly/core";
import type {
  AgentTurn,
  ApproveTaskCollaborationRequest,
} from "@codexly/protocol";
import { MutationHttpError, type ServerRouteContext } from "./routes/context.js";
import { hasAcpConfiguredTurn } from "./task-collaboration-completion.js";
import {
  acpPromptSubmission,
  buildExecutorPrompt,
  buildReviewPrompt,
  buildVerificationPrompt,
  EXECUTOR_SYSTEM_INSTRUCTION,
  executorTurnOptions,
  plannerTurnOptions,
  promptSubmission,
  reviewerTurnOptions,
} from "./task-collaboration-prompts.js";
import { executeTaskSubmission } from "./task-submission-service.js";

export type SaveCollaborationFn = (
  record: TaskCollaborationRecord,
) => Promise<TaskCollaborationRecord>;

export function applyApproveTransition(
  record: TaskCollaborationRecord,
  input: ApproveTaskCollaborationRequest,
): TaskCollaborationRecord {
  if (record.collaboration.phase !== "awaitingApproval") {
    throw new MutationHttpError("INVALID_REQUEST", "This plan is not awaiting approval", 409);
  }
  const {
    error: _error,
    verdict,
    executionSummary: _execSummary,
    reviewerTaskId: _reviewerTaskId,
    ...restCollab
  } = record.collaboration;
  const { reviewerTurnId: _reviewerTurnId, ...run } = record;
  const nextRound = verdict === "revise" ? (restCollab.round ?? 1) + 1 : (restCollab.round ?? 1);
  const nextMaxRounds = Math.max(restCollab.maxRounds ?? 2, nextRound);
  const note = input.note?.trim();
  const plan = note
    ? [restCollab.plan ?? record.handoff ?? "", `User note:\n${note}`].filter(Boolean).join("\n\n")
    : restCollab.plan;
  return {
    ...run,
    attempt: record.attempt + 1,
    collaboration: {
      ...restCollab,
      ...(plan === undefined ? {} : { plan }),
      round: nextRound,
      maxRounds: nextMaxRounds,
      phase: "executingStarting",
      canRetry: false,
    },
  };
}

export function applyCancelTransition(record: TaskCollaborationRecord): {
  next: TaskCollaborationRecord;
  interrupt?: { taskId: string; turnId: string };
} {
  const { phase, taskId, reviewerTaskId } = record.collaboration;
  const cancelMap = {
    leadRunning: { nextPhase: "leadFailed" as const, canRetry: false },
    reviewStarting: { nextPhase: "reviewFailed" as const, canRetry: true },
    reviewRunning: { nextPhase: "reviewFailed" as const, canRetry: true },
    executingStarting: { nextPhase: "executingFailed" as const, canRetry: true },
    executingRunning: { nextPhase: "executingFailed" as const, canRetry: true },
    verifyingStarting: { nextPhase: "verifyingFailed" as const, canRetry: true },
    verifyingRunning: { nextPhase: "verifyingFailed" as const, canRetry: true },
  };
  if (!(phase in cancelMap)) {
    throw new MutationHttpError("INVALID_REQUEST", "This collaboration is not running", 409);
  }
  const { nextPhase, canRetry } = cancelMap[phase as keyof typeof cancelMap];
  let interrupt: { taskId: string; turnId: string } | undefined;
  if (phase === "leadRunning") {
    interrupt = { taskId, turnId: record.leadTurnId };
  } else if (phase === "verifyingRunning") {
    interrupt = { taskId, turnId: record.activeLeadTurnId ?? record.leadTurnId };
  } else if (
    (phase === "reviewRunning" || phase === "executingRunning") &&
    reviewerTaskId &&
    record.reviewerTurnId
  ) {
    interrupt = { taskId: reviewerTaskId, turnId: record.reviewerTurnId };
  }
  return {
    next: {
      ...record,
      collaboration: {
        ...record.collaboration,
        phase: nextPhase,
        canRetry,
        error: "已手动停止",
      },
    },
    ...(interrupt === undefined ? {} : { interrupt }),
  };
}

export function applyVerifyTransition(
  record: TaskCollaborationRecord,
): TaskCollaborationRecord {
  const { mode, phase, executionSummary } = record.collaboration;
  if (mode !== "orchestrate" || phase !== "completed" || !executionSummary) {
    throw new MutationHttpError(
      "INVALID_REQUEST",
      "This collaboration cannot be verified right now",
      409,
    );
  }
  const { error: _error, verdict: _verdict, ...restCollab } = record.collaboration;
  const { activeLeadTurnId: _activeLeadTurnId, ...run } = record;
  return {
    ...run,
    attempt: record.attempt + 1,
    collaboration: { ...restCollab, phase: "verifyingStarting", canRetry: false },
  };
}

export function applyRetryTransition(record: TaskCollaborationRecord): TaskCollaborationRecord {
  const { phase, canRetry } = record.collaboration;
  const retryPhaseMap = {
    reviewFailed: "reviewStarting",
    executingFailed: "executingStarting",
    verifyingFailed: "verifyingStarting",
  } as const;
  if (!(phase in retryPhaseMap) || !canRetry) {
    throw new MutationHttpError(
      "INVALID_REQUEST",
      "This collaboration step cannot be retried",
      409,
    );
  }
  const nextPhase = retryPhaseMap[phase as keyof typeof retryPhaseMap];
  const { error: _error, reviewerTaskId, ...previous } = record.collaboration;
  const { reviewerTurnId, activeLeadTurnId, ...run } = record;
  const clearChild = nextPhase !== "verifyingStarting";
  return {
    ...run,
    ...(clearChild || reviewerTurnId === undefined ? {} : { reviewerTurnId }),
    ...(nextPhase === "verifyingStarting" || activeLeadTurnId === undefined
      ? {}
      : { activeLeadTurnId }),
    attempt: record.attempt + 1,
    collaboration: {
      ...previous,
      ...(!clearChild && reviewerTaskId !== undefined ? { reviewerTaskId } : {}),
      phase: nextPhase,
      canRetry: false,
    },
  };
}

async function recordSubmissionStartFailure(params: {
  record: TaskCollaborationRecord;
  context: ServerRouteContext;
  save: SaveCollaborationFn;
  key: string;
  phase: "reviewFailed" | "executingFailed" | "verifyingFailed";
  unknownHint: string;
  fallback: string;
  error: unknown;
  attachSubmittedTask: boolean;
}) {
  const { record, context, save, key, phase, unknownHint, fallback, error, attachSubmittedTask } =
    params;
  const { collaboration, projectId } = record;
  const submitted = await context.submissionRepository.readSubmission(projectId, key);
  const unknown = submitted?.stage === "starting";
  const detail = error instanceof Error && error.message ? error.message : fallback;
  await save({
    ...record,
    collaboration: {
      ...collaboration,
      ...(attachSubmittedTask && submitted?.task ? { reviewerTaskId: submitted.task.id } : {}),
      phase,
      canRetry: !unknown,
      error: unknown ? `${unknownHint} (${detail})` : detail,
    },
  });
}

export async function runCollaborationChildTask(params: {
  record: TaskCollaborationRecord;
  kind: "review" | "execute";
  workspacePath: string | undefined;
  context: ServerRouteContext;
  store: LocalCatalogStore;
  save: SaveCollaborationFn;
  readTurn: (
    projectId: string,
    taskId: string,
    turnId: string,
  ) => Promise<AgentTurn | undefined>;
  onComplete: (record: TaskCollaborationRecord, turn: AgentTurn) => Promise<void>;
}) {
  const { record, kind, workspacePath, context, store, save, readTurn, onComplete } = params;
  const { collaboration, projectId } = record;
  const round = collaboration.round ?? 1;
  const maxRounds = collaboration.maxRounds ?? 2;
  const key =
    kind === "review"
      ? `collaboration-review:${record.id}:${String(record.attempt)}`
      : `collaboration-exec:${record.id}:r${String(round)}:a${String(record.attempt)}`;
  const runtime = await context.getProjectContext(projectId);
  const useAcp = hasAcpConfiguredTurn(runtime);
  const text =
    kind === "review"
      ? buildReviewPrompt(record.prompt, record.handoff ?? "")
      : buildExecutorPrompt({
          originalTask: record.prompt,
          plan: collaboration.plan ?? record.handoff ?? "",
          round,
          maxRounds,
          inlineInstruction: !useAcp,
        });
  const submission = useAcp
    ? acpPromptSubmission(
        collaboration.reviewer.engine,
        text,
        collaboration.reviewer.configValues,
        workspacePath,
      )
    : promptSubmission(
        collaboration.reviewer.engine,
        text,
        kind === "review"
          ? reviewerTurnOptions(collaboration.reviewer)
          : executorTurnOptions(collaboration.reviewer),
        workspacePath,
      );
  let result;
  try {
    result = await executeTaskSubmission(
      context,
      context.submissionRepository,
      projectId,
      key,
      submission,
      {
        readOnlyReview: kind === "review",
        autoApprove: kind === "execute",
        subtask: true,
        ...(useAcp && kind === "execute"
          ? { systemInstruction: EXECUTOR_SYSTEM_INSTRUCTION(round, maxRounds) }
          : {}),
        onTaskCreated: async (subtaskId) => {
          await store.catalog("collaboration.registerSubtask", {
            projectId,
            parentTaskId: collaboration.taskId,
            taskId: subtaskId,
          });
        },
      },
    );
  } catch (error) {
    await recordSubmissionStartFailure({
      record,
      context,
      save,
      key,
      phase: kind === "review" ? "reviewFailed" : "executingFailed",
      unknownHint: "The sub-task may already have started. Check the sub-task panel before retrying.",
      fallback: kind === "review" ? "Failed to start the review" : "Failed to start the executor",
      error,
      attachSubmittedTask: true,
    });
    return;
  }
  const nextExecutorIds =
    kind === "execute"
      ? [...(collaboration.executorTaskIds ?? []), result.taskId]
      : collaboration.executorTaskIds;
  const running = await save({
    ...record,
    reviewerTurnId: result.turn.id,
    collaboration: {
      ...collaboration,
      reviewerTaskId: result.taskId,
      ...(nextExecutorIds === undefined ? {} : { executorTaskIds: nextExecutorIds }),
      phase: kind === "review" ? "reviewRunning" : "executingRunning",
    },
  });
  const turn =
    result.turn.status !== "running"
      ? result.turn
      : await readTurn(projectId, result.taskId, result.turn.id);
  if (turn) await onComplete(running, turn);
}

export async function runCollaborationVerification(params: {
  record: TaskCollaborationRecord;
  context: ServerRouteContext;
  save: SaveCollaborationFn;
  readTurn: (
    projectId: string,
    taskId: string,
    turnId: string,
  ) => Promise<AgentTurn | undefined>;
  onComplete: (record: TaskCollaborationRecord, turn: AgentTurn) => Promise<void>;
}) {
  const { record, context, save, readTurn, onComplete } = params;
  const { collaboration, projectId } = record;
  const round = collaboration.round ?? 1;
  const maxRounds = collaboration.maxRounds ?? 2;
  const key = `collaboration-verify:${record.id}:r${String(round)}:a${String(record.attempt)}`;
  const runtime = await context.getProjectContext(projectId);
  const useAcp = hasAcpConfiguredTurn(runtime);
  const text = buildVerificationPrompt({
    originalTask: record.prompt,
    plan: collaboration.plan ?? record.handoff ?? "",
    executionSummary: collaboration.executionSummary ?? "",
    round,
    maxRounds,
  });
  const submission = useAcp
    ? acpPromptSubmission(
        collaboration.lead.engine,
        text,
        collaboration.lead.configValues ?? record.leadConfigValues,
        undefined,
        collaboration.taskId,
      )
    : promptSubmission(
        collaboration.lead.engine,
        text,
        plannerTurnOptions({
          engine: collaboration.lead.engine,
          model: collaboration.lead.model,
          reasoningEffort: collaboration.lead.reasoningEffort,
          ...(record.leadOptions?.fastMode === true ? { fastMode: true } : {}),
        }),
        undefined,
        collaboration.taskId,
      );
  let result;
  try {
    result = await executeTaskSubmission(
      context,
      context.submissionRepository,
      projectId,
      key,
      submission,
      {
        readOnlyReview:
          useAcp || collaboration.lead.engine === "acp-antigravity-acp",
      },
    );
  } catch (error) {
    await recordSubmissionStartFailure({
      record,
      context,
      save,
      key,
      phase: "verifyingFailed",
      unknownHint: "Verification may already have started. Check the main chat before retrying.",
      fallback: "Failed to start planner verification",
      error,
      attachSubmittedTask: false,
    });
    return;
  }
  const running = await save({
    ...record,
    activeLeadTurnId: result.turn.id,
    collaboration: { ...collaboration, phase: "verifyingRunning", canRetry: false },
  });
  const turn =
    result.turn.status !== "running"
      ? result.turn
      : await readTurn(projectId, collaboration.taskId, result.turn.id);
  if (turn) await onComplete(running, turn);
}
