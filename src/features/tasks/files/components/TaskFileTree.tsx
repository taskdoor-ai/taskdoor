import { formatFileSize } from "@/shared/lib/file-size";
import { formatDisplayDateTime } from "@/shared/lib/date-time";
import { useTeamTimeZone } from "@/shared/lib/useTeamTimeZone";
import { useGlobalUi } from "@/shared/i18n/global-ui";
import { useI18n } from "@/shared/i18n/I18nProvider";
import { useDetailCopy } from "@/shared/i18n/detail-messages";
import { useMockText } from "@/ai/mock/i18n/MockDataProvider";
import { ChevronDown, ChevronRight, History, MoreHorizontal, Pencil, Bookmark, Trash2, MoveRight } from "lucide-react";
import { useFileFavorite } from "@/features/tasks/files/lib/useFileFavorite";
import { canViewTaskFileHistory } from "@/features/tasks/files/lib/task-file-capabilities";
import React from "react";
import { Button as AriaButton, Tree, TreeItem, TreeItemContent } from "react-aria-components";
import type { TaskFileNode } from "@/shared/model/task-model";
import { sortTaskFileNodes, type FolderDeletePolicy, type TaskFileSort } from "@/features/tasks/files/lib/task-file-tree";
import { getTaskFileNodeIcon } from "@/features/tasks/files/lib/task-file-icons";
import { TaskFileGlyph } from "@/features/tasks/files/components/TaskFileGlyph";
import { TaskFileThumbnail } from "@/features/tasks/files/components/TaskFileThumbnail";
import { TaskFileName } from "@/features/tasks/files/components/TaskFileName";
import { cn } from "@/shared/lib/utils";
import { Button } from "@/shared/ui/button";
import { DropdownMenu, DropdownMenuContent, DropdownMenuGroup, DropdownMenuItem, DropdownMenuTrigger } from "@/shared/ui/dropdown-menu";

export type TaskFileAction =
  | { type: "rename" | "move" | "delete"; nodeId: string }
  | { type: "history"; nodeId: string; anchor: HTMLElement | null };

export function TaskFileNodeIcon({ node, expanded = false }: { node: TaskFileNode; expanded?: boolean }) {
  const Icon = getTaskFileNodeIcon(node, expanded);
  return <Icon aria-hidden="true" size={15} />;
}

export function TaskFileNodeMenu({ node, onAction, className = "", tabIndex, canDelete = false, canEdit = true, taskId = "" }: {
  taskId?: string;
  node: TaskFileNode;
  onAction: (action: TaskFileAction) => void;
  className?: string;
  tabIndex?: number;
  canDelete?: boolean;
  canEdit?: boolean;
}) {
  const ui = useGlobalUi();
  const d = useDetailCopy();
  const favorite = useFileFavorite(taskId, node);
  const triggerRef = React.useRef<HTMLButtonElement>(null);
  const canHistory = canViewTaskFileHistory(node);
  const canRemove = canEdit && canDelete;
  if (!favorite.available && !canHistory && !canEdit && !canRemove) return null;
  return <DropdownMenu>
    <DropdownMenuTrigger
      aria-label={ui("{0}的更多操作", {0: node.name})}
      className={cn("task-file-explorer-more", className)}
      onClick={(event) => event.stopPropagation()}
      onPointerDown={(event) => event.stopPropagation()}
      onKeyDown={(event) => { if (event.key !== "Tab") event.stopPropagation(); }}
      onKeyUp={(event) => { if (event.key !== "Tab") event.stopPropagation(); }}
      ref={triggerRef}
      render={<Button size="icon-sm" variant="ghost" />}
      tabIndex={tabIndex}
    >
      <MoreHorizontal aria-hidden="true" />
    </DropdownMenuTrigger>
    <DropdownMenuContent align="end" className="task-workspace-row-menu" sideOffset={4} onClick={(event) => event.stopPropagation()}>
      <DropdownMenuGroup>
        {favorite.available && <DropdownMenuItem onClick={favorite.toggle}><Bookmark aria-hidden="true" size={15} />{favorite.label}</DropdownMenuItem>}
        {canEdit && <DropdownMenuItem onClick={() => onAction({ type: "rename", nodeId: node.id })}><Pencil aria-hidden="true" size={15} />{d('rename')}</DropdownMenuItem>}
        {canEdit && <DropdownMenuItem onClick={() => onAction({ type: "move", nodeId: node.id })}><MoveRight aria-hidden="true" size={15} />{ui("移动到")}</DropdownMenuItem>}
        {canHistory && <DropdownMenuItem onClick={() => onAction({ type: "history", nodeId: node.id, anchor: triggerRef.current })}><History aria-hidden="true" size={15} />{ui("查看版本记录")}</DropdownMenuItem>}
        {canRemove && <DropdownMenuItem onClick={() => onAction({ type: "delete", nodeId: node.id })} variant="destructive"><Trash2 aria-hidden="true" size={15} />{ui("删除")}</DropdownMenuItem>}
      </DropdownMenuGroup>
    </DropdownMenuContent>
  </DropdownMenu>;
}

