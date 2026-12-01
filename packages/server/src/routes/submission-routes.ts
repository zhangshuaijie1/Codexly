import {
  AgentMutationErrorSchema,
  SubmitTaskRequestSchema,
  SubmitTaskResponseSchema,
  type SubmitTaskRequest,
} from "@codexly/protocol";
import type { FastifyPluginCallback, FastifySchema, FastifySchemaCompiler } from "fastify";
import { Type, type TSchema } from "@sinclair/typebox";
import { Value } from "@sinclair/typebox/value";
import { executeTaskSubmission } from "../task-submission-service.js";
import { prepareOrchestrateLeadSubmission } from "../task-collaboration-prompts.js";
import { MutationHttpError, type ServerRouteContext } from "./context.js";

// 联合类型不能让 AJV 在尝试其他分支时删除字段；保持原始输入再进行严格校验。
const validatorCompiler: FastifySchemaCompiler<FastifySchema> =
  ({ schema }) =>
  (value) =>
    Value.Check(schema as TSchema, value) ? { value } : { error: new Error("Invalid submission") };

export const registerSubmissionRoutes: FastifyPluginCallback<ServerRouteContext> = (
  app,
  context,
  done,
) => {
  app.post<{
    Body: SubmitTaskRequest;
    Params: { projectId: string };
    Headers: { "idempotency-key": string };
  }>(
    "/v1/projects/:projectId/submissions",
    {
      validatorCompiler,
      schema: {
        body: SubmitTaskRequestSchema,
        params: Type.Object(
          { projectId: Type.String({ minLength: 1 }) },
          { additionalProperties: false },
        ),
        headers: Type.Object({ "idempotency-key": Type.String({ minLength: 1 }) }),
        response: {
          201: SubmitTaskResponseSchema,
          400: AgentMutationErrorSchema,
          404: AgentMutationErrorSchema,
          409: AgentMutationErrorSchema,
          502: AgentMutationErrorSchema,
          503: AgentMutationErrorSchema,
        },
      },
    },
    async (request, reply) => {
      const collaborationInput =
        request.body.type !== "review" ? request.body.collaboration : undefined;
      if (collaborationInput !== undefined) {
        if (!context.collaboration) {
          throw new MutationHttpError("INVALID_REQUEST", "Task collaboration is unavailable", 400);
        }
        await context.collaboration.validateStart(request.params.projectId, request.body);
      }
      const result = await context.runIdempotent(
        ["submit-task", request.params.projectId],
        request.headers["idempotency-key"],
        request.body,
        async () => {
          const orchestrating =
            collaborationInput?.reviewer.mode === "orchestrate"
              ? prepareOrchestrateLeadSubmission(request.body)
              : undefined;
          const submitted = await executeTaskSubmission(
            context,
            context.submissionRepository,
            request.params.projectId,
            request.headers["idempotency-key"],
            orchestrating ? orchestrating.submission : request.body,
            orchestrating
              ? {
                  readOnlyReview: orchestrating.readOnlyReview,
                  ...(orchestrating.systemInstruction
                    ? { systemInstruction: orchestrating.systemInstruction }
                    : {}),
                }
              : false,
          );
          if (
            request.body.type === "review" ||
            collaborationInput === undefined ||
            !context.collaboration
          ) {
            return submitted;
          }
          const reviewerSelection = collaborationInput.reviewer;
          const reviewer = {
            engine: reviewerSelection.engine ?? "codex",
            model: reviewerSelection.model,
            reasoningEffort: reviewerSelection.reasoningEffort,
            ...(reviewerSelection.configValues === undefined
              ? {}
              : { configValues: reviewerSelection.configValues }),
            ...(reviewerSelection.mode === undefined ? {} : { mode: reviewerSelection.mode }),
            ...(reviewerSelection.autoExecute === undefined
              ? {}
              : { autoExecute: reviewerSelection.autoExecute }),
            ...(reviewerSelection.autoVerify === undefined
              ? {}
              : { autoVerify: reviewerSelection.autoVerify }),
            ...(reviewerSelection.maxRounds === undefined
              ? {}
              : { maxRounds: reviewerSelection.maxRounds }),
          };
          const configValues =
            request.body.type === "acp-prompt"
              ? ("initialConfig" in request.body && request.body.initialConfig
                  ? request.body.initialConfig
                  : "configOverrides" in request.body
                    ? request.body.configOverrides
                    : undefined)
              : undefined;
          const collaboration = await context.collaboration.attachLeadSubmission({
            projectId: request.params.projectId,
            taskId: submitted.taskId,
            leadEngine:
              request.body.engine ?? submitted.createdTask?.engine ?? collaborationInput.lead.engine ?? "codex",
            leadTurn: submitted.turn,
            ...(request.body.type === "prompt"
              ? {
                  options:
                    orchestrating?.submission.type === "prompt"
                      ? orchestrating.submission.options
                      : request.body.options,
                }
              : {}),
            ...(configValues === undefined ? {} : { configValues }),
            prompt: orchestrating?.rawPrompt ?? request.body.input.text,
            reviewer,
            leadSelection: {
              model: collaborationInput.lead.model,
              reasoningEffort: collaborationInput.lead.reasoningEffort,
            },
            ...(request.body.workspacePath === undefined
              ? {}
              : { workspacePath: request.body.workspacePath }),
          });
          return { ...submitted, collaboration };
        },
      );
      return reply.code(201).send(result);
    },
  );
  done();
};
