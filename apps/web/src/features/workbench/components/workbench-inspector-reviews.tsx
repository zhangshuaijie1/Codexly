import type { AgentItemStatus, TaskCollaboration } from "@codexly/protocol";
import { Eye, LoaderCircle, Play, RotateCw, ShieldAlert, ShieldCheck, Square } from "lucide-react";
import { useTranslation } from "../../../i18n/i18n.js";
import "../../../i18n/workbench-collaboration.js";
import { MessageResponse } from "../../../shared/components/agent/message-response.js";
import { Button } from "../../../shared/components/core/button.js";
import type { SubagentSelection } from "./subagent.js";
import {
  activeCollaborationPhases,
  failedCollaborationPhases,
  formatReviewerBadge,
  type TimelineCollaborationProps,
} from "./task-collaboration-queries.js";

function toSubagentStatus(phase: TaskCollaboration["phase"]): AgentItemStatus {
  if (activeCollaborationPhases.has(phase)) return "running";
  if (failedCollaborationPhases.has(phase)) return "failed";
  return "completed";
}

export function WorkbenchInspectorReviews({
  collaboration,
  onOpenSubagent,
}: Readonly<{
  collaboration: TimelineCollaborationProps;
  onOpenSubagent: (selection: SubagentSelection) => void;
}>) {
  const { t } = useTranslation("workbench");
  const {
    items: collaborations,
    approvingId,
    approveError,
    cancelingId,
    cancelError,
    retryingId,
    retryError,
    verifyingId,
    verifyError,
    onApprove,
    onCancel,
    onRetry,
    onRevise,
    onVerify,
  } = collaboration;
  if (collaborations.length === 0) {
    return (
      <div className="flex h-full items-center justify-center p-4 text-caption text-muted-foreground">
        {t("collaboration.inspectorEmpty")}
      </div>
    );
  }
  const latestId = collaborations.at(-1)?.id;
  return (
    <div className="h-full space-y-2.5 overflow-y-auto p-2.5">
      <div className="flex items-center justify-between px-1 text-caption text-muted-foreground">
        <span>{t("collaboration.inspectorCount", { count: collaborations.length })}</span>
      </div>
      {[...collaborations].reverse().map((item, reverseIndex) => {
        const round = collaborations.length - reverseIndex;
        const isOrchestrate = item.mode === "orchestrate";
        const isRunning = activeCollaborationPhases.has(item.phase);
        const isFailed = failedCollaborationPhases.has(item.phase);
        const awaitingApproval = item.phase === "awaitingApproval";
        const StatusIcon = isFailed ? ShieldAlert : isRunning ? LoaderCircle : ShieldCheck;
        const executorIds = item.executorTaskIds?.length
          ? item.executorTaskIds
          : item.reviewerTaskId
            ? [item.reviewerTaskId]
            : [];
        const itemError =
          cancelingId === item.id
            ? (cancelError?.message ?? item.error)
            : verifyingId === item.id
              ? (verifyError?.message ?? item.error)
              : approvingId === item.id
                ? (approveError?.message ?? item.error)
                : retryingId === item.id
                  ? (retryError?.message ?? item.error)
                  : item.error;
        const canVerify =
          isOrchestrate &&
          item.phase === "completed" &&
          item.verdict !== "passed" &&
          Boolean(item.executionSummary) &&
          Boolean(onVerify);
        const bodyText =
          isOrchestrate && item.phase === "completed"
            ? (item.review ?? item.executionSummary)
            : (item.review ?? item.plan);
        const status = toSubagentStatus(item.phase);
        return (
          <article
            key={item.id}
            className="rounded-surface border border-separator bg-background p-2.5 text-body-small"
          >
            <div className="flex items-start gap-2">
              <StatusIcon
                aria-hidden="true"
                className={`mt-0.5 size-3.5 shrink-0 ${
                  isFailed ? "text-danger" : isRunning ? "animate-spin text-brand" : "text-brand"
                }`}
              />
              <div className="min-w-0 flex-1">
                <div className="flex flex-wrap items-center gap-1.5">
                  <span className="font-medium text-foreground">
                    {isOrchestrate
                      ? t("collaboration.orchestrateRound", {
                          round: item.round ?? 1,
                          max: item.maxRounds ?? 2,
                        })
                      : t("collaboration.roundLabel", { round })}
                  </span>
                  <span className="truncate rounded-control bg-control px-1.5 py-0.5 text-caption text-muted-foreground">
                    {formatReviewerBadge(item.reviewer)}
                  </span>
                </div>
                <p className="mt-0.5 text-caption text-muted-foreground">
                  {t(`collaboration.phase.${item.phase}`)}
                </p>
                {item.promptSummary && (
                  <p className="mt-1 line-clamp-2 break-words text-caption text-foreground/80">
                    {item.promptSummary}
                  </p>
                )}
              </div>
            </div>
            {itemError && (
              <p role="alert" className="mt-2 break-words text-caption text-danger">
                {itemError}
              </p>
            )}
            <div className="mt-2 flex flex-wrap items-center gap-1.5">
              {executorIds.map((subtaskId, idx) => (
                <Button
                  key={subtaskId}
                  type="button"
                  size="compact"
                  variant="outline"
                  className="h-6 gap-1 px-2 text-caption"
                  onClick={() => {
                    onOpenSubagent({
                      taskId: subtaskId,
                      status: idx === executorIds.length - 1 ? status : "completed",
                    });
                  }}
                >
                  <Eye aria-hidden="true" className="size-3" />
                  <span>
                    {executorIds.length > 1
                      ? `${t("collaboration.roundLabel", { round: idx + 1 })} ${t("collaboration.viewSubtaskProcess")}`
                      : t("collaboration.viewSubtaskProcess")}
                  </span>
                </Button>
              ))}
              {isRunning && onCancel && (
                <Button
                  type="button"
                  size="compact"
                  variant="outline"
                  className="h-6 gap-1 px-2 text-caption"
                  disabled={cancelingId === item.id}
                  onClick={() => {
                    onCancel(item.id);
                  }}
                >
                  <Square aria-hidden="true" className="size-3" />
                  <span>{t("collaboration.stop")}</span>
                </Button>
              )}
              {awaitingApproval && onApprove && (
                <Button
                  type="button"
                  size="compact"
                  variant="default"
                  className="h-6 gap-1 px-2 text-caption"
                  disabled={approvingId === item.id}
                  onClick={() => {
                    onApprove(item.id);
                  }}
                >
                  <Play aria-hidden="true" className="size-3" />
                  <span>
                    {item.verdict === "revise"
                      ? t("collaboration.approveContinue")
                      : t("collaboration.approveExecute")}
                  </span>
                </Button>
              )}
              {!isOrchestrate && item.review && onRevise && (
                <Button
                  type="button"
                  size="compact"
                  variant="outline"
                  className="h-6 px-2 text-caption"
                  onClick={() => {
                    onRevise(`${t("collaboration.revisePrompt")}\n\n${item.review ?? ""}`);
                  }}
                >
                  {t("collaboration.revise")}
                </Button>
              )}
              {item.canRetry && onRetry && (
                <Button
                  type="button"
                  size="compact"
                  variant="outline"
                  className="h-6 gap-1 px-2 text-caption"
                  disabled={retryingId === item.id}
                  onClick={() => {
                    onRetry(item.id);
                  }}
                >
                  <RotateCw aria-hidden="true" className="size-3" />
                  <span>{t("collaboration.retry")}</span>
                </Button>
              )}
              {canVerify && onVerify && (
                <Button
                  type="button"
                  size="compact"
                  variant="outline"
                  className="h-6 gap-1 px-2 text-caption"
                  disabled={verifyingId === item.id}
                  onClick={() => {
                    onVerify(item.id);
                  }}
                >
                  <ShieldCheck aria-hidden="true" className="size-3" />
                  <span>{t("collaboration.verifyNow")}</span>
                </Button>
              )}
            </div>
            {bodyText && (
              <details
                open={item.id === latestId}
                className="mt-2 border-t border-separator/60 pt-1.5"
              >
                <summary className="cursor-pointer py-0.5 text-caption font-medium text-muted-foreground">
                  {t("collaboration.result")}
                </summary>
                <div className="max-h-72 overflow-y-auto pt-1.5">
                  <MessageResponse mode="static">{bodyText}</MessageResponse>
                </div>
              </details>
            )}
          </article>
        );
      })}
    </div>
  );
}
