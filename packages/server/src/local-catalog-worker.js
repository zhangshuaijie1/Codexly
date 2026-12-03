const validAgentEngine = (value) =>
  value === "codex" ||
  value === "claude" ||
  (typeof value === "string" && /^acp-[a-z0-9][a-z0-9-]{0,95}$/.test(value));
import { createAcpTaskTitleOperations } from "./acp-task-title-worker.js";
import { createAcpStorageLockOperations } from "./acp-storage-lock-worker.js";
import { createApplicationPreferencesOperations } from "./application-preferences-worker.js";
import { createAcpPlanResourceOperations } from "./acp-plan-resource-worker.js";
import { createAcpPlanCompletionOperations } from "./acp-plan-completion-worker.js";
import { createAcpPlanIndexOperations } from "./acp-plan-index-worker.js";
import { createAcpPlanStateOperations } from "./acp-plan-state-worker.js";
import { createAcpScheduledPlanOperations } from "./acp-scheduled-plan-worker.js";
import { createAcpScheduledConfigOperations } from "./acp-scheduled-config-worker.js";
import { createSavedPromptOperations } from "./saved-prompts-worker.js";
import { createHash } from "node:crypto";
import schema from "../../protocol/src/local-catalog-schema.json" with { type: "json" };
import {
  TASK_PREVIEW_SELECT,
  writeTaskPreview,
  recoverTaskPreviews,
  recoverBackgroundSessions,
  recoverEmptyCodefreeSessions,
  defaultCodexStateDatabase,
} from "./local-catalog-previews.js";

function project(row) {
  return row ? { id: row.id, name: row.name, path: row.path, createdAt: row.created_at } : null;
}
function task(row) {
  return row
    ? {
        id: row.id,
        projectId: row.project_id,
        title: row.title,
        ...(row.preview ? { preview: row.preview } : {}),
        cwd: row.cwd,
        provider: row.provider,
        sessionId: row.session_id,
        updatedAt: row.updated_at,
        pinned: Boolean(row.pinned),
        archived: Boolean(row.archived),
        status: row.status,
      }
    : null;
}

function assertImmutableBinding(current, candidate) {
  if (!current) return;
  // Worker 是实际持久化边界，不能只依赖 TypeScript 排除字段来保护身份。
  for (const key of ["provider", "projectId", "sessionId"]) {
    if (key === "sessionId" && current.sessionId === null) continue;
    if (Object.hasOwn(candidate, key) && candidate[key] !== current[key])
      throw new Error(`Task ${key} is immutable`);
  }
}

