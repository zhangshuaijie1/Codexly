import type { FastifyInstance } from "fastify";
import { CodexSkillMarketClient } from "./codex-skill-market-client.js";
import type { ProjectOpenService } from "./project-open.js";
import type { ServerRouteContext } from "./routes/context.js";
import { registerExtensionRoutes } from "./routes/extension-routes.js";
import { registerExternalChatRoutes } from "./routes/external-chat-routes.js";
import { registerSkillMarketRoutes } from "./routes/skill-market-routes.js";
import { registerTaskCollaborationRoutes } from "./routes/task-collaboration-routes.js";
import type { CreateCodexlyServerOptions } from "./server-options.js";
import { createSkillMarketService, type SkillMarketService } from "./skill-market-service.js";
import { TaskCollaborationService } from "./task-collaboration-service.js";

export function resolveSkillMarketAssembly(
  options: CreateCodexlyServerOptions,
  projectOpenService: ProjectOpenService,
): {
  skillMarketService: SkillMarketService;
  disposeSkillMarket: () => Promise<void>;
} {
  if (options.skillMarketService) {
    return {
      skillMarketService: options.skillMarketService,
      disposeSkillMarket: () => Promise.resolve(),
    };
  }
  const client = new CodexSkillMarketClient();
  return {
    skillMarketService: createSkillMarketService({
      projectOpenService,
      projectRepository: options.projectRepository,
      client,
    }),
    disposeSkillMarket: () => client.dispose(),
  };
}

export async function registerCustomServerFeatures(params: {
  app: FastifyInstance;
  options: CreateCodexlyServerOptions;
  routeContext: ServerRouteContext;
  skillMarketService: SkillMarketService;
  runIdempotent: Parameters<typeof registerTaskCollaborationRoutes>[1]["runIdempotent"];
}): Promise<TaskCollaborationService | undefined> {
  const { app, options, routeContext, skillMarketService, runIdempotent } = params;
  await app.register(registerExtensionRoutes, routeContext);
  await app.register(registerSkillMarketRoutes, { context: routeContext, skillMarketService });
  let collaborationService: TaskCollaborationService | undefined;
  if (options.localCatalogStore) {
    collaborationService = new TaskCollaborationService(
      options.localCatalogStore,
      routeContext,
      (error) => {
        app.log.warn(
          { errorCode: "TASK_COLLABORATION_FAILED", error },
          "Task collaboration advance failed",
        );
      },
    );
    await collaborationService.restore();
    await app.register(registerTaskCollaborationRoutes, {
      service: collaborationService,
      runIdempotent,
    });
  }
  registerExternalChatRoutes(app, options.appDataDirectory);
  return collaborationService;
}
