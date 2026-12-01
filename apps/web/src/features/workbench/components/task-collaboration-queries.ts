import type { CodexlyClient } from "@codexly/client";
import { agentEngineName, type TaskCollaboration } from "@codexly/protocol";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect, useRef } from "react";
import type { WorkbenchInspectorTab } from "./workbench-inspector-tabs.js";
import { inspectorOverlayQuery } from "./workbench-panel-layout.js";

export type TimelineCollaborationProps = Readonly<{
  items: readonly TaskCollaboration[];
  approvingId?: string | undefined;
  approveError?: Error | null;
  cancelingId?: string | undefined;
  cancelError?: Error | null;
  retryingId?: string | undefined;
  retryError?: Error | null;
  verifyingId?: string | undefined;
  verifyError?: Error | null;
  onApprove?: (collaborationId: string) => void;
  onCancel?: (collaborationId: string) => void;
  onInspect?: (collaboration: TaskCollaboration) => void;
  onRetry?: (collaborationId: string) => void;
  onRevise?: (prompt: string) => void;
  onVerify?: (collaborationId: string) => void;
}>;

export const collaborationQueryKey = (projectId: string, taskId: string | undefined) =>
  ["task-collaboration", projectId, taskId ?? ""] as const;

export const activeCollaborationPhases = new Set<TaskCollaboration["phase"]>([
  "leadRunning",
  "reviewStarting",
  "reviewRunning",
  "executingStarting",
  "executingRunning",
  "verifyingStarting",
  "verifyingRunning",
]);

export const failedCollaborationPhases = new Set<TaskCollaboration["phase"]>([
  "leadFailed",
  "reviewFailed",
  "executingFailed",
  "verifyingFailed",
]);

export function formatReviewerBadge(reviewer: TaskCollaboration["reviewer"]): string {
  const engine = agentEngineName(reviewer.engine);
  if (!reviewer.model) return engine;
  return reviewer.reasoningEffort
    ? `${engine} · ${reviewer.model} (${reviewer.reasoningEffort})`
    : `${engine} · ${reviewer.model}`;
}

type CollaborationInspectorSync = Readonly<{
  active: boolean;
  isTaskRunning?: boolean;
  scopeKey: string;
  setInspectorTabState: (state: { scopeKey: string; tab: WorkbenchInspectorTab }) => void;
  setInspectorOpen: (open: boolean) => void;
}>;

export function fetchTaskCollaborations(
  client: Partial<Pick<CodexlyClient, "readTaskCollaboration">>,
  projectId: string,
  taskId: string | undefined,
  signal?: AbortSignal,
) {
  if (taskId === undefined || client.readTaskCollaboration === undefined) {
    return Promise.resolve({ collaboration: null, collaborations: [] });
  }
  return client.readTaskCollaboration(projectId, taskId, signal ? { signal } : {});
}