function migrateLegacyAntigravityTasks(db) {
  const legacyRows = db
    .prepare(
      "SELECT id, title, session_id, updated_at, pinned, archived FROM managed_tasks WHERE provider = 'antigravity'",
    )
    .all();
  const hasBg = db.prepare("SELECT 1 FROM acp_background_sessions WHERE engine = 'antigravity'").get();
  const desktopImports = db
    .prepare(
      "SELECT id, session_id, cwd FROM managed_tasks WHERE provider = 'acp-antigravity-acp' AND id GLOB 'acp-import-acp-antigravity-acp-*' AND pinned = 0",
    )
    .all()
    .filter((row) => /^\/[a-z]%3a\//iu.test(row.cwd));
  if (!legacyRows.length && !hasBg && !desktopImports.length) return;
  db.transaction(() => {
    const findExisting = db.prepare(
      "SELECT id, title, updated_at, pinned, archived FROM managed_tasks WHERE provider = 'acp-antigravity-acp' AND session_id = ?",
    );
    const deleteById = db.prepare("DELETE FROM managed_tasks WHERE id = ?");
    const promoteLegacy = db.prepare(
      "UPDATE managed_tasks SET provider = 'acp-antigravity-acp', title = ?, updated_at = ? WHERE id = ?",
    );
    const mergeExisting = db.prepare(
      "UPDATE managed_tasks SET title = ?, updated_at = ?, pinned = ?, archived = ? WHERE id = ?",
    );
    for (const legacy of legacyRows) {
      const existing = legacy.session_id ? findExisting.get(legacy.session_id) : undefined;
      if (!existing) {
        promoteLegacy.run(legacy.title, legacy.updated_at, legacy.id);
      } else if (existing.id.startsWith("acp-import-acp-antigravity-acp-")) {
        deleteById.run(existing.id);
        promoteLegacy.run(
          legacy.title || existing.title,
          Math.max(legacy.updated_at, existing.updated_at),
          legacy.id,
        );
      } else {
        mergeExisting.run(
          existing.title || legacy.title,
          Math.max(existing.updated_at, legacy.updated_at),
          Math.max(existing.pinned, legacy.pinned),
          Math.max(existing.archived, legacy.archived),
          existing.id,
        );
        deleteById.run(legacy.id);
      }
    }
    if (hasBg) {
      db.prepare(
        "INSERT OR IGNORE INTO acp_background_sessions (engine, session_id) SELECT 'acp-antigravity-acp', session_id FROM acp_background_sessions WHERE engine = 'antigravity'",
      ).run();
      db.prepare("DELETE FROM acp_background_sessions WHERE engine = 'antigravity'").run();
    }
    const markBg = db.prepare(schema.acpMarkBackgroundSql);
    for (const row of desktopImports) {
      if (row.session_id) markBg.run("acp-antigravity-acp", row.session_id);
      deleteById.run(row.id);
    }
  })();
}

export function createLocalCatalogOperations(db) {
  if (db.prepare("SELECT 1 FROM sqlite_master WHERE name='managed_tasks'").get()) {
    // 幂等增量建表兼容 Web 与桌面先后升级，不修改原领域表的列顺序或迁移版本。
    db.exec(schema.previewSql);
    db.exec(schema.acpBackgroundSchemaSql);
    db.exec(schema.acpEmptyCodefreeSchemaSql);
    db.exec(`CREATE TABLE IF NOT EXISTS task_collaboration_runs (
      id TEXT PRIMARY KEY,
      task_id TEXT NOT NULL REFERENCES managed_tasks(id) ON DELETE CASCADE,
      lead_turn_id TEXT NOT NULL,
      project_id TEXT NOT NULL,
      created_at INTEGER NOT NULL,
      phase TEXT NOT NULL,
      record TEXT NOT NULL,
      UNIQUE(project_id, task_id, lead_turn_id)
    );
    CREATE INDEX IF NOT EXISTS task_collaboration_runs_task ON task_collaboration_runs(project_id, task_id, created_at);
    CREATE INDEX IF NOT EXISTS task_collaboration_runs_phase ON task_collaboration_runs(phase);
    CREATE TABLE IF NOT EXISTS task_collaboration_subtasks (
      task_id TEXT PRIMARY KEY REFERENCES managed_tasks(id) ON DELETE CASCADE,
      parent_task_id TEXT NOT NULL REFERENCES managed_tasks(id) ON DELETE CASCADE,
      project_id TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS task_collaboration_subtasks_parent ON task_collaboration_subtasks(parent_task_id);`);
    recoverEmptyCodefreeSessions(db);
    migrateLegacyAntigravityTasks(db);
    const source = defaultCodexStateDatabase();
    recoverBackgroundSessions(db, source);
    recoverTaskPreviews(db, source);
  }
  // 自定义迁移测试可能刻意只建部分表，此时不提前准备不存在的业务表。
  const readProject = (id) =>
    project(db.prepare("SELECT * FROM managed_projects WHERE id = ?").get(id));
  const readTask = (id) => task(db.prepare(`${TASK_PREVIEW_SELECT} WHERE id = ?`).get(id));
  const listCollaborations = ({ projectId, taskId }) =>
    db
      .prepare(
        "SELECT record FROM task_collaboration_runs WHERE project_id=? AND task_id=? ORDER BY created_at ASC, rowid ASC",
      )
      .all(projectId, taskId)
      .map((row) => JSON.parse(row.record));
  const readCollaboration = ({ projectId, taskId, id }) => {
    const row = id
      ? db
          .prepare(
            "SELECT record FROM task_collaboration_runs WHERE project_id=? AND task_id=? AND id=?",
          )
          .get(projectId, taskId, id)
      : db
          .prepare(
            "SELECT record FROM task_collaboration_runs WHERE project_id=? AND task_id=? ORDER BY created_at DESC, rowid DESC LIMIT 1",
          )
          .get(projectId, taskId);
    return row ? JSON.parse(row.record) : null;
  };
  const listProjects = () =>
    db.prepare("SELECT * FROM managed_projects ORDER BY position, id").all().map(project);
  const putProject = db.transaction((p) => {
    db.prepare(
      `INSERT INTO managed_projects VALUES (?, ?, ?, ?, (SELECT COALESCE(MAX(position)+1,0) FROM managed_projects))
      ON CONFLICT(id) DO UPDATE SET name=excluded.name, path=excluded.path`,
    ).run(p.id, p.name, p.path, p.createdAt);
    // 旧设置、队列、附件仍以 projects 外键关联；同事务更新兼容视图，避免两份身份分叉。
    db.prepare(
      `INSERT INTO projects (id,name,created_at,sort_order,kind)
      VALUES (?,?,?,(SELECT COALESCE(MAX(sort_order)+1,0) FROM projects),'user')
      ON CONFLICT(id) DO UPDATE SET name=excluded.name`,
    ).run(p.id, p.name, p.createdAt);
    db.prepare("DELETE FROM project_roots WHERE project_id=?").run(p.id);
    db.prepare("INSERT INTO project_roots (project_id,position,root_id,path) VALUES (?,0,?,?)").run(
      p.id,
      createHash("sha256").update(p.path).digest("hex").slice(0, 32),
      p.path,
    );
    return readProject(p.id);
  });
  const putTask = (t) => {
    assertImmutableBinding(readTask(t.id), t);
    db.prepare(
      `INSERT INTO managed_tasks VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(id) DO NOTHING`,
    ).run(
      t.id,
      t.projectId,
      t.title,
      t.cwd,
      t.provider,
      t.sessionId,
      t.updatedAt,
      Number(t.pinned),
      Number(t.archived),
      t.status,
    );
    return readTask(t.id);
  };
  const operations = {
    ...createAcpStorageLockOperations(db),
    ...createAcpTaskTitleOperations(db),
    ...createApplicationPreferencesOperations(db),
    ...createSavedPromptOperations(db),
    ...createAcpScheduledConfigOperations(db),
    ...createAcpScheduledPlanOperations(db),
    ...createAcpPlanStateOperations(db),
    ...createAcpPlanIndexOperations(db),
    ...createAcpPlanResourceOperations(db),
    ...createAcpPlanCompletionOperations(db),
    "project.list": listProjects,
    "project.read": ({ id }) => readProject(id),
    "project.put": putProject,
    "project.rename": db.transaction(({ id, name }) => {
      if (!name.trim()) throw new Error("Project name is required");
      if (!db.prepare("UPDATE managed_projects SET name=? WHERE id=?").run(name.trim(), id).changes)
        throw new Error("Project not found");
      db.prepare("UPDATE projects SET name=? WHERE id=?").run(name.trim(), id);
      return readProject(id);
    }),
    "project.remove": db.transaction(({ id }) => {
      const active = db
        .prepare("SELECT 1 FROM visible_chat_tasks WHERE project_id=? AND status='active' LIMIT 1")
        .get(id);
      if (active) throw new Error("Cannot remove a project with a running task");
      const removed = Boolean(
        db.prepare("DELETE FROM managed_projects WHERE id=?").run(id).changes,
      );
      if (removed) {
        db.prepare("DELETE FROM task_settings WHERE project_id=?").run(id);
        db.prepare("DELETE FROM projects WHERE id=? AND kind='user'").run(id);
      }
      return removed;
    }),
    "project.reorder": db.transaction(({ ids }) => {
      const current = listProjects();
      if (
        new Set(ids).size !== ids.length ||
        ids.length !== current.length ||
        current.some((p) => !ids.includes(p.id))
      )
        throw new Error("Invalid project order");
      const update = db.prepare("UPDATE managed_projects SET position=? WHERE id=?");
      ids.forEach((id, index) => update.run(index, id));
      return listProjects();
    }),
    "task.put": putTask,
    "task.read": ({ id }) => readTask(id),
    "acp.session.background": ({ engine, sessionId }) => {
      if (!validAgentEngine(engine) || typeof sessionId !== "string" || !sessionId)
        throw new Error("Invalid ACP background session");
      db.prepare(schema.acpMarkBackgroundSql).run(engine, sessionId);
      return null;
    },
    "acp.session.background.list": ({ engine }) =>
      db.prepare(schema.acpListBackgroundSql).pluck().all(engine),
    "acp.session.rebind": ({ id, sessionId, expectedSessionId }) => {
      if (![id, sessionId, expectedSessionId].every((value) => typeof value === "string" && value))
        throw new Error("Invalid ACP session rebind");
      if (sessionId === expectedSessionId) return false;
      // 单条条件更新只替换已确认丢失的绑定，不覆盖并发更名、归档等任务元数据。
      return Boolean(
        db.prepare(schema.acpRebindSessionSql).run(sessionId, id, expectedSessionId).changes,
      );
    },
    "task.preview": ({ id, preview }) => {
      if (!readTask(id)) throw new Error("Task not found");
      writeTaskPreview(db, id, preview);
      return readTask(id);
    },
    "task.recoverPreviews": ({ databasePath }) => recoverTaskPreviews(db, databasePath),
    "task.bindings": () => db.prepare(TASK_PREVIEW_SELECT).all().map(task),
    "collaboration.list": listCollaborations,
    "collaboration.read": readCollaboration,
    "collaboration.active": () =>
      db
        .prepare(
          `SELECT record FROM task_collaboration_runs WHERE phase IN ('leadRunning','reviewStarting','reviewRunning','executingStarting','executingRunning','verifyingStarting','verifyingRunning')`,
        )
        .all()
        .map((row) => JSON.parse(row.record)),
    "collaboration.create": db.transaction((record) => {
      const { taskId, phase } = record.collaboration;
      db.prepare(
        "INSERT INTO task_collaboration_runs VALUES (?,?,?,?,?,?,?) ON CONFLICT(project_id, task_id, lead_turn_id) DO NOTHING",
      ).run(
        record.id,
        taskId,
        record.leadTurnId,
        record.projectId,
        record.createdAt,
        phase,
        JSON.stringify(record),
      );
      const existing = db
        .prepare(
          "SELECT record FROM task_collaboration_runs WHERE project_id=? AND task_id=? AND lead_turn_id=?",
        )
        .get(record.projectId, taskId, record.leadTurnId);
      return existing ? JSON.parse(existing.record) : null;
    }),
    "collaboration.update": (record) =>
      Boolean(
        db
          .prepare(
            "UPDATE task_collaboration_runs SET phase=?, record=? WHERE id=? AND project_id=? AND task_id=?",
          )
          .run(
            record.collaboration.phase,
            JSON.stringify(record),
            record.id,
            record.projectId,
            record.collaboration.taskId,
          ).changes,
      ),
    "collaboration.registerSubtask": ({ projectId, parentTaskId, taskId }) =>
      Boolean(
        db
          .prepare(
            "INSERT INTO task_collaboration_subtasks VALUES (?, ?, ?) ON CONFLICT(task_id) DO NOTHING",
          )
          .run(taskId, parentTaskId, projectId).changes,
      ),
    "task.patch": ({ id, ...patch }) => {
      const current = readTask(id);
      if (!current) throw new Error("Task not found");
      assertImmutableBinding(current, patch);
      if (patch.title !== undefined) {
        if (!patch.title.trim()) throw new Error("Task title is required");
        patch.title = patch.title.trim();
      }
      const next = {
        ...current,
        ...patch,
        ...(current.sessionId !== null ? { sessionId: current.sessionId } : {}),
      };
      db.prepare(
        `UPDATE managed_tasks SET title=?,cwd=?,session_id=?,updated_at=?,pinned=?,archived=?,status=? WHERE id=?`,
      ).run(
        next.title,
        next.cwd,
        next.sessionId,
        next.updatedAt,
        Number(next.pinned),
        Number(next.archived),
        next.status,
        id,
      );
      return next;
    },
    "task.remove": db.transaction(({ id }) => {
      const task = readTask(id);
      if (task?.status === "active") throw new Error("Cannot delete a running task");
      const childIds = db
        .prepare(
          "SELECT m.id, m.project_id, m.provider, m.session_id FROM task_collaboration_subtasks s JOIN managed_tasks m ON m.id = s.task_id WHERE s.parent_task_id = ? AND m.status <> 'active'",
        )
        .all(id);
      const removed = Boolean(db.prepare("DELETE FROM managed_tasks WHERE id=?").run(id).changes);
      if (removed) {
        db.prepare(
          "DELETE FROM task_collaboration_subtasks WHERE task_id=? OR parent_task_id=?",
        ).run(id, id);
        for (const table of ["task_settings", "task_queue", "async_questions"])
          db.prepare(`DELETE FROM ${table} WHERE task_id=? AND project_id=?`).run(
            id,
            task.projectId ?? "temporary",
          );
        const markBackground = db.prepare(schema.acpMarkBackgroundSql);
        for (const child of childIds) {
          if (child.session_id) markBackground.run(child.provider, child.session_id);
          db.prepare("DELETE FROM managed_tasks WHERE id=?").run(child.id);
          for (const table of ["task_settings", "task_queue", "async_questions"])
            db.prepare(`DELETE FROM ${table} WHERE task_id=? AND project_id=?`).run(
              child.id,
              child.project_id ?? "temporary",
            );
        }
      }
      return removed;
    }),
    "task.list": (input) => {
      const where = [
          "archived = ?",
          "NOT EXISTS (SELECT 1 FROM task_collaboration_subtasks s WHERE s.task_id = managed_tasks.id)",
        ],
        values = [Number(input.archived === true)];
      if (input.providers !== undefined) {
        if (
          !Array.isArray(input.providers) ||
          input.providers.length > 256 ||
          input.providers.some((provider) => !validAgentEngine(provider))
        )
          throw new Error("Invalid task providers");
        // 先按已启用 Agent 过滤，再生成目录游标。
        where.push(
          input.providers.length
            ? `provider IN (${input.providers.map(() => "?").join(",")})`
            : "0",
        );
        values.push(...input.providers);
      }
      if (Object.hasOwn(input, "projectId")) {
        where.push("project_id IS ?");
        values.push(input.projectId);
      }
      if (input.pinned === true) where.push("pinned = 1");
      if (input.completed === true)
        where.push("status IN ('idle', 'notLoaded') AND project_id IS NOT NULL");
      if (input.searchTerm) {
        where.push("instr(lower(COALESCE(NULLIF(title,''), preview, '')), lower(?)) > 0");
        values.push(input.searchTerm);
      }
      if (input.cursor) {
        const cursor = JSON.parse(input.cursor);
        if (
          !Array.isArray(cursor) ||
          cursor.length !== 2 ||
          !Number.isFinite(cursor[0]) ||
          typeof cursor[1] !== "string"
        )
          throw new Error("Invalid task cursor");
        where.push("(updated_at, id) < (?, ?)");
        values.push(...cursor);
      }
      const limit = Math.min(100, Math.max(1, input.limit ?? 50));
      const rows = db
        .prepare(
          `${TASK_PREVIEW_SELECT} WHERE ${where.join(" AND ")} ORDER BY updated_at DESC,id DESC LIMIT ?`,
        )
        .all(...values, limit + 1);
      const data = rows.slice(0, limit).map(task),
        last = data.at(-1);
      return {
        data,
        nextCursor: rows.length > limit ? JSON.stringify([last.updatedAt, last.id]) : null,
      };
    },
    "migration.done": () =>
      Boolean(db.prepare("SELECT 1 FROM managed_catalog_migration WHERE id=1").get()),
    "migration.import": db.transaction(({ projects, tasks }) => {
      if (operations["migration.done"]()) return;
      // 目录、任务与完成标记原子提交；中途失败重启不会看到半份目录。
      for (const p of projects) {
        putProject(p);
        if (p.sourceId && p.sourceId !== p.id) {
          const columns = db
            .prepare("PRAGMA table_info(project_defaults)")
            .all()
            .map((column) => column.name)
            .filter((name) => name !== "project_id");
          db.prepare(
            `INSERT INTO project_defaults (project_id,${columns.join(",")}) SELECT ?,${columns.join(",")} FROM project_defaults WHERE project_id=? ON CONFLICT(project_id) DO NOTHING`,
          ).run(p.id, p.sourceId);
        }
      }
      for (const t of tasks) {
        putTask(t);
        // 多根拆分后，任务级偏好和待处理记录跟随任务迁到实际所属目录。
        if (t.projectId !== null)
          for (const table of ["task_settings", "task_queue", "async_questions"]) {
            db.prepare(`UPDATE ${table} SET project_id=? WHERE task_id=? AND project_id<>?`).run(
              t.projectId,
              t.id,
              t.projectId,
            );
          }
      }
      db.prepare("INSERT INTO managed_catalog_migration VALUES (1)").run();
    }),
  };
  // 读改写必须持有同一个写锁，否则状态补丁可能回写另一连接已经更新的旧名称。
  const patchTask = db.transaction(operations["task.patch"]);
  operations["task.patch"] = (input) => patchTask.immediate(input);
  return {
    localCatalog: ({ operation, payload }) => {
      if (!Object.hasOwn(operations, operation)) throw new Error("Unknown catalog operation");
      return operations[operation](payload);
    },
  };
}
