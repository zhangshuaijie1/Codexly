import type { TaskCollaboration } from "@codexly/protocol";
import { Eye, LoaderCircle, Play, RotateCw, ShieldAlert, ShieldCheck, Square } from "lucide-react";
import { useTranslation } from "../../../i18n/i18n.js";
import "../../../i18n/workbench-collaboration.js";
import type { MessageFileReference } from "../../../shared/components/agent/message.js";
import { MessageResponse } from "../../../shared/components/agent/message-response.js";
import { Button } from "../../../shared/components/core/button.js";
import {
  activeCollaborationPhases,
  failedCollaborationPhases,
  formatReviewerBadge,
} from "./task-collaboration-queries.js";

function phaseTextKey(collaboration: TaskCollaboration): string {
  if (collaboration.mode === "orchestrate") {
    if (collaboration.phase === "leadRunning") return "collaboration.orchestratePhase.leadRunning";
    if (collaboration.phase === "leadFailed") return "collaboration.orchestratePhase.leadFailed";
    if (collaboration.phase === "awaitingApproval") {
      return collaboration.verdict === "revise"
        ? "collaboration.orchestratePhase.awaitingRevise"
        : "collaboration.orchestratePhase.awaitingApproval";
    }
    if (collaboration.phase === "completed") {
      return collaboration.verdict === "passed"
        ? "collaboration.orchestratePhase.completed"
        : "collaboration.orchestratePhase.executed";
    }
  }
  return `collaboration.phase.${collaboration.phase}`;
}

