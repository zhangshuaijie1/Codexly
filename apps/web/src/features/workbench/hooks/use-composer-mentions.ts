import { ComposerPromptProjectsContext } from "@codexly/ui/core/composer-submit-actions";
import { TEMPORARY_TASK_SCOPE_ID, type ProjectFileSearchEntry } from "@codexly/protocol";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useCallback, useContext, useMemo, useState, type RefObject } from "react";
import { useTranslation } from "../../../i18n/i18n.js";
import type { PromptInputAttachment } from "../../../shared/components/agent/prompt-input.js";
import type { ProjectTaskInfiniteData } from "../../projects/project-queries.js";
import type { PromptFileMention } from "../components/prompt-command.js";
import {
  appendPromptFileReference,
  fileReferencePlainText,
  insertPromptFileReference,
  serializePromptSkillContent,
  splitPromptSkillContent,
  type PromptSkillContent,
  type PromptSkillEditorHandle,
} from "../components/prompt-skill-editor.js";
import type {
  MentionConversationItem,
  WorkbenchComposerProps,
} from "../components/workbench-composer-contracts.js";
import {
  buildConversationReferenceMarkdown,
  buildExternalChatReferenceMarkdown,
  uploadConversationReferenceAttachment,
} from "../components/conversation-reference.js";
import { useProjectFileSearch } from "./use-project-file-search.js";

const EMPTY_ITEMS: MentionConversationItem[] = [];
const EMPTY_FILES: readonly ProjectFileSearchEntry[] = [];

function itemUpdatedAt(item: MentionConversationItem): number {
  return Date.parse(item.kind === "external" ? item.chat.updatedAt : item.task.updatedAt);
}

export interface ComposerMentionsOptions {
  activeTaskId: string | undefined;
  activeCommandIndex: number;
  client: WorkbenchComposerProps["client"];
  codexEnabled: boolean;
  onAttachConversation: (attachment: PromptInputAttachment) => void;
  onError: (error: Error) => void;
  projectId: string;
  projectPath: string;
  projectToolsEnabled: boolean;
  promptContent: PromptSkillContent;
  replacePromptContent: (nextContent: PromptSkillContent, cursorOffset?: number) => void;
  skillEditorRef: RefObject<PromptSkillEditorHandle | null>;
  turnControlsDisabled: boolean;
}

