import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { createCodexlyServer } from "./app.js";
import { closeCallbacks, createProvider, createServerOptions } from "./app-all.test-support.js";

describe("external web chat routes", () => {
  it("stores, deduplicates, searches, deletes, and scopes extension CORS origins cleanly", async () => {
    const tempDir = await mkdtemp(join(tmpdir(), "codexly-ext-chats-"));
    const { provider } = createProvider();
    const app = await createCodexlyServer({
      ...createServerOptions(provider),
      appDataDirectory: tempDir,
    });
    closeCallbacks.push(async () => {
      await app.close();
      await rm(tempDir, { recursive: true, force: true });
    });

    const extOrigin = "chrome-extension://codexlyexttest000000000000000000";
    const preflight = await app.inject({
      headers: {
        origin: extOrigin,
        "access-control-request-method": "POST",
      },
      method: "OPTIONS",
      url: "/v1/external-chats",
    });
    expect(preflight.statusCode).toBe(204);
    expect(preflight.headers["access-control-allow-origin"]).toBe(extOrigin);

    const created = await app.inject({
      headers: { origin: extOrigin },
      method: "POST",
      payload: {
        source: "chatgpt",
        sourceUrl: "https://chatgpt.com/c/abc-123/",
        title: "叶片回调方案讨论 - ChatGPT",
        turns: [{ user: "怎么设计幂等", assistant: "先落库再回调。" }],
      },
      url: "/v1/external-chats",
    });
    expect(created.statusCode).toBe(201);
    expect(created.headers["access-control-allow-origin"]).toBe(extOrigin);
    const createdChat = created.json<{ chat: { id: string; title: string; turnCount: number } }>()
      .chat;
    expect(createdChat.title).toBe("叶片回调方案讨论");
    expect(createdChat.turnCount).toBe(1);

    const updated = await app.inject({
      headers: { origin: extOrigin },
      method: "POST",
      payload: {
        source: "chatgpt",
        sourceUrl: "https://chatgpt.com/c/abc-123#bottom",
        title: "叶片回调方案定稿",
        turns: [
          { user: "怎么设计幂等", assistant: "先落库再回调。" },
          { user: "超时如何处理", assistant: "增加异步补偿重试。" },
        ],
      },
      url: "/v1/external-chats",
    });
    expect(updated.statusCode).toBe(201);
    const updatedChat = updated.json<{ chat: { id: string; title: string; turnCount: number } }>()
      .chat;
    expect(updatedChat.id).toBe(createdChat.id);
    expect(updatedChat.title).toBe("叶片回调方案定稿");
    expect(updatedChat.turnCount).toBe(2);

    const listedBySource = await app.inject({
      method: "GET",
      url: "/v1/external-chats?searchTerm=chatgpt",
    });
    expect(listedBySource.statusCode).toBe(200);
    expect(listedBySource.json<{ data: { id: string }[] }>().data).toHaveLength(1);

    const fetched = await app.inject({
      method: "GET",
      url: `/v1/external-chats/${createdChat.id}`,
    });
    expect(fetched.statusCode).toBe(200);
    expect(fetched.json<{ chat: { turns: unknown[] } }>().chat.turns).toHaveLength(2);

    const rejected = await app.inject({
      headers: { origin: "https://evil.example" },
      method: "POST",
      payload: {
        source: "web",
        turns: [{ user: "x", assistant: "y" }],
      },
      url: "/v1/external-chats",
    });
    expect(rejected.statusCode).toBe(403);

    const deleted = await app.inject({
      headers: { origin: extOrigin },
      method: "DELETE",
      url: `/v1/external-chats/${createdChat.id}`,
    });
    expect(deleted.statusCode).toBe(200);
    expect(deleted.json()).toEqual({ deleted: true });

    const missingAfterDelete = await app.inject({
      method: "GET",
      url: `/v1/external-chats/${createdChat.id}`,
    });
    expect(missingAfterDelete.statusCode).toBe(404);
  });
});
