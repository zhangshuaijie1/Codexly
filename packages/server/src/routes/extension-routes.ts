import {
  ClaudeExtensionKindSchema,
  ClaudeExtensionMutationSchema,
  ClaudeExtensionPageSchema,
  type ClaudeExtensionKind,
  type ClaudeExtensionMutation,
} from "@codexly/protocol";
import { Type } from "@sinclair/typebox";
import type { FastifyPluginCallback } from "fastify";
import { AntigravityExtensions } from "../antigravity-extensions.js";
import { ClaudeExtensions } from "../claude-extensions-cli.js";
import { MutationHttpError, type ServerRouteContext } from "./context.js";
import { IdempotencyHeadersSchema } from "./schemas.js";

const projectQuery = Type.Object(
  { projectId: Type.Optional(Type.String({ minLength: 1 })) },
  { additionalProperties: false },
);

const extensionParams = Type.Object({
  engine: Type.Union([
    Type.Literal("claude"),
    Type.Literal("antigravity"),
    Type.Literal("acp-antigravity-acp"),
  ]),
});

export const registerExtensionRoutes: FastifyPluginCallback<ServerRouteContext> = (
  app,
  context,
  done,
) => {
  const claude = new ClaudeExtensions();
  const antigravity = new AntigravityExtensions();

  const extensionScope = async (projectId?: string) => {
    if (!projectId) return undefined;
    const scope = (await context.getProjectContext(projectId))?.scope;
    if (!scope) throw new MutationHttpError("PROJECT_NOT_FOUND", "Project not found", 404);
    return scope;
  };

  const resolveManager = (engine: "claude" | "antigravity" | "acp-antigravity-acp") =>
    engine === "claude"
      ? {
          list: (kind: ClaudeExtensionKind, projectId?: string) =>
            extensionScope(projectId).then((scope) => claude.list(kind, scope?.rootPath)),
          mutate: async (input: ClaudeExtensionMutation, projectId?: string) => {
            const scope = await extensionScope(projectId);
            await claude.mutate(input, scope?.rootPath);
            return claude.list(input.kind, scope?.rootPath);
          },
        }
      : {
          list: (kind: ClaudeExtensionKind, projectId?: string) =>
            extensionScope(projectId).then((scope) => antigravity.list(kind, scope)),
          mutate: (input: ClaudeExtensionMutation, projectId?: string) =>
            extensionScope(projectId).then((scope) => antigravity.mutate(input, scope)),
        };

  app.get<{
    Params: { engine: "claude" | "antigravity" | "acp-antigravity-acp" };
    Querystring: { kind: ClaudeExtensionKind; projectId?: string };
  }>(
    "/v1/engines/:engine/extensions",
    {
      schema: {
        params: extensionParams,
        querystring: Type.Object(
          { ...projectQuery.properties, kind: ClaudeExtensionKindSchema },
          { additionalProperties: false },
        ),
        response: { 200: ClaudeExtensionPageSchema },
      },
    },
    async (request) =>
      resolveManager(request.params.engine).list(request.query.kind, request.query.projectId),
  );

  app.post<{
    Params: { engine: "claude" | "antigravity" | "acp-antigravity-acp" };
    Querystring: { projectId?: string };
    Body: ClaudeExtensionMutation;
    Headers: { "idempotency-key": string };
  }>(
    "/v1/engines/:engine/extensions",
    {
      schema: {
        params: extensionParams,
        querystring: projectQuery,
        body: ClaudeExtensionMutationSchema,
        headers: IdempotencyHeadersSchema,
        response: { 200: ClaudeExtensionPageSchema },
      },
    },
    async (request) =>
      context.runIdempotent(
        [`${request.params.engine}-extension`, request.query.projectId ?? "user"],
        request.headers["idempotency-key"],
        request.body,
        () => resolveManager(request.params.engine).mutate(request.body, request.query.projectId),
      ),
  );

  done();
};