export function TaskFileTree({ expandedIds, nodes, onAction, onExpandedChange, onSelect, selectedId, browser = false, displayName: formatName, allNodes = nodes, canDelete, canEdit = true, taskId, sort = "name" }: {
  taskId?: string;
  expandedIds: Set<string>;
  nodes: TaskFileNode[];
  onAction: (action: TaskFileAction) => void;
  onExpandedChange: (ids: Set<string>) => void;
  onSelect: (id: string, trigger?: HTMLElement) => void;
  selectedId: string | null;
  browser?: boolean;
  displayName?: (name: string) => string;
  allNodes?: TaskFileNode[];
  canDelete?: (nodeId: string, policy?: FolderDeletePolicy) => boolean;
  canEdit?: boolean;
  sort?: TaskFileSort;
}) {
  const ui = useGlobalUi();
  const { locale } = useI18n();
  const timeZone = useTeamTimeZone();
  const mock = useMockText();
  const itemRefs = React.useRef(new Map<string, HTMLDivElement>());
  const visible = nodes.filter((node) => !node.archived);
  const childrenByParent = new Map<string | null, TaskFileNode[]>();
  for (const node of sortTaskFileNodes(visible, sort, locale, formatName ?? mock.text)) {
    const siblings = childrenByParent.get(node.parentId) ?? [];
    siblings.push(node);
    childrenByParent.set(node.parentId, siblings);
  }
  const toggleFolder = (id: string) => {
    const next = new Set(expandedIds);
    if (next.has(id)) next.delete(id);
    else next.add(id);
    onExpandedChange(next);
  };

  const renderNode = (node: TaskFileNode): React.ReactElement => {
    const children = childrenByParent.get(node.id) ?? [];
    const displayName = (formatName ?? mock.text)(node.name);
    const childCount = allNodes.filter(child => child.parentId === node.id && !child.archived).length;
    const name = <TaskFileName className="task-file-explorer-name" name={displayName} />;
    const count = node.kind === "folder" && childCount > 0 && (browser || children.length > 0) && (
      <small aria-label={ui("{0} 项", { 0: childCount })}>{childCount}</small>
    );
    return <TreeItem
      className={({ isSelected }) => cn("task-file-explorer-row", (isSelected || browser && node.id === selectedId) && "active")}
      data-node-id={node.id}
      data-node-kind={node.kind}
      data-file-id={browser ? node.id : undefined}
      hasChildItems={node.kind === "folder"}
      id={node.id}
      key={node.id}
      ref={element => { if (element) itemRefs.current.set(node.id, element); else itemRefs.current.delete(node.id); }}
      onAction={browser ? () => {
        if (node.kind === "folder") toggleFolder(node.id);
        else onSelect(node.id, itemRefs.current.get(node.id));
      } : undefined}
      onPress={(event) => {
        if (browser) return;
        if (node.kind === "folder") toggleFolder(node.id);
        // Press also opens the current file again after returning to the
        // narrow-screen tree, even when its selection has not changed.
        else onSelect(node.id, event.target as HTMLElement);
      }}
      textValue={displayName}
    >
      <TreeItemContent>{({ isExpanded, isFocused }) => <>
        {node.kind === "folder" ? <AriaButton
          aria-label={isExpanded ? ui("收起{0}", {0: displayName}) : ui("展开{0}", {0: displayName})}
          className="task-file-explorer-chevron"
          preventFocusOnPress
          slot="chevron"
        >{isExpanded ? <ChevronDown aria-hidden="true" size={13} /> : <ChevronRight aria-hidden="true" size={13} />}</AriaButton> : <span aria-hidden="true" className="task-file-explorer-chevron" />}
        {browser ? node.kind === "file" && <span className="task-file-browser-thumbnail"><TaskFileThumbnail file={node} /></span> : <TaskFileGlyph compact expanded={isExpanded} node={node} />}
        {browser ? <>
          <span className="task-file-browser-row-label">{name}{count}</span>
          <small className="task-file-folder-size">
            {node.kind === "file" && formatFileSize(node.sizeBytes, { fallback: node.sizeLabel })}
          </small>
          <small className="task-file-folder-updated">{formatDisplayDateTime(node.updatedAt, { locale, timeZone })}</small>
        </> : <>{name}{count}</>}
        <TaskFileNodeMenu canDelete={canDelete?.(node.id)} canEdit={canEdit} node={node} taskId={taskId} onAction={onAction} tabIndex={isFocused ? 0 : -1} />
      </>}</TreeItemContent>
      {children.map(renderNode)}
    </TreeItem>;
  };

  return <Tree
    aria-label={ui("任务文件结构")}
    className={cn("task-file-explorer-tree", browser && "task-file-browser-items")}
    disallowEmptySelection={!browser}
    expandedKeys={expandedIds}
    keyboardNavigationBehavior="tab"
    onExpandedChange={(keys) => onExpandedChange(new Set([...keys].map(String)))}
    onSelectionChange={(keys) => {
      if (browser) return;
      if (keys === "all") return;
      const key = keys.values().next().value;
      // Arrow navigation may focus a folder without replacing the open file.
      if (key !== undefined && visible.some((node) => node.id === String(key) && node.kind === "file")) onSelect(String(key));
    }}
    selectedKeys={!browser && selectedId ? [selectedId] : []}
    selectionBehavior="replace"
    selectionMode={browser ? "none" : "single"}
  >{(childrenByParent.get(null) ?? []).map(renderNode)}</Tree>;
}
