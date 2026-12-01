import { Type, type Static } from "@sinclair/typebox";

export const ExternalChatSourceSchema = Type.Union([
  Type.Literal("chatgpt"),
  Type.Literal("gemini"),
  Type.Literal("deepseek"),
  Type.Literal("web"),
]);

export type ExternalChatSource = Static<typeof ExternalChatSourceSchema>;

export const ExternalChatTurnSchema = Type.Object(
  {
    assistant: Type.String(),
    user: Type.String(),
  },
  { additionalProperties: false },
);

export type ExternalChatTurn = Readonly<Static<typeof ExternalChatTurnSchema>>;

export const ExternalChatSummarySchema = Type.Object(
  {
    id: Type.String({ minLength: 1 }),
    source: ExternalChatSourceSchema,
    sourceUrl: Type.String(),
    title: Type.String({ minLength: 1 }),
    turnCount: Type.Integer({ minimum: 1 }),
    updatedAt: Type.String({ minLength: 1 }),
  },
  { additionalProperties: false },
);

export type ExternalChatSummary = Readonly<Static<typeof ExternalChatSummarySchema>>;

export const ExternalChatRecordSchema = Type.Object(
  {
    id: Type.String({ minLength: 1 }),
    source: ExternalChatSourceSchema,
    sourceUrl: Type.String(),
    title: Type.String({ minLength: 1 }),
    turnCount: Type.Integer({ minimum: 1 }),
    turns: Type.Array(ExternalChatTurnSchema, { minItems: 1 }),
    updatedAt: Type.String({ minLength: 1 }),
  },
  { additionalProperties: false },
);

export type ExternalChatRecord = Readonly<Static<typeof ExternalChatRecordSchema>>;

export const ExternalChatPageSchema = Type.Object(
  {
    data: Type.Array(ExternalChatSummarySchema),
  },
  { additionalProperties: false },
);

export type ExternalChatPage = Readonly<Static<typeof ExternalChatPageSchema>>;

export const ExternalChatResponseSchema = Type.Object(
  {
    chat: ExternalChatRecordSchema,
  },
  { additionalProperties: false },
);

export type ExternalChatResponse = Readonly<Static<typeof ExternalChatResponseSchema>>;

export const UpsertExternalChatRequestSchema = Type.Object(
  {
    source: ExternalChatSourceSchema,
    sourceUrl: Type.Optional(Type.String({ maxLength: 2_048 })),
    title: Type.Optional(Type.String({ maxLength: 300 })),
    turns: Type.Array(ExternalChatTurnSchema, { maxItems: 500, minItems: 1 }),
  },
  { additionalProperties: false },
);

export type UpsertExternalChatRequest = Readonly<Static<typeof UpsertExternalChatRequestSchema>>;

export const DeleteExternalChatResponseSchema = Type.Object(
  {
    deleted: Type.Boolean(),
  },
  { additionalProperties: false },
);

export type DeleteExternalChatResponse = Readonly<Static<typeof DeleteExternalChatResponseSchema>>;

export const ExternalChatListQuerySchema = Type.Object(
  {
    limit: Type.Optional(Type.Integer({ maximum: 100, minimum: 1 })),
    searchTerm: Type.Optional(Type.String({ maxLength: 200 })),
  },
  { additionalProperties: false },
);

export type ExternalChatListQuery = Readonly<Static<typeof ExternalChatListQuerySchema>>;