export function useComposerMentions({
  activeTaskId,
  activeCommandIndex,
  client,
  codexEnabled,
  onAttachConversation,
  onError,
  projectId,
  projectPath,
  projectToolsEnabled,
  promptContent,
  replacePromptContent,
  skillEditorRef,
  turnControlsDisabled,
}: ComposerMentionsOptions) {
  const { i18n } = useTranslation("workbench");
  const isChinese = i18n.language.startsWith("zh");
  const queryClient = useQueryClient();
  const [fileMenuOpen, setFileMenuOpen] = useState(false);
  const [fileMention, setFileMention] = useState<PromptFileMention>();
  const [fileQuery, setFileQuery] = useState("");

  const closeFileMenu = useCallback(() => {
    setFileMenuOpen(false);
    setFileMention(undefined);
    setFileQuery("");
  }, []);

  const fileSearch = useProjectFileSearch(
    client,
    projectId,
    projectPath,
    fileQuery,
    codexEnabled && fileMenuOpen && projectToolsEnabled && !turnControlsDisabled,
  );
  const fileSearchResults = fileSearch.data?.data ?? EMPTY_FILES;

  const temporaryName = isChinese ? "临时聊天" : "Temporary";
  const providedProjects = useContext(ComposerPromptProjectsContext);
  const cachedProjects = queryClient.getQueryData<{
    data: readonly { id: string; name: string }[];
  }>(["projects"])?.data;
  const targetProjects = useMemo(() => {
    const base = [...(providedProjects ?? cachedProjects ?? [])];
    if (!base.some((item) => item.id === TEMPORARY_TASK_SCOPE_ID)) {
      base.push({ id: TEMPORARY_TASK_SCOPE_ID, name: temporaryName });
    }
    const seen = new Set<string>([projectId]);
    const current =
      base.find((item) => item.id === projectId) ?? {
        id: projectId,
        name: projectId === TEMPORARY_TASK_SCOPE_ID ? temporaryName : projectId,
      };
    const others = base.filter((item) => {
      if (seen.has(item.id)) return false;
      seen.add(item.id);
      return true;
    });
    return [current, ...others];
  }, [cachedProjects, projectId, providedProjects, temporaryName]);

  const listTasks = useMemo(() => client.listTasks?.bind(client), [client]);
  const readTask = useMemo(() => client.readTask?.bind(client), [client]);
  const listExternalChats = useMemo(() => client.listExternalChats?.bind(client), [client]);
  const readExternalChat = useMemo(() => client.readExternalChat?.bind(client), [client]);
  const trimmedQuery = fileQuery.trim();
  const canSearchTasks =
    fileMenuOpen &&
    !turnControlsDisabled &&
    (listTasks !== undefined || listExternalChats !== undefined);

  const conversationQuery = useQuery<MentionConversationItem[]>({
    enabled: canSearchTasks,
    queryKey: [
      "composer-mention-tasks",
      projectId,
      targetProjects.map((item) => item.id).join(","),
      listExternalChats !== undefined,
      trimmedQuery,
    ],
    staleTime: 3_000,
    queryFn: async ({ signal }): Promise<MentionConversationItem[]> => {
      const needle = trimmedQuery.toLowerCase();
      const tasksPromise =
        listTasks === undefined
          ? Promise.resolve([])
          : Promise.allSettled(
              targetProjects.map((proj) => {
                const workspaceMatched =
                  needle.length > 0 && proj.name.toLowerCase().includes(needle);
                return listTasks(
                  proj.id,
                  {
                    limit: proj.id === projectId ? 8 : 5,
                    ...(trimmedQuery && !workspaceMatched ? { searchTerm: trimmedQuery } : {}),
                  },
                  { signal },
                );
              }),
            );
      const externalPromise =
        listExternalChats === undefined
          ? Promise.resolve({ data: [] })
          : listExternalChats(
              { limit: 8, ...(trimmedQuery ? { searchTerm: trimmedQuery } : {}) },
              { signal },
            ).catch(() => ({ data: [] }));
      const [settledTasks, externalPage] = await Promise.all([tasksPromise, externalPromise]);
      const merged: MentionConversationItem[] = [];
      const seenTasks = new Set<string>();
      for (const result of settledTasks) {
        if (result.status !== "fulfilled") continue;
        for (const item of result.value.data) {
          if (item.projectId === projectId && item.id === activeTaskId) continue;
          const key = `${item.projectId}:${item.id}`;
          if (seenTasks.has(key)) continue;
          seenTasks.add(key);
          merged.push({ kind: "task", task: item });
        }
      }
      for (const chat of externalPage.data) {
        merged.push({ kind: "external", chat });
      }
      merged.sort((left, right) => itemUpdatedAt(right) - itemUpdatedAt(left));
      return merged.slice(0, 15);
    },
    placeholderData: (): MentionConversationItem[] => {
      const needle = trimmedQuery.toLowerCase();
      const merged: MentionConversationItem[] = [];
      const seen = new Set<string>();
      for (const proj of targetProjects) {
        const cached = queryClient.getQueryData<ProjectTaskInfiniteData>([
          "projects",
          proj.id,
          "tasks",
        ]);
        const workspaceMatched = needle.length > 0 && proj.name.toLowerCase().includes(needle);
        for (const page of cached?.pages ?? []) {
          for (const item of page.data) {
            if (item.projectId === projectId && item.id === activeTaskId) continue;
            if (needle && !workspaceMatched && !item.title.toLowerCase().includes(needle)) {
              continue;
            }
            const key = `${item.projectId}:${item.id}`;
            if (seen.has(key)) continue;
            seen.add(key);
            merged.push({ kind: "task", task: item });
          }
        }
      }
      merged.sort((left, right) => itemUpdatedAt(right) - itemUpdatedAt(left));
      return merged.slice(0, 15);
    },
  });

  const conversationSearchResults = (conversationQuery.data ?? EMPTY_ITEMS).filter(
    (item) =>
      item.kind === "external" ||
      !(item.task.projectId === projectId && item.task.id === activeTaskId),
  );

  const openFileMention = useCallback((mention: PromptFileMention) => {
    setFileMenuOpen(true);
    setFileMention(mention);
    setFileQuery(mention.query);
  }, []);

  const selectFileReference = useCallback(
    (file: ProjectFileSearchEntry) => {
      if (fileMention === undefined) return;
      const currentContent = skillEditorRef.current?.getContent() ?? promptContent;
      const nextContent = insertPromptFileReference(currentContent, fileMention, file);
      const cursorPosition = fileMention.start + fileReferencePlainText(file).length + 1;
      replacePromptContent(nextContent, cursorPosition);
      closeFileMenu();
      skillEditorRef.current?.focus(cursorPosition);
    },
    [closeFileMenu, fileMention, promptContent, replacePromptContent, skillEditorRef],
  );

  const referenceProjectPath = useCallback(
    (file: ProjectFileSearchEntry) => {
      const currentContent = skillEditorRef.current?.getContent() ?? promptContent;
      const nextContent = appendPromptFileReference(currentContent, file);
      const cursorPosition = serializePromptSkillContent(nextContent).length;
      closeFileMenu();
      replacePromptContent(nextContent, cursorPosition);
      skillEditorRef.current?.focus(cursorPosition);
    },
    [closeFileMenu, promptContent, replacePromptContent, skillEditorRef],
  );

  const selectConversationReference = useCallback(
    (selectedItem: MentionConversationItem) => {
      if (fileMention !== undefined) {
        const currentContent = skillEditorRef.current?.getContent() ?? promptContent;
        const [before] = splitPromptSkillContent(currentContent, fileMention.start);
        const [, after] = splitPromptSkillContent(currentContent, fileMention.end);
        const nextContent = [...before, ...after];
        const cursorPosition = serializePromptSkillContent(before).length;
        replacePromptContent(nextContent, cursorPosition);
        skillEditorRef.current?.focus(cursorPosition);
      }
      closeFileMenu();
      const attachPromise =
        selectedItem.kind === "external"
          ? readExternalChat?.(selectedItem.chat.id).then((response) => {
              const { attachmentName, markdown } = buildExternalChatReferenceMarkdown(
                response.chat,
                { isChinese },
              );
              return uploadConversationReferenceAttachment(
                client,
                projectId,
                attachmentName,
                markdown,
              );
            })
          : readTask?.(selectedItem.task.projectId || projectId, selectedItem.task.id).then(
              (response) => {
                const sourceProjectId = selectedItem.task.projectId || projectId;
                const crossWorkspaceName =
                  sourceProjectId !== projectId
                    ? (targetProjects.find((item) => item.id === sourceProjectId)?.name ??
                      sourceProjectId)
                    : undefined;
                const { attachmentName, markdown } = buildConversationReferenceMarkdown(
                  selectedItem.task,
                  response.snapshot.turns,
                  {
                    isChinese,
                    ...(crossWorkspaceName === undefined
                      ? {}
                      : { workspaceName: crossWorkspaceName }),
                  },
                );
                return uploadConversationReferenceAttachment(
                  client,
                  projectId,
                  attachmentName,
                  markdown,
                );
              },
            );
      if (attachPromise === undefined) return;
      void attachPromise.then(onAttachConversation).catch((error: unknown) => {
        onError(error instanceof Error ? error : new Error("Failed to attach conversation"));
      });
    },
    [
      client,
      closeFileMenu,
      fileMention,
      isChinese,
      onAttachConversation,
      onError,
      projectId,
      promptContent,
      readExternalChat,
      readTask,
      replacePromptContent,
      skillEditorRef,
      targetProjects,
    ],
  );

  const selectActiveMention = useCallback(() => {
    if (!fileMenuOpen) return false;
    if (activeCommandIndex < conversationSearchResults.length) {
      const selectedTask = conversationSearchResults[activeCommandIndex];
      if (selectedTask !== undefined) selectConversationReference(selectedTask);
      return true;
    }
    const fileIndex = activeCommandIndex - conversationSearchResults.length;
    const file = fileSearchResults[fileIndex];
    if (file !== undefined) selectFileReference(file);
    return true;
  }, [
    activeCommandIndex,
    conversationSearchResults,
    fileMenuOpen,
    fileSearchResults,
    selectConversationReference,
    selectFileReference,
  ]);

  return {
    closeFileMenu,
    conversationSearchPending: conversationQuery.isPending,
    conversationSearchResults,
    fileMention,
    fileMenuOpen,
    fileQuery,
    fileSearchError: fileSearch.error,
    fileSearchPending: fileSearch.isPending,
    fileSearchResults,
    mentionCount: conversationSearchResults.length + fileSearchResults.length,
    openFileMention,
    referenceProjectPath,
    selectActiveFileReference: selectActiveMention,
    selectConversationReference,
    selectFileReference,
  };
}
