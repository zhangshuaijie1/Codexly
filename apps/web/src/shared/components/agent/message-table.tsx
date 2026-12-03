import { writeClipboardText } from "@codexly/frontend-core/clipboard";
import { Check, Copy, Minimize2, MoreVertical, MoveHorizontal } from "lucide-react";
import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type ComponentProps,
  type CSSProperties,
} from "react";
import { useTranslation } from "../../../i18n/i18n.js";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "../core/dropdown-menu.js";

type TableAlignment = "left" | "center" | "right" | null;

function serializeInlineCode(code: string): string {
  const matches = code.match(/`+/gu);
  const maxFence = matches ? Math.max(...matches.map((item) => item.length)) : 0;
  const fence = "`".repeat(maxFence + 1);
  const escaped = code.replace(/\r?\n/gu, " ").replace(/\|/gu, "\\|");
  const needsPadding = escaped.startsWith("`") || escaped.endsWith("`");
  return needsPadding ? `${fence} ${escaped} ${fence}` : `${fence}${escaped}${fence}`;
}

function serializeChildNodes(node: Node): string {
  let result = "";
  for (const child of node.childNodes) {
    result += serializeCellNode(child);
  }
  return result;
}

function serializeCellNode(node: Node): string {
  if (node.nodeType === 3) {
    return (node.textContent ?? "").replace(/\r?\n+/gu, " ").replace(/\|/gu, "\\|");
  }
  if (node.nodeType !== 1) {
    return "";
  }
  const element = node as Element;
  const tag = element.tagName.toLowerCase();
  if (tag === "br") {
    return "<br>";
  }
  if (tag === "code") {
    return serializeInlineCode(element.textContent);
  }
  if (element.hasAttribute("data-file-reference")) {
    return element.textContent.replace(/\r?\n+/gu, " ").replace(/\|/gu, "\\|").trim();
  }
  const inner = serializeChildNodes(element);
  if (tag === "strong" || tag === "b") {
    return inner.trim().length > 0 ? `**${inner.trim()}**` : "";
  }
  if (tag === "em" || tag === "i") {
    return inner.trim().length > 0 ? `*${inner.trim()}*` : "";
  }
  if (tag === "del" || tag === "s") {
    return inner.trim().length > 0 ? `~~${inner.trim()}~~` : "";
  }
  if (tag === "a") {
    const href = element.getAttribute("href");
    const label = inner.trim() || (href ?? "");
    return href && label ? `[${label}](${href})` : label;
  }
  return inner;
}

function readCellAlignment(cell: Element): TableAlignment {
  const inlineAlign = "style" in cell ? (cell as HTMLElement).style.textAlign.toLowerCase() : "";
  const attrAlign = cell.getAttribute("align")?.toLowerCase() ?? "";
  const value = inlineAlign || attrAlign;
  if (value === "center") return "center";
  if (value === "right" || value === "end") return "right";
  if (value === "left" || value === "start") return "left";
  return null;
}

function formatSeparatorCell(alignment: TableAlignment, width: number): string {
  const targetWidth = Math.max(3, width);
  if (alignment === "center") {
    return `:${"-".repeat(Math.max(1, targetWidth - 2))}:`;
  }
  if (alignment === "right") {
    return `${"-".repeat(Math.max(2, targetWidth - 1))}:`;
  }
  if (alignment === "left") {
    return `:${"-".repeat(Math.max(2, targetWidth - 1))}`;
  }
  return "-".repeat(targetWidth);
}

/**
 * 将渲染后的 DOM 表格还原为标准 GFM Markdown 表格，保留行内代码、加粗、斜体、链接与列对齐。
 */
export function serializeTableElementToMarkdown(table: HTMLTableElement): string {
  const headerRow =
    table.querySelector("thead tr") ??
    (() => {
      const firstRow = table.querySelector("tr");
      return firstRow?.querySelector("th") ? firstRow : null;
    })();

  const allRows = Array.from(table.querySelectorAll("tr"));
  const bodyRows = headerRow ? allRows.filter((row) => row !== headerRow) : allRows;

  const extractRow = (row: Element) =>
    Array.from(row.children)
      .filter((cell) => {
        const tag = cell.tagName.toLowerCase();
        return tag === "th" || tag === "td";
      })
      .map((cell) => ({
        text: serializeChildNodes(cell).replace(/\s+/gu, " ").trim(),
        alignment: readCellAlignment(cell),
      }));

  const headers = headerRow ? extractRow(headerRow) : [];
  const rows = bodyRows.map(extractRow);
  const columnCount = Math.max(headers.length, ...rows.map((row) => row.length), 0);
  if (columnCount === 0) {
    return "";
  }

  const normalizedHeaders = Array.from({ length: columnCount }, (_, index) => headers[index]?.text ?? "");
  const alignments = Array.from({ length: columnCount }, (_, index) => {
    const headerAlign = headers[index]?.alignment ?? null;
    if (headerAlign !== null) return headerAlign;
    return rows.find((row) => row[index]?.alignment !== null)?.[index]?.alignment ?? null;
  });

  const normalizedRows = rows.map((row) =>
    Array.from({ length: columnCount }, (_, index) => row[index]?.text ?? ""),
  );

  const widths = Array.from({ length: columnCount }, (_, index) =>
    Math.min(
      48,
      Math.max(
        3,
        normalizedHeaders[index]?.length ?? 0,
        ...normalizedRows.map((row) => row[index]?.length ?? 0),
      ),
    ),
  );

  const formatLine = (cells: string[]) =>
    `| ${cells.map((cell, index) => cell.padEnd(widths[index] ?? 3, " ")).join(" | ")} |`;

  const lines: string[] = [
    formatLine(normalizedHeaders),
    `| ${alignments.map((alignment, index) => formatSeparatorCell(alignment, widths[index] ?? 3)).join(" | ")} |`,
    ...normalizedRows.map(formatLine),
  ];
  return lines.join("\n");
}

export type MarkdownTableProps = ComponentProps<"table"> & {
  node?: unknown;
};

export function MarkdownTable({ children, className = "", node: _node, ...props }: MarkdownTableProps) {
  const { t } = useTranslation("conversation");
  const anchorRef = useRef<HTMLDivElement>(null);
  const tableRef = useRef<HTMLTableElement>(null);
  const copiedTimerRef = useRef<number | null>(null);
  const [copied, setCopied] = useState(false);
  const [maximized, setMaximized] = useState(false);
  const [menuOpen, setMenuOpen] = useState(false);
  const [expandedStyle, setExpandedStyle] = useState<CSSProperties | undefined>(undefined);

  useEffect(() => {
    return () => {
      if (copiedTimerRef.current !== null) {
        window.clearTimeout(copiedTimerRef.current);
      }
    };
  }, []);

  useLayoutEffect(() => {
    if (!maximized) {
      setExpandedStyle(undefined);
      return;
    }
    const anchor = anchorRef.current;
    if (!anchor) return;
    const viewport = anchor.closest<HTMLElement>('[data-slot="message-scroller-viewport"]');
    if (!viewport) {
      setExpandedStyle(undefined);
      return;
    }

    const syncExpandedBounds = () => {
      const vpRect = viewport.getBoundingClientRect();
      const anchorRect = anchor.getBoundingClientRect();
      if (vpRect.width <= 0 || anchorRect.width <= 0) {
        setExpandedStyle(undefined);
        return;
      }
      const gutter = vpRect.width >= 640 ? 48 : 24;
      const availableWidth = Math.floor(vpRect.width - gutter);
      if (availableWidth <= anchorRect.width + 4) {
        setExpandedStyle(undefined);
        return;
      }
      const marginLeft = Math.round(vpRect.left + gutter / 2 - anchorRect.left);
      setExpandedStyle({
        width: `${String(availableWidth)}px`,
        marginLeft: `${String(marginLeft)}px`,
      });
    };

    syncExpandedBounds();
    if (typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(syncExpandedBounds);
    observer.observe(viewport);
    observer.observe(anchor);
    return () => {
      observer.disconnect();
    };
  }, [maximized]);

  const handleCopyMarkdown = useCallback(async () => {
    const table = tableRef.current;
    if (!table) return;
    const markdown = serializeTableElementToMarkdown(table);
    if (!markdown) return;
    try {
      await writeClipboardText(markdown);
      setCopied(true);
      if (copiedTimerRef.current !== null) {
        window.clearTimeout(copiedTimerRef.current);
      }
      copiedTimerRef.current = window.setTimeout(() => {
        setCopied(false);
        copiedTimerRef.current = null;
      }, 1800);
    } catch {
      // 剪贴板受限时静默保留当前表格视图，不干扰对话流。
    }
  }, []);

  return (
    <div
      ref={anchorRef}
      data-streamdown="table-wrapper"
      data-maximized={maximized ? "true" : "false"}
      className="markdown-table-wrapper group/table relative my-4 w-full min-w-0"
    >
      <div className="markdown-table-card" style={expandedStyle}>
        <div className="markdown-table-actions">
          <DropdownMenu modal={false} open={menuOpen} onOpenChange={setMenuOpen}>
            <DropdownMenuTrigger asChild>
              <button
                type="button"
                aria-label={t("agentComponents.tableActions")}
                title={
                  copied ? t("agentComponents.copiedTableAsMarkdown") : t("agentComponents.tableActions")
                }
                className="markdown-table-action-button"
                data-copied={copied ? "true" : "false"}
                data-state={menuOpen ? "open" : "closed"}
              >
                {copied ? (
                  <Check aria-hidden="true" className="size-3.5 text-task-completed" />
                ) : (
                  <MoreVertical aria-hidden="true" className="size-3.5" />
                )}
              </button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end" sideOffset={6} className="min-w-44">
              <DropdownMenuItem
                onSelect={() => {
                  void handleCopyMarkdown();
                }}
              >
                {copied ? (
                  <Check aria-hidden="true" className="size-4 text-task-completed" />
                ) : (
                  <Copy aria-hidden="true" className="size-4 text-muted-foreground" />
                )}
                <span>
                  {copied
                    ? t("agentComponents.copiedTableAsMarkdown")
                    : t("agentComponents.copyTableAsMarkdown")}
                </span>
              </DropdownMenuItem>
              <DropdownMenuItem
                onSelect={() => {
                  setMaximized((prev) => !prev);
                }}
              >
                {maximized ? (
                  <Minimize2 aria-hidden="true" className="size-4 text-muted-foreground" />
                ) : (
                  <MoveHorizontal aria-hidden="true" className="size-4 text-muted-foreground" />
                )}
                <span>
                  {maximized
                    ? t("agentComponents.restoreTableWidth")
                    : t("agentComponents.maximizeTableWidth")}
                </span>
              </DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
        </div>
        <div className="markdown-table-scroll">
          <table
            ref={tableRef}
            data-streamdown="table"
            className={className}
            {...props}
          >
            {children}
          </table>
        </div>
      </div>
    </div>
  );
}
