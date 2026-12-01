import {
  AcpComposerReasoning,
  AcpModelSelector,
} from "@codexly/ui/core/acp-model-selector";
import {
  modelScopedAcpOptions,
  overlayAcpConfig,
  resetAcpModelOverrides,
  useAcpPreviewCatalog,
} from "@codexly/ui/core/acp-preview-cache";
import { useSelectedEngines } from "@codexly/ui/core/engine-selection";
import type { AcpDraftClient } from "@codexly/ui/core/use-acp-draft";
import { agentEngineName, type AgentEngine } from "@codexly/protocol";
import { ChevronDown, ShieldCheck } from "lucide-react";
import { useCallback, useRef, useState } from "react";
import { getCurrentLanguage, useTranslation } from "../../../i18n/i18n.js";
import "../../../i18n/workbench-collaboration.js";
import { Button } from "../../../shared/components/core/button.js";
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "../../../shared/components/core/popover.js";
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "../../../shared/components/core/tooltip.js";
import {
  resolveAcpCollaborationReviewer,
  type CollaborationComposerState,
} from "./composer-collaboration-state.js";

const fallbackEngines: readonly AgentEngine[] = ["codex", "claude"];

export function ComposerCollaborationControls({
  projectId,
  leadEngine,
  client,
  disabled,
  value,
  onChange,
}: Readonly<{
  projectId: string;
  leadEngine: AgentEngine;
  client?: Partial<AcpDraftClient> | undefined;
  disabled: boolean;
  value: CollaborationComposerState;
  onChange: (next: CollaborationComposerState) => void;
}>) {
  const { t } = useTranslation("workbench");
  const [open, setOpen] = useState(false);
  const availableEngines = useSelectedEngines() ?? fallbackEngines;
  const catalog = useAcpPreviewCatalog();
  const previewInputsRef = useRef({ acpValues: value.acpValues, catalog });
  previewInputsRef.current = { acpValues: value.acpValues, catalog };
  const hasPreview = typeof client?.previewAcpConfig === "function";
  const loadOptions = useCallback(
    (targetEngine: AgentEngine, signal: AbortSignal) => {
      if (!client?.previewAcpConfig) return Promise.resolve([]);
      const { acpValues, catalog: latestCatalog } = previewInputsRef.current;
      return client
        .previewAcpConfig(
          projectId,
          targetEngine,
          { values: acpValues?.[targetEngine] ?? latestCatalog[targetEngine]?.values ?? {} },
          { signal },
        )
        .then((res) => res.configOptions);
    },
    [client, projectId],
  );
  const resolved = resolveAcpCollaborationReviewer({
    state: value,
    leadEngine,
    availableEngines,
    catalog,
  });
  if (!resolved.available) return null;

  const engine = resolved.engine;
  const preview = catalog[engine];
  const baseOptions = modelScopedAcpOptions(
    resolved.options,
    preview,
    resolved.values,
  );
  const currentOptions = overlayAcpConfig(baseOptions, resolved.values);
  const isOrchestrate = resolved.mode === "orchestrate";
  const badge = resolved.modelLabel
    ? `${agentEngineName(engine)} · ${resolved.modelLabel}`
    : agentEngineName(engine);

  const updateEngineConfig = (targetEngine: AgentEngine, configId: string, val: string | boolean) => {
    const prevValues = value.acpValues?.[targetEngine] ?? catalog[targetEngine]?.values ?? {};
    const targetCatalog = catalog[targetEngine];
    const resetValues = resetAcpModelOverrides(
      targetCatalog?.configOptions ?? [],
      targetCatalog,
      prevValues,
      configId,
      val,
    );
    onChange({
      ...value,
      reviewerEngine: targetEngine,
      acpValues: {
        ...value.acpValues,
        [targetEngine]: { ...resetValues, [configId]: val },
      },
    });
  };

  return (
    <div className="flex items-center gap-0.5">
      <Tooltip>
        <TooltipTrigger asChild>
          <Button
            aria-label={t("collaboration.toggleAria")}
            aria-pressed={value.enabled}
            className={
              value.enabled
                ? "h-7 gap-1 rounded-control bg-brand/12 px-2 text-caption font-medium text-brand hover:bg-brand/18"
                : "h-7 gap-1 rounded-control px-2 text-caption text-muted-foreground"
            }
            data-collaboration-toggle=""
            disabled={disabled}
            onClick={() => {
              onChange({ ...value, enabled: !value.enabled });
            }}
            size="compact"
            type="button"
            variant="ghost"
          >
            <ShieldCheck aria-hidden="true" className="size-3.5 shrink-0" />
            <span>{isOrchestrate ? t("collaboration.modeOrchestrate") : t("collaboration.toggle")}</span>
          </Button>
        </TooltipTrigger>
        <TooltipContent>
          {isOrchestrate ? t("collaboration.orchestrateHint") : t("collaboration.toggleHint")}
        </TooltipContent>
      </Tooltip>
      {value.enabled && (
        <Popover open={open} onOpenChange={setOpen}>
          <PopoverTrigger asChild>
            <Button
              aria-label={t("collaboration.configureReviewer")}
              className="h-7 max-w-44 gap-1 rounded-control px-1.5 text-caption text-foreground"
              data-collaboration-reviewer=""
              disabled={disabled}
              size="compact"
              type="button"
              variant="ghost"
            >
              <span className="truncate">{badge}</span>
              <ChevronDown aria-hidden="true" className="size-3 shrink-0 text-muted-foreground" />
            </Button>
          </PopoverTrigger>
          <PopoverContent align="start" side="top" sideOffset={6} className="w-80 p-3">
            <div className="grid gap-2.5">
              <div className="flex items-center justify-between gap-2">
                <span className="text-caption font-medium text-foreground">
                  {t("collaboration.modeLabel")}
                </span>
                <div className="flex items-center gap-1 rounded-control bg-control p-0.5">
                  {(["orchestrate", "review"] as const).map((candidate) => (
                    <Button
                      key={candidate}
                      size="compact"
                      type="button"
                      variant={resolved.mode === candidate ? "secondary" : "ghost"}
                      className="h-6 px-2 text-caption"
                      onClick={() => {
                        onChange({ ...value, mode: candidate });
                      }}
                    >
                      {candidate === "review"
                        ? t("collaboration.toggle")
                        : t("collaboration.modeOrchestrate")}
                    </Button>
                  ))}
                </div>
              </div>
              <div className="flex items-center justify-between gap-2">
                <span className="text-caption font-medium text-foreground">
                  {isOrchestrate
                    ? t("collaboration.executorRole")
                    : t("collaboration.reviewerReadOnly")}
                </span>
              </div>
              <div className="flex flex-wrap items-center gap-1 rounded-control border border-separator bg-background px-1.5 py-1">
                <AcpModelSelector
                  engine={engine}
                  engines={availableEngines}
                  options={currentOptions}
                  catalog={catalog}
                  disabled={disabled}
                  error={null}
                  language={getCurrentLanguage()}
                  selectDefaultEngine={(nextEngine) => {
                    onChange({ ...value, reviewerEngine: nextEngine });
                  }}
                  {...(hasPreview ? { loadOptions } : {})}
                  onSelect={(targetEngine, id, val) => {
                    updateEngineConfig(targetEngine, id, val);
                  }}
                />
                <AcpComposerReasoning
                  engine={engine}
                  options={currentOptions}
                  disabled={disabled}
                  error={null}
                  language={getCurrentLanguage()}
                  label={t("composer.reasonEffortSelect")}
                  onChange={(id, val) => {
                    updateEngineConfig(engine, id, val);
                  }}
                />
              </div>
              {isOrchestrate && (
                <>
                  <label className="flex cursor-pointer items-center gap-2 text-caption text-foreground">
                    <input
                      checked={resolved.autoExecute}
                      className="size-3.5 accent-brand"
                      disabled={disabled}
                      onChange={(event) => {
                        onChange({ ...value, autoExecute: event.target.checked });
                      }}
                      type="checkbox"
                    />
                    <span>{t("collaboration.autoExecuteLabel")}</span>
                  </label>
                  <label className="flex cursor-pointer items-center gap-2 text-caption text-foreground">
                    <input
                      checked={resolved.autoVerify}
                      className="size-3.5 accent-brand"
                      disabled={disabled}
                      onChange={(event) => {
                        onChange({ ...value, autoVerify: event.target.checked });
                      }}
                      type="checkbox"
                    />
                    <span>{t("collaboration.autoVerifyLabel")}</span>
                  </label>
                </>
              )}
              <p className="text-caption text-muted-foreground">
                {isOrchestrate
                  ? t("collaboration.orchestrateDescription")
                  : t("collaboration.inlineDescription")}
              </p>
            </div>
          </PopoverContent>
        </Popover>
      )}
    </div>
  );
}
