import { join } from "node:path";
import Database from "better-sqlite3";
import { describe, expect, it } from "vitest";
import type { LocalTask } from "@codexly/core";
import { createWorkspace, openRepository } from "./sqlite-state-repository.test-support.js";

describe("immutable conversation execution binding", () => {
  it("persists Claude permission settings independently of Codex defaults", async () => {
    const root = await createWorkspace();
    const store = await openRepository(root);
    const settings = {
      model: "sonnet",
      reasoningEffort: "",
      approvalPolicy: "on-request" as const,
      approvalsReviewer: "user" as const,
      sandboxMode: "workspace-write" as const,
      engineOptions: { engine: "claude" as const, permissionMode: "acceptEdits" as const },
    };
    await store.writeTaskSettings("temporary", "claude", settings);
    await store.close();
    const reopened = await openRepository(root);
    expect(await reopened.readTaskSettings("temporary", "claude")).toEqual(settings);
  });
  it("rejects engine/project/session replacement and preserves bindings after restart", async () => {
    const root = await createWorkspace();
    const store = await openRepository(root);
    const task: LocalTask = {
      id: "claude-task",
      projectId: null,
      title: "Claude 会话",
      cwd: root,
      provider: "claude",
      sessionId: "shared-native-id",
      updatedAt: 100,
      pinned: false,
      archived: false,
      status: "idle",
    };
    await store.catalog("task.put", task);
    // 不同引擎可合法返回相同原生 ID，绝不能只按 sessionId 建立索引。
    await store.catalog("task.put", { ...task, id: "codex-task", provider: "codex" });
    for (const patch of [
      { provider: "codex" },
      { projectId: "other" },
      { sessionId: "other-native-id" },
    ]) {
      await expect(
        store.catalog("task.patch", {
          id: task.id,
          ...patch,
        }),
      ).rejects.toThrow(/immutable/i);
    }
    await expect(store.catalog("task.put", { ...task, provider: "codex" })).rejects.toThrow(
      /immutable/i,
    );
    await store.close();
    const reopened = await openRepository(root);
    expect(await reopened.catalog("task.read", { id: task.id })).toEqual(task);
  });

  it("binds a session exactly once and permits idempotent replay", async () => {
    const root = await createWorkspace();
    const store = await openRepository(root);
    await store.catalog("task.put", {
      id: "unbound",
      projectId: null,
      title: "新聊天",
      cwd: root,
      provider: "claude",
      sessionId: null,
      updatedAt: 100,
      pinned: false,
      archived: false,
      status: "idle",
    });
    await store.catalog("task.patch", { id: "unbound", sessionId: "native" });
    await expect(
      store.catalog("task.patch", { id: "unbound", sessionId: "native" }),
    ).resolves.toMatchObject({ sessionId: "native" });
    await expect(store.catalog("task.patch", { id: "unbound", sessionId: null })).rejects.toThrow(
      /immutable/i,
    );
  });
});

it("filters completed mixed-engine tasks before pagination", async () => {
  const root = await createWorkspace();
  const store = await openRepository(root);
  await store.catalog("project.put", {
    id: "p",
    name: "Project",
    path: root,
    createdAt: "2026-10-16T00:00:00Z",
  });
  for (const [index, status] of ["idle", "failed", "active", "notLoaded"].entries()) {
    await store.catalog("task.put", {
      id: `task-${String(index)}`,
      projectId: "p",
      title: status,
      cwd: root,
      provider: index % 2 ? "claude" : "codex",
      sessionId: null,
      updatedAt: index,
      pinned: false,
      archived: false,
      status,
    });
  }
  const page = await store.catalog("task.list", { projectId: "p", completed: true, limit: 1 });
  expect(page.data.map((task) => task.status)).toEqual(["notLoaded"]);
  const older = await store.catalog("task.list", {
    projectId: "p",
    completed: true,
    limit: 1,
    cursor: page.nextCursor,
  });
  expect(older.data.map((task) => task.status)).toEqual(["idle"]);
  expect(older.nextCursor).toBeNull();
});

it("migrates legacy antigravity tasks to acp-antigravity-acp and deduplicates imported rows", async () => {
  const root = await createWorkspace();
  const initial = await openRepository(root);
  await initial.close();

  const raw = new Database(join(root, "state.sqlite3"));
  const insert = raw.prepare("INSERT INTO managed_tasks VALUES (?,?,?,?,?,?,?,?,?,?)");
  insert.run("task-legacy-plain", null, "Plain Legacy", root, "antigravity", "sess-plain", 10, 0, 0, "idle");
  insert.run("task-legacy-pinned", null, "", root, "antigravity", "sess-dup", 20, 1, 0, "idle");
  insert.run(
    "acp-import-acp-antigravity-acp-dup",
    null,
    "Imported Title",
    root,
    "acp-antigravity-acp",
    "sess-dup",
    30,
    0,
    0,
    "idle",
  );
  insert.run("task-legacy-archived", null, "Old Archived", root, "antigravity", "sess-arch", 15, 0, 1, "idle");
  insert.run(
    "acp-import-acp-antigravity-acp-arch",
    null,
    "Imported Arch",
    root,
    "acp-antigravity-acp",
    "sess-arch",
    25,
    0,
    0,
    "idle",
  );
  raw.close();

  const reopened = await openRepository(root);
  const active = await reopened.catalog("task.list", { projectId: null });
  expect(active.data.map((row) => row.id)).toEqual(["task-legacy-pinned", "task-legacy-plain"]);
  expect(active.data[0]).toMatchObject({
    provider: "acp-antigravity-acp",
    title: "Imported Title",
    pinned: true,
    updatedAt: 30,
  });
  expect(active.data[1]).toMatchObject({ provider: "acp-antigravity-acp", title: "Plain Legacy" });

  const archived = await reopened.catalog("task.list", { projectId: null, archived: true });
  expect(archived.data).toHaveLength(1);
  expect(archived.data[0]).toMatchObject({
    id: "task-legacy-archived",
    provider: "acp-antigravity-acp",
    archived: true,
  });
});

it("cleans up imported antigravity desktop URI sessions while keeping CLI sessions", async () => {
  const root = await createWorkspace();
  const initial = await openRepository(root);
  await initial.close();

  const raw = new Database(join(root, "state.sqlite3"));
  const insert = raw.prepare("INSERT INTO managed_tasks VALUES (?,?,?,?,?,?,?,?,?,?)");
  insert.run(
    "acp-import-acp-antigravity-acp-desk",
    null,
    "Desktop Session",
    "/d%3A/windey/%E6%96%87%E4%BB%B6",
    "acp-antigravity-acp",
    "sess-desk",
    10,
    0,
    0,
    "idle",
  );
  insert.run(
    "acp-import-acp-antigravity-acp-cli",
    null,
    "CLI Session",
    "/C:/Users/17739",
    "acp-antigravity-acp",
    "sess-cli",
    20,
    0,
    0,
    "idle",
  );
  insert.run(
    "native-task-1",
    null,
    "Native Task",
    "/d%3A/windey/%E6%96%87%E4%BB%B6",
    "acp-antigravity-acp",
    "sess-native",
    30,
    0,
    0,
    "idle",
  );
  raw.close();

  const reopened = await openRepository(root);
  const active = await reopened.catalog("task.list", { projectId: null });
  expect(active.data.map((row) => row.id)).toEqual(["native-task-1", "acp-import-acp-antigravity-acp-cli"]);
  const bg = await reopened.catalog("acp.session.background.list", {
    engine: "acp-antigravity-acp",
  });
  expect(bg).toContain("sess-desk");
});
