import type { PendingRequest } from "@codexly/protocol";
import { Message as AgentMessage } from "../../../shared/components/agent/message.js";
import type { TaskStore } from "../../conversation/runtime/task-store.js";
import type { PendingRequestResolution } from "./pending-request.js";
import { PendingPromptDisplay, type PendingPrompt } from "./pending-prompt.js";
import { StoreTaskNoticeList } from "./task-timeline-notices.js";
import { StorePendingRequestList } from "./task-timeline-pending-requests.js";
import { RunningReplyStatus } from "./task-timeline-running.js";
import { TurnProcessingTime } from "./task-timeline-status.js";
import type { ComponentProps } from "react";

type TaskNotice = ComponentProps<typeof StoreTaskNoticeList>["notices"][number];

export function TaskTimelineStoreFooter({
  connected,
  hasNotices,
  hasSubmittedUser,
  hasVisiblePendingRequest,
  notices,
  onResolvePendingRequest,
  pendingPrompt,
  showPendingSubmission,
  store,
  submissionStartedAt,
}: Readonly<{
  connected: boolean;
  hasNotices: boolean;
  hasSubmittedUser: boolean;
  hasVisiblePendingRequest: boolean;
  notices: readonly TaskNotice[];
  onResolvePendingRequest: (
    request: PendingRequest,
    resolution: PendingRequestResolution,
    idempotencyKey: string,
  ) => Promise<void>;
  pendingPrompt: PendingPrompt | undefined;
  showPendingSubmission: boolean;
  store: TaskStore;
  submissionStartedAt: string | undefined;
}>) {
  return (
    <>
      {hasNotices ? <StoreTaskNoticeList notices={notices} /> : null}
      {hasVisiblePendingRequest ? (
        <StorePendingRequestList
          connected={connected}
          onResolvePendingRequest={onResolvePendingRequest}
          store={store}
        />
      ) : null}
      {showPendingSubmission ? (
        pendingPrompt !== undefined && !hasSubmittedUser ? (
          <PendingPromptDisplay
            prompt={pendingPrompt}
            {...(submissionStartedAt === undefined ? {} : { startedAt: submissionStartedAt })}
          />
        ) : (
          <AgentMessage from="assistant">
            <TurnProcessingTime
              status="running"
              completedAt={null}
              startedAt={submissionStartedAt ?? null}
            />
            <RunningReplyStatus />
          </AgentMessage>
        )
      ) : null}
    </>
  );
}
