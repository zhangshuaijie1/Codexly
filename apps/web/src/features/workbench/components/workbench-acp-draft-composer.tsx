import { AgentQuotaControl } from "@codexly/ui/core/agent-quota-control";
import { useAcpDraftComposer } from "@codexly/ui/core/acp-draft-composer";
import { useAcpPreviewCatalog } from "@codexly/ui/core/acp-preview-cache";
import { useSelectedEngines } from "@codexly/ui/core/engine-selection";
import type { TaskCollaboration } from "@codexly/protocol";
import { useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { getCurrentLanguage, useTranslation } from "../../../i18n/i18n.js";
import { ComposerCollaborationControls } from "./composer-collaboration-controls.js";
import {
  extractAcpSelectionSummary,
  readStoredCollaborationState,
  resolveAcpCollaborationReviewer,
  writeStoredCollaborationState,
} from "./composer-collaboration-state.js";
import { collaborationQueryKey } from "./task-collaboration-queries.js";
import { WorkbenchComposerBase } from "./workbench-composer-base.js";
import type { WorkbenchComposerProps } from "./workbench-composer-contracts.js";

export function WorkbenchAcpDraftComposer(props: WorkbenchComposerProps) {
  const { t } = useTranslation("workbench");
  const queryClient = useQueryClient();
  const [collaborationState, setCollaborationState] = useState(readStoredCollaborationState);
  const availableEngines = useSelectedEngines() ?? ["codex", "claude"];
  const catalog = useAcpPreviewCatalog();
  const capture = props.scheduledCapture;
  const workspacePath =
    props.projectId !== "temporary" && props.projectPath ? props.projectPath : undefined;
  const draft = useAcpDraftComposer({
    client: props.client,
    projectId: props.projectId,
    workspace: props.projectPath,
    ...(props.composerDraftId ? { draftId: props.composerDraftId } : {}),
    ...(capture?.initialConfig.engine
      ? { initialEngine: capture.initialConfig.engine }
      : props.initialEngine
        ? { initialEngine: props.initialEngine }
        : {}),
    ...(capture ? { planConfig: capture.initialConfig } : {}),
    configurationLabel: t("composer.settingsTitle"),
    engineLabel: t("engine.select"),
    retryLabel: t("actions.retry"),
    language: getCurrentLanguage(),
  });
  return (
    <WorkbenchComposerBase
      {...props}
      models={[]}
      modelsPending={false}
      modelsError={null}
      fastModeAvailable={false}
      settings={undefined}
      acp={{
        availableCommands: draft.preview.availableCommands ?? [],
        configOptions: draft.preview.configOptions,
        ...(capture
          ? {
              capture: (input, attachments) =>
                capture.onCapture(input, attachments, draft.engine, draft.preview.values),
              captureConfigChanged:
                !draft.isPending &&
                ((capture.initialConfig.engine !== undefined &&
                  capture.initialConfig.engine !== draft.engine) ||
                  JSON.stringify(capture.initialConfig.values) !==
                    JSON.stringify(draft.preview.values)),
            }
          : {}),
        controls: draft.controls,
        leadingControls: draft.leadingControls,
        quotaControl: (
          <AgentQuotaControl
            engine={draft.engine}
            client={props.client}
            language={getCurrentLanguage()}
          />
        ),
        trailingControls: (
          <>
            {draft.trailingControls}
            {!capture ? (
              <ComposerCollaborationControls
                projectId={props.projectId}
                leadEngine={draft.engine}
                client={props.client}
                disabled={draft.isBusy}
                value={collaborationState}
                onChange={(next) => {
                  setCollaborationState(next);
                  writeStoredCollaborationState(next);
                }}
              />
            ) : null}
          </>
        ),
        isBusy: draft.isBusy,
        submit: (input, key) =>
          draft.submit(input, key, async (delivery) => {
            const read = props.client.readTask;
            if (!read) throw new Error("ACP 任务读取端口不可用");
            const reviewer = resolveAcpCollaborationReviewer({
              state: collaborationState,
              leadEngine: draft.engine,
              availableEngines,
              catalog,
            }).selection;
            const leadSummary = extractAcpSelectionSummary(
              draft.preview.configOptions,
              draft.preview.values,
            );
            const result = await props.client.submitTask(
              props.projectId,
              {
                type: "acp-prompt",
                engine: draft.engine,
                input,
                ...(delivery.overrides
                  ? {
                      initialConfig: null,
                      ...(delivery.values && Object.keys(delivery.values).length
                        ? { configOverrides: delivery.values }
                        : {}),
                    }
                  : { initialConfig: delivery.values }),
                ...(workspacePath === undefined ? {} : { workspacePath }),
                ...(delivery.recoveryKey ? { recoveryKey: delivery.recoveryKey } : {}),
                ...(reviewer && input.text.trim()
                  ? {
                      collaboration: {
                        prompt: input.text,
                        ...(workspacePath === undefined ? {} : { workspacePath }),
                        lead: {
                          engine: draft.engine,
                          model: leadSummary.model,
                          reasoningEffort: leadSummary.reasoningEffort,
                          configValues: draft.preview.values,
                        },
                        reviewer,
                      },
                    }
                  : {}),
              },
              { idempotencyKey: delivery.key },
            );
            const returnedCollaboration = (
              result as typeof result & { collaboration?: TaskCollaboration }
            ).collaboration;
            if (returnedCollaboration) {
              queryClient.setQueryData(collaborationQueryKey(props.projectId, result.taskId), {
                collaboration: returnedCollaboration,
                collaborations: [returnedCollaboration],
              });
            }
            // 正文与 checkpoint 必须来自同一次读取；失败保留原提交身份以安全重试。
            const response = await read.call(props.client, props.projectId, result.taskId);
            const snapshot = response.snapshot;
            if (
              snapshot.runtime !== "acp" ||
              snapshot.id !== result.taskId ||
              snapshot.projectId !== props.projectId
            )
              throw new Error("ACP 任务快照归属不匹配");
            return { ...result, acpSnapshot: { ...response, snapshot } };
          }),
      }}
    />
  );
}
