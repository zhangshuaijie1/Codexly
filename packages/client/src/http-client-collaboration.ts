import {
  StartedTaskCollaborationSchema,
  TaskCollaborationResponseSchema,
  TaskCollaborationSchema,
  type ApproveTaskCollaborationRequest,
  type StartTaskCollaboration,
  type StartedTaskCollaboration,
  type TaskCollaboration,
  type TaskCollaborationResponse,
} from "@codexly/protocol";

import {
  projectPath,
  taskPath,
  type MutationOptions,
  type ReadOptions,
} from "./http-client-transport.js";
import { SkillMarketHttpClient } from "./http-client-skill-market.js";

export class CollaborationHttpClient extends SkillMarketHttpClient {
  public async readTaskCollaboration(
    projectId: string,
    taskId: string,
    options: ReadOptions = {},
  ): Promise<TaskCollaborationResponse> {
    return this.read(
      `${taskPath(projectId, taskId)}/collaboration`,
      TaskCollaborationResponseSchema,
      options,
    );
  }

  public async startTaskCollaboration(
    projectId: string,
    input: StartTaskCollaboration,
    options: MutationOptions = {},
  ): Promise<StartedTaskCollaboration> {
    return this.mutation(
      `${projectPath(projectId)}/collaborations`,
      input,
      StartedTaskCollaborationSchema,
      options,
    );
  }

  public async approveTaskCollaboration(
    projectId: string,
    taskId: string,
    input: ApproveTaskCollaborationRequest = {},
    options: MutationOptions = {},
  ): Promise<TaskCollaboration> {
    return this.mutation(
      `${taskPath(projectId, taskId)}/collaboration/approve`,
      input,
      TaskCollaborationSchema,
      options,
    );
  }

  public async retryTaskCollaboration(
    projectId: string,
    taskId: string,
    collaborationId?: string,
    options: MutationOptions = {},
  ): Promise<TaskCollaboration> {
    return this.mutation(
      `${taskPath(projectId, taskId)}/collaboration/retry`,
      collaborationId === undefined ? {} : { collaborationId },
      TaskCollaborationSchema,
      options,
    );
  }

  public async verifyTaskCollaboration(
    projectId: string,
    taskId: string,
    collaborationId?: string,
    options: MutationOptions = {},
  ): Promise<TaskCollaboration> {
    return this.mutation(
      `${taskPath(projectId, taskId)}/collaboration/verify`,
      collaborationId === undefined ? {} : { collaborationId },
      TaskCollaborationSchema,
      options,
    );
  }

  public async stopTaskCollaboration(
    projectId: string,
    taskId: string,
    collaborationId?: string,
    options: MutationOptions = {},
  ): Promise<TaskCollaboration> {
    return this.mutation(
      `${taskPath(projectId, taskId)}/collaboration/cancel`,
      collaborationId === undefined ? {} : { collaborationId },
      TaskCollaborationSchema,
      options,
    );
  }
}
