import {
  ApproveTaskCollaborationRequestSchema,
  RetryTaskCollaborationRequestSchema,
  StartedTaskCollaborationSchema,
  StartTaskCollaborationSchema,
  TaskCollaborationResponseSchema,
  TaskCollaborationSchema,
  type ApproveTaskCollaborationRequest,
  type RetryTaskCollaborationRequest,
  type StartTaskCollaboration,
} from "@codexly/protocol";
import { Type } from "@sinclair/typebox";
import type { FastifyPluginCallback } from "fastify";
import type { TaskCollaborationService } from "../task-collaboration-service.js";
import type { RunIdempotent } from "./context.js";
import {
  IdempotencyHeadersSchema,
  ProjectParamsSchema,
  ProjectTaskParamsSchema,
} from "./schemas.js";

export const registerTaskCollaborationRoutes: FastifyPluginCallback<{
  service: TaskCollaborationService;
  runIdempotent: RunIdempotent;
}> = (app, { service, runIdempotent }, done) => {
  app.post<{
    Params: { projectId: string };
    Body: StartTaskCollaboration;
    Headers: { "idempotency-key": string };
  }>(
    "/v1/projects/:projectId/collaborations",
    {
      schema: {
        params: ProjectParamsSchema,
        body: StartTaskCollaborationSchema,
        headers: IdempotencyHeadersSchema,
        response: { 201: StartedTaskCollaborationSchema },
      },
    },
    async ({ params: { projectId }, headers, body }, reply) => {
      const key = headers["idempotency-key"];
      const result = await runIdempotent(["collaboration", projectId], key, body, () =>
        service.start(projectId, key, body),
      );
      return reply.code(201).send(result);
    },
  );

  app.get<{ Params: { projectId: string; taskId: string } }>(
    "/v1/projects/:projectId/tasks/:taskId/collaboration",
    {
      schema: {
        params: ProjectTaskParamsSchema,
        response: { 200: TaskCollaborationResponseSchema },
      },
    },
    async ({ params: { projectId, taskId } }) => service.list(projectId, taskId),
  );

  app.post<{
    Params: { projectId: string; taskId: string };
    Body?: RetryTaskCollaborationRequest;
    Headers: { "idempotency-key": string };
  }>(
    "/v1/projects/:projectId/tasks/:taskId/collaboration/retry",
    {
      schema: {
        params: ProjectTaskParamsSchema,
        body: Type.Optional(RetryTaskCollaborationRequestSchema),
        headers: IdempotencyHeadersSchema,
        response: { 200: TaskCollaborationSchema },
      },
    },
    async ({ params: { projectId, taskId }, headers, body }) =>
      runIdempotent(
        ["collaboration-retry", projectId, taskId],
        headers["idempotency-key"],
        body ?? {},
        () => service.retry(projectId, taskId, body?.collaborationId),
      ),
  );

  app.post<{
    Params: { projectId: string; taskId: string };
    Body?: ApproveTaskCollaborationRequest;
    Headers: { "idempotency-key": string };
  }>(
    "/v1/projects/:projectId/tasks/:taskId/collaboration/approve",
    {
      schema: {
        params: ProjectTaskParamsSchema,
        body: Type.Optional(ApproveTaskCollaborationRequestSchema),
        headers: IdempotencyHeadersSchema,
        response: { 200: TaskCollaborationSchema },
      },
    },
    async ({ params: { projectId, taskId }, headers, body }) =>
      runIdempotent(
        ["collaboration-approve", projectId, taskId],
        headers["idempotency-key"],
        body ?? {},
        () => service.approve(projectId, taskId, body),
      ),
  );

  app.post<{
    Params: { projectId: string; taskId: string };
    Body?: RetryTaskCollaborationRequest;
    Headers: { "idempotency-key": string };
  }>(
    "/v1/projects/:projectId/tasks/:taskId/collaboration/verify",
    {
      schema: {
        params: ProjectTaskParamsSchema,
        body: Type.Optional(RetryTaskCollaborationRequestSchema),
        headers: IdempotencyHeadersSchema,
        response: { 200: TaskCollaborationSchema },
      },
    },
    async ({ params: { projectId, taskId }, headers, body }) =>
      runIdempotent(
        ["collaboration-verify", projectId, taskId],
        headers["idempotency-key"],
        body ?? {},
        () => service.verify(projectId, taskId, body?.collaborationId),
      ),
  );

  app.post<{
    Params: { projectId: string; taskId: string };
    Body?: RetryTaskCollaborationRequest;
    Headers: { "idempotency-key": string };
  }>(
    "/v1/projects/:projectId/tasks/:taskId/collaboration/cancel",
    {
      schema: {
        params: ProjectTaskParamsSchema,
        body: Type.Optional(RetryTaskCollaborationRequestSchema),
        headers: IdempotencyHeadersSchema,
        response: { 200: TaskCollaborationSchema },
      },
    },
    async ({ params: { projectId, taskId }, headers, body }) =>
      runIdempotent(
        ["collaboration-cancel", projectId, taskId],
        headers["idempotency-key"],
        body ?? {},
        () => service.cancel(projectId, taskId, body?.collaborationId),
      ),
  );
  done();
};
