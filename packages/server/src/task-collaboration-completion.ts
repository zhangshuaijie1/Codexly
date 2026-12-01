import type { TaskCollaborationRecord } from "@codexly/core";
import type { AgentTurn } from "@codexly/protocol";
import type { ProjectRuntimeContext } from "./routes/context.js";
import {
  assistantText,
  parseExecutorHandBack,
  parseVerificationVerdict,
  summarizeExecutionTurn,
} from "./task-collaboration-prompts.js";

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