export function useTaskCollaborations(
  client: Partial<
    Pick<
      CodexlyClient,
      | "approveTaskCollaboration"
      | "stopTaskCollaboration"
      | "readTaskCollaboration"
      | "retryTaskCollaboration"
      | "verifyTaskCollaboration"
    >
  >,
  projectId: string,
  taskId: string | undefined,
  sync?: CollaborationInspectorSync,
) {
  const queries = useQueryClient();
  const queryKey = collaborationQueryKey(projectId, taskId);
  const query = useQuery({
    queryKey,
    enabled: taskId !== undefined && client.readTaskCollaboration !== undefined,
    queryFn: ({ signal }) => fetchTaskCollaborations(client, projectId, taskId, signal),
    refetchInterval: ({ state }) =>
      state.data?.collaborations.some((item) => activeCollaborationPhases.has(item.phase))
        ? 1200
        : false,
    retry: 1,
    staleTime: 1000,
  });
  const wasRunningRef = useRef(false);
  useEffect(() => {
    const running = sync?.isTaskRunning === true;
    if (wasRunningRef.current && !running && taskId !== undefined) {
      void queries.invalidateQueries({ queryKey });
    }
    wasRunningRef.current = running;
  }, [queries, queryKey, sync?.isTaskRunning, taskId]);
  const collaborations = query.data?.collaborations ?? [];
  const autoOpenedReviewIdRef = useRef<string | undefined>(undefined);
  const activeReviewId = collaborations.findLast(
    (item) =>
      item.phase === "reviewStarting" ||
      item.phase === "reviewRunning" ||
      item.phase === "executingStarting" ||
      item.phase === "executingRunning",
  )?.id;
  useEffect(() => {
    if (!sync?.active || activeReviewId === undefined) return;
    if (autoOpenedReviewIdRef.current === activeReviewId) return;
    autoOpenedReviewIdRef.current = activeReviewId;
    sync.setInspectorTabState({ scopeKey: sync.scopeKey, tab: "reviews" });
    if (!window.matchMedia(inspectorOverlayQuery).matches) sync.setInspectorOpen(true);
  }, [activeReviewId, sync]);
  const updateCache = (updated: TaskCollaboration) => {
    queries.setQueryData<{
      collaboration: TaskCollaboration | null;
      collaborations: TaskCollaboration[];
    }>(queryKey, (previous) => {
      const list = previous?.collaborations ?? [];
      const exists = list.some((item) => item.id === updated.id);
      const nextList = exists
        ? list.map((item) => (item.id === updated.id ? updated : item))
        : [...list, updated];
      return { collaboration: nextList.at(-1) ?? updated, collaborations: nextList };
    });
  };
  const actionMutation = useMutation({
    mutationFn: ({
      kind,
      id,
    }: {
      kind: "retry" | "approve" | "verify" | "cancel";
      id?: string;
    }) => {
      if (!taskId) return Promise.reject(new Error("Collaboration action unavailable"));
      if (kind === "approve") {
        if (!client.approveTaskCollaboration)
          return Promise.reject(new Error("Collaboration approve unavailable"));
        return client.approveTaskCollaboration(
          projectId,
          taskId,
          id === undefined ? {} : { collaborationId: id },
        );
      }
      const fn =
        kind === "retry"
          ? client.retryTaskCollaboration
          : kind === "verify"
            ? client.verifyTaskCollaboration
            : client.stopTaskCollaboration;
      if (!fn) return Promise.reject(new Error("Collaboration action unavailable"));
      return fn.call(client, projectId, taskId, id);
    },
    onSuccess: updateCache,
  });
  const activeKind = actionMutation.isPending ? actionMutation.variables.kind : undefined;
  const activeId = actionMutation.isPending ? actionMutation.variables.id : undefined;
  const errKind = actionMutation.error ? actionMutation.variables.kind : undefined;
  const act = (kind: "approve" | "cancel" | "retry" | "verify") => (id?: string) => {
    actionMutation.mutate({ kind, ...(id === undefined ? {} : { id }) });
  };
  const approvingId = activeKind === "approve" ? activeId : undefined;
  const approveError = errKind === "approve" ? actionMutation.error : null;
  const approveCollaboration = act("approve");
  const cancelingId = activeKind === "cancel" ? activeId : undefined;
  const cancelError = errKind === "cancel" ? actionMutation.error : null;
  const cancelCollaboration = act("cancel");
  const retryingId = activeKind === "retry" ? activeId : undefined;
  const retryError = errKind === "retry" ? actionMutation.error : null;
  const retryCollaboration = act("retry");
  const verifyingId = activeKind === "verify" ? activeId : undefined;
  const verifyError = errKind === "verify" ? actionMutation.error : null;
  const verifyCollaboration = act("verify");
  const timelineProps: TimelineCollaborationProps = {
    items: collaborations,
    approvingId,
    approveError,
    onApprove: approveCollaboration,
    cancelingId,
    cancelError,
    onCancel: cancelCollaboration,
    retryingId,
    retryError,
    onRetry: retryCollaboration,
    verifyingId,
    verifyError,
    onVerify: verifyCollaboration,
  };
  return {
    collaborations,
    approvingId,
    approveError,
    approveCollaboration,
    cancelingId,
    cancelError,
    cancelCollaboration,
    retryingId,
    retryError,
    retryCollaboration,
    verifyingId,
    verifyError,
    verifyCollaboration,
    timelineProps,
  };
}
