import { taskMatchesListFilters, type TaskListFilters } from "@/features/tasks/components/task-list-filters.ts";
import { normalizeTaskStatus, type TagDefinition, type TaskNode, type WorkspaceNode } from "@/shared/model/task-model.ts";

import { compareTaskUpdates } from "@/features/tasks/lib/task-list-presentation.ts";
import { taskBoardStatusOrder } from "@/features/tasks/lib/task-board.ts";

import { taskListStatusRank } from "@/features/tasks/lib/task-list-sort";

export type TaskListProjection = {
  allTasks: TaskNode[];
  visibleTasks: TaskNode[];
  numberMatchId?: string;
  tagFacets: Array<{ tag: TagDefinition; count: number }>;
  allTagsCount: number;
  untaggedCount?: number;
  statuses: TaskNode["status"][];
  statusCounts: { all: number; byStatus: Partial<Record<TaskNode["status"], number>> };
};

export type TaskScopeCounts = { all: number; owned: number; participating: number };

export type PersonalTaskTagGroup = {
  key: string;
  label: string;
  tasks: TaskNode[];
};

/** 个人索引既保留正式负责人的任务，也保留本人创建但尚未分配负责人的恢复入口。 */
export function isTaskInPersonalIndex(task: TaskNode, currentUserId: string): boolean {
  if (!currentUserId.trim()) return false;
  return task.ownerId === currentUserId || (!task.ownerId && task.createdBy === currentUserId);
}

/** 有标签筛选时按首个命中标签展示，否则按首个已有标签；不改变任务数据。 */
export function buildPersonalTaskTagGroups(
  visibleTasks: TaskNode[],
  tagDefinitions: TagDefinition[],
  selectedTags: string[] = [],
): PersonalTaskTagGroup[] {
  const selectedTagNames = new Set(selectedTags.filter((name) => name.trim().length > 0));
  const tagsByName = new Map<string, TagDefinition>();
  for (const tag of tagDefinitions) {
    if (!tagsByName.has(tag.name)) tagsByName.set(tag.name, tag);
  }
  const groups = new Map<string, PersonalTaskTagGroup>();
  const seenTaskIds = new Set<string>();
  for (const task of visibleTasks) {
    if (seenTaskIds.has(task.id)) continue;
    seenTaskIds.add(task.id);
    const labels = task.labels?.filter((name) => name.trim().length > 0) ?? [];
    const label = selectedTagNames.size > 0
      ? labels.find((name) => selectedTagNames.has(name)) ?? labels[0]
      : labels[0];
    const tag = label === undefined ? undefined : tagsByName.get(label);
    const key = label === undefined ? "untagged" : tag ? `tag:${tag.id}` : `label:${label}`;
    let group = groups.get(key);
    if (!group) {
      group = { key, label: label ?? "未打标签", tasks: [] };
      groups.set(key, group);
    }
    group.tasks.push(task);
  }

  const ordered: PersonalTaskTagGroup[] = [];
  for (const tag of tagDefinitions) {
    const key = `tag:${tag.id}`;
    const group = groups.get(key);
    if (group) {
      ordered.push(group);
      groups.delete(key);
    }
  }
  const untagged = groups.get("untagged");
  groups.delete("untagged");
  ordered.push(...[...groups.values()].sort((a, b) => a.label.localeCompare(b.label, "zh-CN") || a.key.localeCompare(b.key)));
  if (untagged) ordered.push(untagged);
  return ordered;
}

/** 标签是可重叠的筛选入口，不是任务归属；数量先于标签筛选计算。 */
export function buildTaskListProjection(
  nodes: WorkspaceNode[],
  query: string,
  filters: TaskListFilters,
  tagDefinitions: TagDefinition[],
  currentUserId = filters.owner,
  displayName?: (task: TaskNode) => string,
  timeZone?: string,
  taskNumbers?: ReadonlyMap<string, number>,
): TaskListProjection {
  const tasksById = new Map<string, TaskNode>();
  for (const node of nodes) {
    if (node.kind === "task" && !tasksById.has(node.id)) tasksById.set(node.id, node);
  }
  const allTasks = [...tasksById.values()];
  const now = new Date();
  const keyword = query.trim().toLocaleLowerCase();
  const digits = /^#?(\d+)$/.exec(keyword)?.[1];
  const numberedTask = digits && taskNumbers
    ? allTasks.find(task => String(taskNumbers.get(task.id)) === digits)
    : undefined;
  const candidates = digits && keyword.startsWith("#") ? (numberedTask ? [numberedTask] : []) : allTasks;
  const queryFor = (task: TaskNode) => {
    if (task === numberedTask || (digits && task.goal?.includes(digits))) return "";
    return displayName?.(task).toLocaleLowerCase().includes(keyword) ? "" : query;
  };
  const scopeFilters = { ...filters, tag: "all", tags: [], tagIds: [], includeUntagged: false };
  const scopedTasks = candidates.filter((task) => taskMatchesListFilters(task, queryFor(task), scopeFilters, currentUserId, now, timeZone, tagDefinitions));
  const visibleTasks = scopedTasks
    .filter((task) => taskMatchesListFilters(task, queryFor(task), filters, currentUserId, now, timeZone, tagDefinitions))
    .sort((a, b) => Number(b === numberedTask) - Number(a === numberedTask)
      || taskListStatusRank(a.status) - taskListStatusRank(b.status)
      || compareTaskUpdates(a, b, filters.sort === "created"));
  const presentStatuses = new Set(allTasks.map((task) => task.status));
  // Status counts describe the available choices, before applying this dimension.
  const statusFilters: TaskListFilters = { ...filters, status: "all", statuses: [], completion: "all" };
  const statusTasks = candidates.filter((task) => taskMatchesListFilters(task, queryFor(task), statusFilters, currentUserId, now, timeZone, tagDefinitions));
  const byStatus: TaskListProjection["statusCounts"]["byStatus"] = {};
  for (const task of statusTasks) {
    const status = normalizeTaskStatus(task.status);
    byStatus[status] = (byStatus[status] ?? 0) + 1;
  }

  return {
    allTasks,
    visibleTasks,
    numberMatchId: visibleTasks[0] === numberedTask ? numberedTask?.id : undefined,
    tagFacets: tagDefinitions.map((tag) => ({ tag, count: scopedTasks.filter((task) => task.labels?.includes(tag.name)).length })),
    allTagsCount: scopedTasks.length,
    untaggedCount: scopedTasks.filter((task) => !task.labels?.some((label) => label.trim().length > 0)).length,
    statuses: taskBoardStatusOrder.filter((status) => presentStatuses.has(status)),
    statusCounts: { all: statusTasks.length, byStatus },
  };
}

/** 范围胶囊沿用当前查询和其他筛选，只替换本人关系范围。 */
export function buildTaskScopeCounts(
  nodes: WorkspaceNode[],
  query: string,
  filters: TaskListFilters,
  tagDefinitions: TagDefinition[],
  currentUserId: string,
  displayName?: (task: TaskNode) => string,
  timeZone?: string,
  taskNumbers?: ReadonlyMap<string, number>,
): TaskScopeCounts {
  const count = (scope: "all" | "owned" | "participating") => buildTaskListProjection(
    nodes,
    query,
    { ...filters, scope },
    tagDefinitions,
    currentUserId,
    displayName,
    timeZone,
    taskNumbers,
  ).visibleTasks.length;
  const all = count("all");
  if (!currentUserId.trim()) return { all, owned: 0, participating: 0 };
  return { all, owned: count("owned"), participating: count("participating") };
}
