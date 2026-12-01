import { OptimizePromptResponseSchema } from "@codexly/protocol";
import {
  SavedPromptsSchema,
  type SavedPromptsRequest,
  type SharedSavedPrompt,
} from "@codexly/protocol";
import {
  DiagnosticsResponseSchema,
  SaveDiagnosticsResponseSchema,
  type DiagnosticsResponse,
  type SaveDiagnosticsRequest,
  type SaveDiagnosticsResponse,
} from "@codexly/protocol";
import {
  DeleteExternalChatResponseSchema,
  ExternalChatPageSchema,
  ExternalChatResponseSchema,
  type DeleteExternalChatResponse,
  type ExternalChatListQuery,
  type ExternalChatPage,
  type ExternalChatResponse,
  type UpsertExternalChatRequest,
} from "@codexly/protocol";
import type { ReadOptions } from "./http-client-options.js";
import { appendQuery } from "./http-client-transport.js";
export { buildProjectPdfFileUrl } from "./project-pdf-url.js";
export {
  CodexlyHttpError,
  CodexlyMutationError,
  CodexlyResponseError,
  buildProjectAttachmentUrl,
  buildProjectFileDownloadUrl,
  buildProjectImageFileUrl,
  buildTaskAttachmentUrl,
  buildWorkbenchPetAssetUrl,
  type AgentAttachmentUploadInput,
  type CodexlyClientOptions,
  type CodexlyRequestTimeouts,
  type ListTasksOptions,
  type MutationOptions,
  type PendingRequestResolution,
  type ReadOptions,
  type ReadTaskOptions,
  type UnauthorizedListener,
} from "./http-client-transport.js";
export { ProjectHttpClient, type ListFilesystemEntriesOptions } from "./http-client-projects.js";
export { TaskHttpClient } from "./http-client-tasks.js";
export { ScheduledTaskHttpClient } from "./http-client-scheduled-tasks.js";
export { SkillMarketHttpClient } from "./http-client-skill-market.js";

import { ApplicationPreferencesHttpClient } from "./http-client-application-preferences.js";

export class CodexlyClient extends ApplicationPreferencesHttpClient {
  public optimizePrompt(
    projectId: string,
    text: string,
    options: ReadOptions = {},
  ): Promise<{ text: string }> {
    options.signal?.throwIfAborted();
    return this.request(
      `/v1/projects/${encodeURIComponent(projectId)}/prompt-optimization`,
      OptimizePromptResponseSchema,
      {
        method: "POST",
        headers: { "content-type": "application/json", "idempotency-key": crypto.randomUUID() },
        body: JSON.stringify({ text }),
      },
      undefined,
      { timeoutMs: 150_000, ...options },
    );
  }

  public syncSavedPrompts(input: SavedPromptsRequest): Promise<SharedSavedPrompt[]> {
    return this.request("/v1/saved-prompts", SavedPromptsSchema, {
      method: "POST",
      headers: { "content-type": "application/json", "idempotency-key": crypto.randomUUID() },
      body: JSON.stringify(input),
    });
  }

  public saveDiagnostics(input: SaveDiagnosticsRequest): Promise<SaveDiagnosticsResponse> {
    return this.request(
      "/v1/diagnostics/archive",
      SaveDiagnosticsResponseSchema,
      {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(input),
      },
      undefined,
      { timeoutMs: 150_000 },
    );
  }

  public diagnosticsDownloadUrl(downloadId: string): string {
    return `${this.baseUrl}/v1/diagnostics/downloads/${encodeURIComponent(downloadId)}`;
  }

  public async getDiagnostics(options: ReadOptions = {}): Promise<DiagnosticsResponse> {
    return this.read("/v1/diagnostics", DiagnosticsResponseSchema, options);
  }

  public listExternalChats(
    query: ExternalChatListQuery = {},
    options: ReadOptions = {},
  ): Promise<ExternalChatPage> {
    return this.read(appendQuery("/v1/external-chats", query), ExternalChatPageSchema, options);
  }

  public readExternalChat(
    chatId: string,
    options: ReadOptions = {},
  ): Promise<ExternalChatResponse> {
    return this.read(
      `/v1/external-chats/${encodeURIComponent(chatId)}`,
      ExternalChatResponseSchema,
      options,
    );
  }

  public saveExternalChat(input: UpsertExternalChatRequest): Promise<ExternalChatResponse> {
    return this.request("/v1/external-chats", ExternalChatResponseSchema, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(input),
    });
  }

  public deleteExternalChat(chatId: string): Promise<DeleteExternalChatResponse> {
    return this.request(
      `/v1/external-chats/${encodeURIComponent(chatId)}`,
      DeleteExternalChatResponseSchema,
      { method: "DELETE" },
    );
  }
}
