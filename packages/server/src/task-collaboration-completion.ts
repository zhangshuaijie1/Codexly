import type { TaskCollaborationRecord } from "@codexly/core";
import type { AgentTurn } from "@codexly/protocol";
import type { ProjectRuntimeContext, ServerRouteContext } from "./routes/context.js";
import {
  assistantText,
  parseExecutorHandBack,
  parseVerificationVerdict,
  summarizeExecutionTurn,
} from "./task-collaboration-prompts.js";

export async function deleteCollaborationSubtaskTask(
  context: Pick<ServerRouteContext, "getProjectContext">,
  projectId: string,
  subtaskId: string | undefined,
): Promise<boolean> {
  if (!subtaskId) return false;
  try {
    const runtime = await context.getProjectContext(projectId);
    if (!runtime?.provider) return false;
    await runtime.provider.deleteTask(subtaskId);
    return true;
  } catch {
    // 未实现原生 session/delete 的 Agent（如 Antigravity）忽略清理失败，保留隐藏子任务记录。
    return false;
  }
}

export async function cleanupCollaborationSubtask(params: {
  context: Pick<ServerRouteContext, "getProjectContext">;
  record: TaskCollaborationRecord;
  subtaskId: string | undefined;
  save: (record: TaskCollaborationRecord) => Promise<TaskCollaborationRecord>;
}): Promise<TaskCollaborationRecord> {
  const { context, record, subtaskId, save } = params;
  if (!(await deleteCollaborationSubtaskTask(context, record.projectId, subtaskId)) || !subtaskId) {
    return record;
  }
  const executorTaskIds = record.collaboration.executorTaskIds?.filter((id) => id !== subtaskId);
  const {
    reviewerTaskId: currentReviewer,
    executorTaskIds: _prevExecIds,
    ...rest
  } = record.collaboration;
  const cleaned: TaskCollaborationRecord = {
    ...record,
    collaboration: {
      ...rest,
      ...(currentReviewer !== undefined && currentReviewer !== subtaskId
        ? { reviewerTaskId: currentReviewer }
        : {}),
      ...(executorTaskIds && executorTaskIds.length > 0 ? { executorTaskIds } : {}),
    },
  };
  return save(cleaned).catch(() => cleaned);
}

export async function resolveCollaborationWorkspacePath(
  context: Pick<ServerRouteContext, "getProjectContext">,
  record: TaskCollaborationRecord,
): Promise<string | undefined> {
  if (record.workspacePath !== undefined) return record.workspacePath;
  if (record.projectId === "temporary") return undefined;
  const runtime = await context.getProjectContext(record.projectId);
  const meta = await runtime?.provider.readTaskMetadata?.(record.collaboration.taskId);
  const workspacePath = meta?.workspacePath;
  if (
    workspacePath !== undefined &&
    runtime?.scope.runtimeWorkspaceRoots.includes(workspacePath)
  ) {
    return undefined;
  }
  return workspacePath;
}

export async function completeCollaborationReview(params: {
  context: Pick<ServerRouteContext, "getProjectContext">;
  record: TaskCollaborationRecord;
  turn: AgentTurn;
  save: (record: TaskCollaborationRecord) => Promise<TaskCollaborationRecord>;
}): Promise<void> {
  const { context, record, turn, save } = params;
  if (turn.status === "running") return;
  const saved = await save(buildReviewCompletedRecord(record, turn));
  await cleanupCollaborationSubtask({
    context,
    record: saved,
    subtaskId: record.collaboration.reviewerTaskId,
    save,
  });
}

export async function completeCollaborationExecution(params: {
  context: Pick<ServerRouteContext, "getProjectContext">;
  record: TaskCollaborationRecord;
  turn: AgentTurn;
  save: (record: TaskCollaborationRecord) => Promise<TaskCollaborationRecord>;
}): Promise<{ cleaned: TaskCollaborationRecord; readyToVerify: boolean }> {
  const { context, record, turn, save } = params;
  const { next, readyToVerify } = buildExecutionCompletedRecord(record, turn);
  const saved = await save(next);
  const cleaned = await cleanupCollaborationSubtask({
    context,
    record: saved,
    subtaskId: record.collaboration.reviewerTaskId,
    save,
  });
  return { cleaned, readyToVerify };
}

export function hasAcpConfiguredTurn(runtime: ProjectRuntimeContext | undefined): boolean {
  return (
    runtime?.provider !== undefined &&
    typeof Reflect.get(runtime.provider, "startConfiguredTurn") === "function"
  );
}

