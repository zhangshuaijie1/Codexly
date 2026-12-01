import {
  isAgentEngine,
  type AcpConfigOption,
  type AcpConfigPreview,
  type AcpConfigValues,
  type AgentEngine,
  type CollaborationMode,
  type CollaborationReviewerSelection,
} from "@codexly/protocol";

const STORAGE_KEY = "codexly.collaboration.v2";

export type CollaborationComposerState = Readonly<{
  enabled: boolean;
  mode?: CollaborationMode;
  autoExecute?: boolean;
  autoVerify?: boolean;
  reviewerEngine?: AgentEngine;
  acpValues?: Partial<Record<AgentEngine, AcpConfigValues>>;
}>;

export function readStoredCollaborationState(): CollaborationComposerState {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return { enabled: false, mode: "orchestrate", autoExecute: true, autoVerify: false };
    const parsed = JSON.parse(raw) as Partial<CollaborationComposerState>;
    const engine = parsed.reviewerEngine;
    return {
      enabled: parsed.enabled === true,
      mode: parsed.mode === "review" ? "review" : "orchestrate",
      autoExecute: typeof parsed.autoExecute === "boolean" ? parsed.autoExecute : true,
      autoVerify: typeof parsed.autoVerify === "boolean" ? parsed.autoVerify : false,
      ...(isAgentEngine(engine) ? { reviewerEngine: engine } : {}),
      ...(parsed.acpValues && typeof parsed.acpValues === "object"
        ? { acpValues: parsed.acpValues }
        : {}),
    };
  } catch {
    return { enabled: false, mode: "orchestrate", autoExecute: true, autoVerify: false };
  }
}

export function writeStoredCollaborationState(state: CollaborationComposerState) {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
  } catch {
    // Ignore storage quota or private-mode restrictions.
  }
}

export function extractAcpSelectionSummary(
  options: readonly AcpConfigOption[],
  values: AcpConfigValues | undefined,
): { model: string; modelLabel: string; reasoningEffort: string } {
  const modelOpt = options.find(
    (option) => option.type === "select" && (option.category === "model" || option.id === "model"),
  );
  const thinkingOpt = options.find(
    (option) =>
      option.type === "select" &&
      (option.category === "thought_level" ||
        /^(thinking|reasoning_effort|thought_level)$/u.test(option.id)),
  );
  const modelVal = modelOpt ? values?.[modelOpt.id] : values?.["model"];
  const rawModel =
    modelOpt?.type === "select"
      ? typeof modelVal === "string"
        ? modelVal
        : modelOpt.currentValue
      : typeof modelVal === "string"
        ? modelVal
        : "";
  let modelLabel = rawModel;
  if (modelOpt?.type === "select" && rawModel) {
    for (const choice of modelOpt.options) {
      if ("group" in choice) {
        const hit = choice.options.find((item) => item.value === rawModel);
        if (hit) {
          modelLabel = hit.name;
          break;
        }
      } else if (choice.value === rawModel) {
        modelLabel = choice.name;
        break;
      }
    }
  }
  const thinkingVal = thinkingOpt ? values?.[thinkingOpt.id] : undefined;
  const reasoningEffort =
    thinkingOpt?.type === "select"
      ? typeof thinkingVal === "string"
        ? thinkingVal
        : thinkingOpt.currentValue
      : "";
  return { model: rawModel, modelLabel, reasoningEffort };
}

export function pickDefaultCollaborationEngine(
  leadEngine: AgentEngine,
  availableEngines: readonly AgentEngine[],
  requested?: AgentEngine,
): AgentEngine {
  if (requested && availableEngines.includes(requested)) return requested;
  const cross = availableEngines.find((candidate) => candidate !== leadEngine);
  return cross ?? availableEngines[0] ?? leadEngine;
}

export function resolveAcpCollaborationReviewer(input: {
  state: CollaborationComposerState;
  leadEngine: AgentEngine;
  availableEngines: readonly AgentEngine[];
  catalog: Readonly<Partial<Record<AgentEngine, AcpConfigPreview>>>;
}): {
  available: boolean;
  mode: CollaborationMode;
  autoExecute: boolean;
  autoVerify: boolean;
  engine: AgentEngine;
  options: readonly AcpConfigOption[];
  values: AcpConfigValues;
  modelLabel: string;
  selection: CollaborationReviewerSelection | undefined;
} {
  const { state, leadEngine, availableEngines, catalog } = input;
  const engine = pickDefaultCollaborationEngine(
    leadEngine,
    availableEngines,
    state.reviewerEngine,
  );
  const preview = catalog[engine];
  const values: AcpConfigValues = state.acpValues?.[engine] ?? preview?.values ?? {};
  const options = preview?.configOptions ?? [];
  const { model, modelLabel, reasoningEffort } = extractAcpSelectionSummary(options, values);
  const mode: CollaborationMode = state.mode === "review" ? "review" : "orchestrate";
  const autoExecute = state.autoExecute ?? true;
  const autoVerify = state.autoVerify ?? false;
  const available = availableEngines.length > 0;
  return {
    available,
    mode,
    autoExecute,
    autoVerify,
    engine,
    options,
    values,
    modelLabel,
    selection:
      state.enabled && available
        ? {
            engine,
            model,
            reasoningEffort,
            configValues: values,
            mode,
            ...(mode === "orchestrate" ? { autoExecute, autoVerify, maxRounds: 2 } : {}),
          }
        : undefined,
  };
}
