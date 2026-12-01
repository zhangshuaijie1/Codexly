import { appStorageDirectory } from "@codexly/core/app-storage-paths";
import {
  DeleteExternalChatResponseSchema,
  ExternalChatListQuerySchema,
  ExternalChatPageSchema,
  ExternalChatResponseSchema,
  UpsertExternalChatRequestSchema,
  type ExternalChatListQuery,
  type UpsertExternalChatRequest,
} from "@codexly/protocol";
import type { FastifyInstance } from "fastify";
import { ExternalChatStore } from "../external-chat-store.js";
import { ErrorResponseSchema } from "./schemas.js";

const ExternalChatParamsSchema = {
  additionalProperties: false,
  properties: { chatId: { minLength: 1, type: "string" } },
  required: ["chatId"],
  type: "object",
} as const;

export function registerExternalChatRoutes(
  app: FastifyInstance,
  directory = appStorageDirectory(),
): void {
  const store = new ExternalChatStore(directory);

  app.options("/v1/external-chats", (_request, reply) => reply.code(204).send());
  app.options("/v1/external-chats/:chatId", (_request, reply) => reply.code(204).send());

  app.get<{ Querystring: ExternalChatListQuery }>(
    "/v1/external-chats",
    {
      schema: {
        querystring: ExternalChatListQuerySchema,
        response: { 200: ExternalChatPageSchema },
      },
    },
    async (request) => ({
      data: await store.list({
        ...(request.query.limit === undefined ? {} : { limit: request.query.limit }),
        ...(request.query.searchTerm === undefined
          ? {}
          : { searchTerm: request.query.searchTerm }),
      }),
    }),
  );

  app.get<{ Params: { chatId: string } }>(
    "/v1/external-chats/:chatId",
    {
      schema: {
        params: ExternalChatParamsSchema,
        response: {
          200: ExternalChatResponseSchema,
          404: ErrorResponseSchema,
        },
      },
    },
    async (request, reply) => {
      const chat = await store.read(request.params.chatId);
      if (chat === undefined) {
        return reply.code(404).send({
          code: "EXTERNAL_CHAT_NOT_FOUND",
          message: "External chat was not found",
        });
      }
      return { chat };
    },
  );

  app.post<{ Body: UpsertExternalChatRequest }>(
    "/v1/external-chats",
    {
      schema: {
        body: UpsertExternalChatRequestSchema,
        response: {
          201: ExternalChatResponseSchema,
          400: ErrorResponseSchema,
        },
      },
    },
    async (request, reply) => {
      try {
        const chat = await store.upsert(request.body);
        return await reply.code(201).send({ chat });
      } catch (error) {
        return await reply.code(400).send({
          code: "INVALID_REQUEST",
          message: error instanceof Error ? error.message : "External chat is invalid",
        });
      }
    },
  );

  app.delete<{ Params: { chatId: string } }>(
    "/v1/external-chats/:chatId",
    {
      schema: {
        params: ExternalChatParamsSchema,
        response: {
          200: DeleteExternalChatResponseSchema,
          404: ErrorResponseSchema,
        },
      },
    },
    async (request, reply) => {
      const deleted = await store.remove(request.params.chatId);
      if (!deleted) {
        return reply.code(404).send({
          code: "EXTERNAL_CHAT_NOT_FOUND",
          message: "External chat was not found",
        });
      }
      return { deleted: true };
    },
  );
}