export function buildReviewCompletedRecord(
  record: TaskCollaborationRecord,
  turn: AgentTurn,
): TaskCollaborationRecord {
  const review = turn.status === "completed" ? assistantText(turn) : "";
  return {
    ...record,
    collaboration: {
      ...record.collaboration,
      ...(review
        ? { phase: "completed", review }
        : {
            phase: "reviewFailed",
            canRetry: true,
            error:
              turn.error && turn.error.length > 0
                ? turn.error
                : "The reviewer ended without a written review",
          }),
    },
  };
}

export function buildExecutionCompletedRecord(
  record: TaskCollaborationRecord,
  turn: AgentTurn,
): { next: TaskCollaborationRecord; readyToVerify: boolean } {
  const executionSummary = turn.status === "completed" ? summarizeExecutionTurn(turn) : "";
  if (!executionSummary) {
    return {
      readyToVerify: false,
      next: {
        ...record,
        collaboration: {
          ...record.collaboration,
          phase: "executingFailed",
          canRetry: true,
          error:
            turn.error && turn.error.length > 0
              ? turn.error
              : "Executor ended without producing output",
        },
      },
    };
  }
  const shouldVerify =
    record.collaboration.autoVerify === true || parseExecutorHandBack(executionSummary);
  return {
    readyToVerify: shouldVerify,
    next: {
      ...record,
      collaboration: {
        ...record.collaboration,
        executionSummary,
        phase: shouldVerify ? "verifyingStarting" : "completed",
        canRetry: false,
      },
    },
  };
}

export function buildVerificationCompletedRecord(
  record: TaskCollaborationRecord,
  turn: AgentTurn,
): { next: TaskCollaborationRecord; nextRoundExecute: boolean } {
  const review = turn.status === "completed" ? assistantText(turn) : "";
  if (!review) {
    return {
      nextRoundExecute: false,
      next: {
        ...record,
        collaboration: {
          ...record.collaboration,
          phase: "verifyingFailed",
          canRetry: true,
          error:
            turn.error && turn.error.length > 0
              ? turn.error
              : "Planner ended without reporting verification results",
        },
      },
    };
  }
  const verdict = parseVerificationVerdict(review);
  const round = record.collaboration.round ?? 1;
  const maxRounds = record.collaboration.maxRounds ?? 2;
  if (verdict === "passed") {
    return {
      nextRoundExecute: false,
      next: {
        ...record,
        collaboration: {
          ...record.collaboration,
          phase: "completed",
          verdict: "passed",
          review,
          canRetry: false,
        },
      },
    };
  }
  if (verdict === "revise" && round < maxRounds) {
    const { reviewerTaskId: _reviewerTaskId, executionSummary: _execSummary, ...rest } =
      record.collaboration;
    const { reviewerTurnId: _reviewerTurnId, ...run } = record;
    return {
      nextRoundExecute: true,
      next: {
        ...run,
        attempt: record.attempt + 1,
        collaboration: {
          ...rest,
          round: round + 1,
          verdict: "revise",
          plan: review,
          review,
          phase: "executingStarting",
          canRetry: false,
        },
      },
    };
  }
  return {
    nextRoundExecute: false,
    next: {
      ...record,
      collaboration: {
        ...record.collaboration,
        verdict: "revise",
        plan: review,
        review,
        phase: "awaitingApproval",
        canRetry: false,
      },
    },
  };
}

export async function advanceLeadCompletedRecord(params: {
  record: TaskCollaborationRecord;
  turn: AgentTurn;
  save: (record: TaskCollaborationRecord) => Promise<TaskCollaborationRecord>;
}): Promise<TaskCollaborationRecord | undefined> {
  const { record, turn, save } = params;
  const mode = record.collaboration.mode ?? "review";
  const leadText = turn.status === "completed" ? assistantText(turn) : "";
  if (turn.status !== "completed" || (mode === "orchestrate" && !leadText)) {
    await save({
      ...record,
      collaboration: {
        ...record.collaboration,
        phase: "leadFailed",
        error:
          turn.error && turn.error.length > 0
            ? turn.error
            : mode === "orchestrate"
              ? "Planner stopped without producing an execution plan"
              : "Lead task ended before the review started",
      },
    });
    return undefined;
  }
  if (mode === "orchestrate") {
    const autoExecute = record.collaboration.autoExecute ?? true;
    const next = await save({
      ...record,
      handoff: leadText,
      collaboration: {
        ...record.collaboration,
        plan: leadText,
        phase: autoExecute ? "executingStarting" : "awaitingApproval",
        canRetry: false,
      },
    });
    return autoExecute ? next : undefined;
  }
  return save({
    ...record,
    handoff: leadText,
    collaboration: { ...record.collaboration, phase: "reviewStarting" },
  });
}