export function TurnCollaborationCard({
  collaboration,
  approving,
  approveError,
  canceling,
  cancelError,
  retrying,
  retryError,
  verifying,
  verifyError,
  onApprove,
  onCancel,
  onInspectReview,
  onOpenSourceFile,
  onRetry,
  onRevise,
  onVerify,
}: Readonly<{
  collaboration: TaskCollaboration;
  approving?: boolean;
  approveError?: Error | null;
  canceling?: boolean;
  cancelError?: Error | null;
  retrying?: boolean;
  retryError?: Error | null;
  verifying?: boolean;
  verifyError?: Error | null;
  onApprove?: (collaborationId: string) => void;
  onCancel?: (collaborationId: string) => void;
  onInspectReview?: (collaboration: TaskCollaboration) => void;
  onOpenSourceFile?: (reference: MessageFileReference) => void;
  onRetry?: (collaborationId: string) => void;
  onRevise?: (prompt: string) => void;
  onVerify?: (collaborationId: string) => void;
}>) {
  const { t } = useTranslation("workbench");
  const isOrchestrate = collaboration.mode === "orchestrate";
  const isRunning = activeCollaborationPhases.has(collaboration.phase);
  const isFailed = failedCollaborationPhases.has(collaboration.phase);
  const awaitingApproval = collaboration.phase === "awaitingApproval";
  const canVerify =
    isOrchestrate &&
    collaboration.phase === "completed" &&
    collaboration.verdict !== "passed" &&
    Boolean(collaboration.executionSummary) &&
    Boolean(onVerify);
  const StatusIcon = isFailed ? ShieldAlert : isRunning ? LoaderCircle : ShieldCheck;
  const errorText =
    cancelError?.message ??
    verifyError?.message ??
    approveError?.message ??
    retryError?.message ??
    collaboration.error;
  const bodyText =
    isOrchestrate && collaboration.phase === "completed"
      ? (collaboration.review ?? collaboration.executionSummary)
      : (collaboration.review ?? collaboration.plan);
  const hasActions =
    (isRunning && Boolean(onCancel)) ||
    (awaitingApproval && Boolean(onApprove)) ||
    collaboration.canRetry ||
    canVerify ||
    (!isOrchestrate && Boolean(collaboration.review) && Boolean(onRevise));
  return (
    <section
      aria-label={t("collaboration.title")}
      className="rounded-surface border border-separator bg-panel/70 px-3.5 py-2.5 text-body-small"
      data-collaboration-id={collaboration.id}
      data-collaboration-phase={collaboration.phase}
    >
      <div className="flex flex-wrap items-center gap-2">
        <StatusIcon
          aria-hidden="true"
          className={`size-4 shrink-0 ${
            isFailed ? "text-danger" : isRunning ? "animate-spin text-brand" : "text-brand"
          }`}
        />
        <span className="font-medium text-foreground">
          {isOrchestrate ? t("collaboration.modeOrchestrate") : t("collaboration.inlineTitle")}
        </span>
        {isOrchestrate && collaboration.round !== undefined && (
          <span className="rounded-control bg-brand/10 px-1.5 py-0.5 text-caption font-medium text-brand">
            {t("collaboration.orchestrateRound", {
              round: collaboration.round,
              max: collaboration.maxRounds ?? 2,
            })}
          </span>
        )}
        <span className="rounded-control bg-control px-1.5 py-0.5 text-caption text-muted-foreground">
          {formatReviewerBadge(collaboration.reviewer)}
        </span>
        <span role="status" className="grow text-caption text-muted-foreground">
          {t(phaseTextKey(collaboration))}
        </span>
        {onInspectReview && (
          <Button
            type="button"
            variant="ghost"
            size="compact"
            className="h-6 gap-1 px-1.5 text-caption"
            onClick={() => {
              onInspectReview(collaboration);
            }}
          >
            <Eye aria-hidden="true" className="size-3.5" />
            <span>
              {isOrchestrate ? t("collaboration.inspectExecutor") : t("collaboration.inspectSubtask")}
            </span>
          </Button>
        )}
      </div>
      {errorText && (
        <p role="alert" className="mt-2 break-words text-caption text-danger">
          {errorText}
        </p>
      )}
      {bodyText &&
        (isOrchestrate && collaboration.phase !== "completed" ? (
          <details className="mt-2 border-t border-separator/70 pt-2">
            <summary className="cursor-pointer py-0.5 text-caption font-medium text-muted-foreground">
              {t("collaboration.result")}
            </summary>
            <div className="pt-1.5">
              <MessageResponse
                mode="static"
                {...(onOpenSourceFile ? { onOpenFileReference: onOpenSourceFile } : {})}
              >
                {bodyText}
              </MessageResponse>
            </div>
          </details>
        ) : (
          <div className="mt-2 border-t border-separator/70 pt-2">
            <MessageResponse
              mode="static"
              {...(onOpenSourceFile ? { onOpenFileReference: onOpenSourceFile } : {})}
            >
              {bodyText}
            </MessageResponse>
          </div>
        ))}
      {hasActions && (
        <div className="mt-2 flex flex-wrap items-center gap-2">
          {isRunning && onCancel && (
            <Button
              type="button"
              variant="outline"
              size="compact"
              disabled={canceling}
              onClick={() => {
                onCancel(collaboration.id);
              }}
            >
              <Square aria-hidden="true" className="mr-1 size-3" />
              {t("collaboration.stop")}
            </Button>
          )}
          {awaitingApproval && onApprove && (
            <Button
              type="button"
              variant="default"
              size="compact"
              disabled={approving}
              onClick={() => {
                onApprove(collaboration.id);
              }}
            >
              <Play aria-hidden="true" className="mr-1 size-3" />
              {collaboration.verdict === "revise"
                ? t("collaboration.approveContinue")
                : t("collaboration.approveExecute")}
            </Button>
          )}
          {!isOrchestrate && collaboration.review && onRevise && (
            <Button
              type="button"
              variant="outline"
              size="compact"
              onClick={() => {
                onRevise(`${t("collaboration.revisePrompt")}\n\n${collaboration.review ?? ""}`);
              }}
            >
              {t("collaboration.revise")}
            </Button>
          )}
          {collaboration.canRetry && onRetry && (
            <Button
              type="button"
              variant="outline"
              size="compact"
              disabled={retrying}
              onClick={() => {
                onRetry(collaboration.id);
              }}
            >
              <RotateCw aria-hidden="true" className="mr-1 size-3" />
              {t("collaboration.retry")}
            </Button>
          )}
          {canVerify && onVerify && (
            <Button
              type="button"
              variant="outline"
              size="compact"
              disabled={verifying}
              onClick={() => {
                onVerify(collaboration.id);
              }}
            >
              <ShieldCheck aria-hidden="true" className="mr-1 size-3" />
              {t("collaboration.verifyNow")}
            </Button>
          )}
        </div>
      )}
    </section>
  );
}
