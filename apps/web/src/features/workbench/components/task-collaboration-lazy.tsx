import { lazy, Suspense } from "react";
import type { MessageFileReference } from "../../../shared/components/agent/message.js";
import type { TimelineCollaborationProps } from "./task-collaboration-queries.js";

const LazyTurnCollaborationCard = lazy(async () => {
  const module = await import("./task-collaboration.js");
  return { default: module.TurnCollaborationCard };
});

export function LazyTurnCollaborationList({
  collaboration,
  onOpenSourceFile,
}: Readonly<{
  collaboration?: TimelineCollaborationProps | undefined;
  onOpenSourceFile?: ((reference: MessageFileReference) => void) | undefined;
}>) {
  if (!collaboration?.items.length) return null;
  return (
    <Suspense fallback={null}>
      {collaboration.items.map((item) => (
        <LazyTurnCollaborationCard
          key={item.id}
          collaboration={item}
          approving={collaboration.approvingId === item.id}
          approveError={
            collaboration.approvingId === item.id ? (collaboration.approveError ?? null) : null
          }
          canceling={collaboration.cancelingId === item.id}
          cancelError={
            collaboration.cancelingId === item.id ? (collaboration.cancelError ?? null) : null
          }
          retrying={collaboration.retryingId === item.id}
          retryError={
            collaboration.retryingId === item.id ? (collaboration.retryError ?? null) : null
          }
          verifying={collaboration.verifyingId === item.id}
          verifyError={
            collaboration.verifyingId === item.id ? (collaboration.verifyError ?? null) : null
          }
          {...(collaboration.onApprove ? { onApprove: collaboration.onApprove } : {})}
          {...(collaboration.onCancel ? { onCancel: collaboration.onCancel } : {})}
          {...(collaboration.onInspect ? { onInspectReview: collaboration.onInspect } : {})}
          {...(onOpenSourceFile ? { onOpenSourceFile } : {})}
          {...(collaboration.onRetry ? { onRetry: collaboration.onRetry } : {})}
          {...(collaboration.onRevise ? { onRevise: collaboration.onRevise } : {})}
          {...(collaboration.onVerify ? { onVerify: collaboration.onVerify } : {})}
        />
      ))}
    </Suspense>
  );
}
