import { AcpConfigValuesSchema } from "./acp-service.js";
import { Type, type Static } from "@sinclair/typebox";
import { AgentTaskSchema } from "./agent-attachments.js";
import { AgentEngineSchema, type AgentEngine } from "./agent-engine.js";
import { ProjectRootPathSchema } from "./project-root.js";

export const CollaborationReviewerEngineSchema = AgentEngineSchema;
export type CollaborationReviewerEngine = AgentEngine;

export const CollaborationModeSchema = Type.Union([
  Type.Literal("review"),
  Type.Literal("orchestrate"),
]);
export type CollaborationMode = Static<typeof CollaborationModeSchema>;

export const CollaborationVerdictSchema = Type.Union([
  Type.Literal("passed"),
  Type.Literal("revise"),
]);
export type CollaborationVerdict = Static<typeof CollaborationVerdictSchema>;

export const CollaborationLeadSelectionSchema = Type.Object(
  {
    engine: AgentEngineSchema,
    model: Type.String({ maxLength: 512 }),
    reasoningEffort: Type.String({ maxLength: 128 }),
    configValues: Type.Optional(AcpConfigValuesSchema),
  },
  { additionalProperties: false },
);
export type CollaborationLeadSelection = Static<typeof CollaborationLeadSelectionSchema>;

export const CollaborationReviewerSelectionSchema = Type.Object(
  {
    engine: CollaborationReviewerEngineSchema,
    model: Type.String({ maxLength: 512 }),
    reasoningEffort: Type.String({ maxLength: 128 }),
    configValues: Type.Optional(AcpConfigValuesSchema),
    mode: Type.Optional(CollaborationModeSchema),
    autoExecute: Type.Optional(Type.Boolean()),
    autoVerify: Type.Optional(Type.Boolean()),
    maxRounds: Type.Optional(Type.Integer({ minimum: 1, maximum: 5 })),
  },
  { additionalProperties: false },
);
export type CollaborationReviewerSelection = Static<typeof CollaborationReviewerSelectionSchema>;

const LegacyModelSelectionSchema = Type.Object(
  {
    engine: Type.Optional(AgentEngineSchema),
    model: Type.String({ maxLength: 512 }),
    reasoningEffort: Type.String({ maxLength: 128 }),
    configValues: Type.Optional(AcpConfigValuesSchema),
  },
  { additionalProperties: false },
);

const LegacyReviewerSelectionSchema = Type.Object(
  {
    engine: Type.Optional(CollaborationReviewerEngineSchema),
    model: Type.String({ maxLength: 512 }),
    reasoningEffort: Type.String({ maxLength: 128 }),
    configValues: Type.Optional(AcpConfigValuesSchema),
    mode: Type.Optional(CollaborationModeSchema),
    autoExecute: Type.Optional(Type.Boolean()),
    autoVerify: Type.Optional(Type.Boolean()),
    maxRounds: Type.Optional(Type.Integer({ minimum: 1, maximum: 5 })),
  },
  { additionalProperties: false },
);

export const StartTaskCollaborationSchema = Type.Object(
  {
    prompt: Type.String({ minLength: 1, maxLength: 16000 }),
    workspacePath: Type.Optional(ProjectRootPathSchema),
    lead: LegacyModelSelectionSchema,
    reviewer: LegacyReviewerSelectionSchema,
  },
  { additionalProperties: false },
);
export type StartTaskCollaboration = Static<typeof StartTaskCollaborationSchema>;

export const TaskCollaborationSchema = Type.Object({
  id: Type.String(),
  taskId: Type.String(),
  leadTurnId: Type.String(),
  createdAt: Type.String(),
  promptSummary: Type.Optional(Type.String()),
  mode: Type.Optional(CollaborationModeSchema),
  autoExecute: Type.Optional(Type.Boolean()),
  autoVerify: Type.Optional(Type.Boolean()),
  round: Type.Optional(Type.Integer({ minimum: 1 })),
  maxRounds: Type.Optional(Type.Integer({ minimum: 1, maximum: 5 })),
  verdict: Type.Optional(CollaborationVerdictSchema),
  lead: CollaborationLeadSelectionSchema,
  reviewer: CollaborationReviewerSelectionSchema,
  reviewerTaskId: Type.Optional(Type.String()),
  executorTaskIds: Type.Optional(Type.Array(Type.String())),
  phase: Type.Union([
    Type.Literal("leadRunning"),
    Type.Literal("leadFailed"),
    Type.Literal("awaitingApproval"),
    Type.Literal("reviewStarting"),
    Type.Literal("reviewRunning"),
    Type.Literal("reviewFailed"),
    Type.Literal("executingStarting"),
    Type.Literal("executingRunning"),
    Type.Literal("executingFailed"),
    Type.Literal("verifyingStarting"),
    Type.Literal("verifyingRunning"),
    Type.Literal("verifyingFailed"),
    Type.Literal("completed"),
  ]),
  error: Type.Optional(Type.String()),
  plan: Type.Optional(Type.String()),
  executionSummary: Type.Optional(Type.String()),
  review: Type.Optional(Type.String()),
  canRetry: Type.Boolean(),
});
export type TaskCollaboration = Static<typeof TaskCollaborationSchema>;

export const ApproveTaskCollaborationRequestSchema = Type.Object(
  {
    collaborationId: Type.Optional(Type.String({ minLength: 1 })),
    note: Type.Optional(Type.String({ maxLength: 8000 })),
  },
  { additionalProperties: false },
);
export type ApproveTaskCollaborationRequest = Static<typeof ApproveTaskCollaborationRequestSchema>;

export const RetryTaskCollaborationRequestSchema = Type.Object(
  { collaborationId: Type.Optional(Type.String({ minLength: 1 })) },
  { additionalProperties: false },
);
export type RetryTaskCollaborationRequest = Static<typeof RetryTaskCollaborationRequestSchema>;

export const TaskCollaborationResponseSchema = Type.Object({
  collaboration: Type.Union([TaskCollaborationSchema, Type.Null()]),
  collaborations: Type.Array(TaskCollaborationSchema),
});
export type TaskCollaborationResponse = Static<typeof TaskCollaborationResponseSchema>;
export const StartedTaskCollaborationSchema = Type.Object({
  task: AgentTaskSchema,
  collaboration: TaskCollaborationSchema,
});
export type StartedTaskCollaboration = Static<typeof StartedTaskCollaborationSchema>;
