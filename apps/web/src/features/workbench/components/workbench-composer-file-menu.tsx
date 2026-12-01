import { formatDisplayPath } from "@codexly/frontend-core/display-path";
import { TEMPORARY_TASK_SCOPE_ID } from "@codexly/protocol";
import { ComposerPromptProjectsContext } from "@codexly/ui/core/composer-submit-actions";
import { File, Globe, MessageSquare } from "lucide-react";
import { useContext } from "react";

import { useTranslation } from "../../../i18n/i18n.js";
import {
  PromptInputCommand,
  PromptInputCommandEmpty,
  PromptInputCommandGroup,
  PromptInputCommandItem,
  PromptInputCommandList,
} from "../../../shared/components/agent/prompt-input.js";
import { engineShortLabel, externalChatSourceLabel } from "./conversation-reference.js";
import type { WorkbenchComposerViewProps } from "./workbench-composer-view-contracts.js";

function parentPath(path: string, name: string): string {
  const parent = path.slice(0, Math.max(0, path.length - name.length)).replace(/\/$/u, "");
  return parent === "" ? "." : parent;
}

export function ComposerFileMenu({ props }: Readonly<{ props: WorkbenchComposerViewProps }>) {
  const { t, i18n } = useTranslation("workbench");
  const projects = useContext(ComposerPromptProjectsContext);
  const isChinese = i18n.language.startsWith("zh");
  if (!props.fileMenuOpen || props.turnControlsDisabled) {
    return null;
  }
  const conversations = props.conversationSearchResults ?? [];
  const files = props.fileSearchResults;
  const hasConversations = conversations.length > 0;
  const hasFiles = files.length > 0;
  const conversationGroupLabel = isChinese ? "历史对话（跨工作区）" : "Conversations";
  const temporaryLabel = isChinese ? "临时聊天" : "Temporary";
  const isLoading =
    !hasConversations &&
    !hasFiles &&
    ((props.conversationSearchPending ?? false) || props.fileSearchPending);
  const emptyText =
    !hasConversations && !hasFiles
      ? isLoading
        ? t("composer.fileSearchLoading")
        : isChinese
          ? "未找到匹配的历史对话或项目文件"
          : "No matching conversations or files"
      : null;

  return (
    <PromptInputCommand
      aria-label={isChinese ? "引用对话或文件" : t("composer.fileSearch")}
      className="absolute inset-x-0 bottom-full z-20 mb-2"
      id={props.commandMenuId}
    >
      <PromptInputCommandList>
        {emptyText ? <PromptInputCommandEmpty>{emptyText}</PromptInputCommandEmpty> : null}
        {hasConversations ? (
          <PromptInputCommandGroup label={conversationGroupLabel}>
            {conversations.map((item, index) => {
              const isExternal = item.kind === "external";
              const key = isExternal
                ? `ext:${item.chat.id}`
                : `${item.task.projectId}:${item.task.id}`;
              const title = isExternal
                ? item.chat.title || item.chat.id
                : item.task.title || item.task.id;
              const workspaceLabel = isExternal
                ? undefined
                : item.task.projectId === props.projectId
                  ? undefined
                  : item.task.projectId === TEMPORARY_TASK_SCOPE_ID
                    ? temporaryLabel
                    : (projects?.find((proj) => proj.id === item.task.projectId)?.name ??
                      item.task.projectId);
              const badgeText = isExternal
                ? externalChatSourceLabel(item.chat.source, isChinese)
                : workspaceLabel
                  ? `${workspaceLabel} · ${engineShortLabel(item.task.engine)}`
                  : engineShortLabel(item.task.engine);
              const Icon = isExternal ? Globe : MessageSquare;
              return (
                <PromptInputCommandItem
                  active={index === props.activeCommandIndex}
                  id={`${props.commandMenuId}-item-${String(index)}`}
                  key={key}
                  onClick={() => {
                    props.onSelectConversationReference?.(item);
                  }}
                >
                  <Icon aria-hidden="true" className="size-4 shrink-0 text-muted-foreground" />
                  <span className="flex min-w-0 flex-1 items-center gap-2">
                    <span className="min-w-0 flex-1 truncate font-medium text-foreground">
                      {title}
                    </span>
                    <span className="max-w-44 shrink-0 truncate rounded bg-muted px-1.5 py-0.5 text-[10px] text-muted-foreground">
                      {badgeText}
                    </span>
                  </span>
                </PromptInputCommandItem>
              );
            })}
          </PromptInputCommandGroup>
        ) : null}
        {hasFiles ? (
          <PromptInputCommandGroup label={t("composer.fileSearchGroup")}>
            {files.map((file, fileIndex) => {
              const index = conversations.length + fileIndex;
              return (
                <PromptInputCommandItem
                  active={index === props.activeCommandIndex}
                  id={`${props.commandMenuId}-item-${String(index)}`}
                  key={file.path}
                  onClick={() => {
                    props.onSelectFileReference(file);
                  }}
                >
                  <File aria-hidden="true" className="size-4 shrink-0 text-muted-foreground" />
                  <span className="flex min-w-0 flex-1 items-baseline gap-2">
                    <span className="shrink-0 font-medium text-foreground">{file.name}</span>
                    <span className="min-w-0 truncate text-caption text-muted-foreground">
                      {formatDisplayPath(parentPath(file.path, file.name))}
                    </span>
                  </span>
                </PromptInputCommandItem>
              );
            })}
          </PromptInputCommandGroup>
        ) : null}
      </PromptInputCommandList>
    </PromptInputCommand>
  );
}
