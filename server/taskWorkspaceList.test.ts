import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { register } from "node:module";
import test from "node:test";
import React, { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { I18nProvider } from "../src/shared/i18n/I18nProvider.tsx";
import type { TaskNode } from "../src/shared/model/task-model.ts";
import type { TaskWorkspaceListProps } from "../src/features/tasks/components/TaskWorkspaceList.tsx";
import type { TaskListProjection } from "../src/features/tasks/lib/task-list-projection.ts";
import { clearedTaskListConditions, type TaskListFilters } from "../src/features/tasks/components/task-list-filters.ts";

(globalThis as typeof globalThis & { React: typeof React }).React = React;
register(`data:text/javascript,${encodeURIComponent(`
  export async function load(url, context, nextLoad) {
    if (url.endsWith(".css")) return { format: "module", source: "", shortCircuit: true };
    return nextLoad(url, context);
  }
`)}`, import.meta.url);

const task = (id: string, patch: Partial<TaskNode> = {}): TaskNode => ({
  id, kind: "task", name: `任务 ${id}`, parentId: "root", updatedAt: "今天 09:20", ownerId: "me", status: "进行中", ...patch,
});
const tags = [{ id: "a", name: "制作", icon: "tag" as const, color: "blue" as const }];
const tasks = [task("first", { goal: "不应挤进左侧的长目标", plannedEndOn: "2026-09-10", labels: ["制作"] }), task("second", { plannedStartOn: "2026-09-01" })];
const projection: TaskListProjection = { allTasks: tasks, visibleTasks: tasks, tagFacets: [{ tag: tags[0], count: 1 }], allTagsCount: 2, statuses: ["进行中"], statusCounts: { all: 2, byStatus: { "进行中": 2 } } };
const baseProps = {
  currentUserId: "me",
  filters: { owner: "me", status: "all", tag: "all" } as TaskListFilters,
  members: [{ id: "me", name: "当前成员", email: "me@example.com", role: "成员" }],
  onCreateTask: () => undefined,
  onFiltersChange: () => undefined,
  onManageTags: () => undefined,
  onDeleteTask: () => undefined,
  onTaskStatusChange: () => undefined,
  onTaskSelect: () => undefined,
  onQueryChange: () => undefined,
  onQuickCreateTask: undefined as TaskWorkspaceListProps["onQuickCreateTask"],
  onShowWorkbench: () => undefined,
  showingWorkbench: false,
  query: "",
  selectedTaskId: "first" as string | null,
  projection,
  scopeCounts: { all: 4, owned: 2, participating: 1 },
};

async function renderList(patch: Partial<typeof baseProps> = {}, initialLocale: "zh-CN" | "en" = "zh-CN") {
  assert.ok(existsSync(new URL("../src/features/tasks/components/TaskWorkspaceList.tsx", import.meta.url)), "应提供两栏工作区的紧凑任务列表");
  const { TaskWorkspaceList } = await import(new URL("../src/features/tasks/components/TaskWorkspaceList.tsx", import.meta.url).href);
  const list = createElement(TaskWorkspaceList, { ...baseProps, ...patch });
  return renderToStaticMarkup(createElement(I18nProvider, { initialLocale, children: list }));
}

test("空工作区的新建按钮与工具栏共用列表输入行，筛选无结果时保留清除条件", async () => {
  const emptyProjection = { ...projection, visibleTasks: [] };
  const empty = { projection: { ...emptyProjection, allTasks: [] } };
  const create = { onQuickCreateTask: async () => undefined };
  const html = await renderList({ ...empty, ...create });
  const emptyState = html.slice(html.indexOf('class="task-workspace-list-empty"'));
  const toolbarTarget = html.match(/<button[^>]*aria-controls="([^"]+)"[^>]*class="[^"]*task-workspace-new-task/)?.[1];
  const emptyTarget = emptyState.match(/<button[^>]*aria-controls="([^"]+)"/)?.[1];
  assert.ok(toolbarTarget, "工具栏应指向列表输入行");
  assert.equal(emptyTarget, toolbarTarget, "空状态按钮应指向同一个列表输入行");
  assert.equal((html.match(/class="task-inline-create"/g) ?? []).length, 1);

  const readOnly = await renderList(empty);
  assert.doesNotMatch(readOnly, /aria-label="新建任务"|class="task-inline-create"/);
  const filtered = await renderList({ ...create, projection: emptyProjection, query: "没有匹配" });
  assert.match(filtered, /class="task-workspace-list-empty"[\s\S]*?查看全部任务/);
  assert.equal((filtered.match(/aria-label="新建任务"/g) ?? []).length, 1);
});

test("截止日期均有日历图标且仅逾期用系统红色，无日期文案对齐图标", async () => {
  const items = [
    task("overdue", { plannedEndOn: "2000-11-09" }),
    task("blocked", { plannedEndOn: "2000-11-09", status: "已阻塞" }),
    task("legacy-date", { dueAt: "2000-11-09" }),
    task("completed", { plannedEndOn: "2000-11-09", status: "已完成" }),
    task("cancelled", { plannedEndOn: "2000-11-09", status: "已取消" }),
    task("future", { plannedEndOn: "2099-11-09" }),
    task("legacy-label", { dueAt: "11 月 9 日" }),
    task("no-date"),
  ];
  const props = { projection: { ...projection, allTasks: items, visibleTasks: items } };
  const openButton = (html: string, id: string) => html.match(new RegExp(`<button[^>]*data-task-id="${id}"[^>]*>[\\s\\S]*?<\\/button>`))?.[0] ?? "";
  for (const listView of ["flat", "hierarchy"] as const) {
    const html = await renderList({ ...props, filters: { ...baseProps.filters, listView } }, "zh-CN");
    for (const id of ["overdue", "blocked", "legacy-date"]) {
      const button = openButton(html, id);
      assert.match(button, /<span(?=[^>]*class="task-list-row-deadline-icon")(?=[^>]*data-overdue="true")[^>]*>/);
      assert.match(button, /<svg[^>]*width="14"[^>]*height="14"/);
      const visibleText = button.replace(/<span class="sr-only"[^>]*>[\s\S]*?<\/span>/g, "").replace(/<[^>]+>/g, "");
      assert.doesNotMatch(visibleText, /逾期/);
      assert.doesNotMatch(button, /<button[^>]*>[\s\S]*?<button/, "图标不增加嵌套按钮");
      assert.match(html, new RegExp(`id="task-row-description-${id}"[^>]*>[^<]*逾期[^<]*2000年11月9日`));
    }
    for (const id of ["completed", "cancelled", "future", "legacy-label", "no-date"]) {
      assert.doesNotMatch(openButton(html, id), /逾期|data-overdue/);
    }
    for (const id of ["completed", "cancelled", "future", "legacy-label"]) {
      assert.match(openButton(html, id), /class="task-list-row-deadline-icon"/);
    }
    assert.doesNotMatch(openButton(html, "no-date"), /class="task-list-row-deadline-icon"/);
    assert.match(openButton(html, "overdue"), /<time[^>]*class="task-list-row-deadline"[^>]*>2000年11月9日<\/time>/);
    const english = await renderList({ ...props, filters: { ...baseProps.filters, listView } }, "en");
    assert.match(openButton(english, "overdue"), /days overdue/);
    assert.doesNotMatch(openButton(english, "overdue"), /逾期/);
    assert.match(openButton(english, "overdue"), /<time[^>]*class="task-list-row-deadline"[^>]*>Due Nov 9, 2000<\/time>/);
    assert.match(openButton(html, "no-date"), /class="task-list-row-deadline-slot" data-unscheduled="true"/);
  }
});
test("层级与平铺在负责人前展示一致的截止日期或无日期提示", async () => {
  const items = [
    task("scheduled", { plannedEndOn: "2099-09-10", dueAt: "9 月 1 日", status: "已完成" }),
    task("legacy", { dueAt: "9 月 12 日", status: "已取消" }),
    task("unscheduled"),
  ];
  const props = { projection: { ...projection, allTasks: items, visibleTasks: items } };
  for (const listView of ["flat", "hierarchy"] as const) {
    const patch = { ...props, filters: { ...baseProps.filters, listView } };
    const html = await renderList(patch, "zh-CN");
    assert.match(html, /<time[^>]*dateTime="2099-09-10"[^>]*>2099年9月10日<\/time>/);
    assert.match(html, /class="task-list-row-deadline"[^>]*>9月12日<\/span>/);
    assert.match(html, /class="task-list-row-deadline"[^>]*>不设截止时间<\/span>/);
    assert.match(html, /id="task-row-description-unscheduled"[^>]*>[^<]*不设截止时间/);
    assert.match(html, /class="task-list-row-deadline"[\s\S]*?class="task-list-row-meta"/);
    assert.doesNotMatch(html, />9月1日</);
    const english = await renderList(patch, "en");
    assert.match(english, />Due Sep 10, 2099<\/time>/);
    assert.match(english, /class="task-list-row-deadline"[^>]*>No due date<\/span>/);
  }
});

test("明确筛选本人负责时省略重复负责人，其余条件显示负责人", async () => {
  const html = await renderList({ filters: { ...baseProps.filters, ownerIsMe: true } });
  assert.match(html, />任务<\/h1>/);
  assert.match(html, /<h1 class="sr-only" id="task-workspace-list-heading"/);
  assert.doesNotMatch(html, /task-list-titlebar|aria-label="新建任务"/);
  assert.doesNotMatch(html, /aria-label="展开搜索任务"/);
  assert.match(html, /aria-label="搜索任务列表"/);
  assert.doesNotMatch(html, />推荐<\/button>/);
  assert.match(html, /进行中/);
  assert.doesNotMatch(html, /负责人：当前成员/);
  assert.match(html, /aria-label="状态：进行中"/);
  assert.match(html, /<time[^>]*class="task-list-row-deadline"[^>]*dateTime="2026-09-10"/i);
  assert.doesNotMatch(html, /任务标签|task-list-row-secondary|task-status-badge/);
  assert.match(html, /任务 first的更多操作/);
  assert.equal((html.match(/data-task-id="first"/g) ?? []).length, 1);
  assert.doesNotMatch(html, /task-workspace-tag-group|不应挤进左侧的长目标/);
  assert.match(html, /<div class="task-workspace-row" aria-current="page">(?:(?!<\/li>)[\s\S])*?<button[^>]*data-task-id="first"/);
  for (const condition of [{}, { participantIsMe: true }, { ownerIsMe: true, ownerIds: ["other"] }, { ownerIsMe: true, includeUnassigned: true }]) {
    const teamHtml = await renderList({ filters: { ...baseProps.filters, ...condition } });
    assert.match(teamHtml, /负责人：当前成员/);
    assert.match(teamHtml, /class="person-avatar /);
    assert.match(teamHtml, /data-person-preview-trigger="avatar"/);
    assert.doesNotMatch(teamHtml.match(/<button[^>]*data-task-id="first"[^>]*>[\s\S]*?<\/button>/)?.[0] ?? "", /person-avatar/, "人员卡片入口独立于打开任务按钮");
    assert.match(teamHtml, /<time[^>]*class="task-list-row-deadline"[^>]*dateTime="2026-09-10"/i);
  }
});
test("切换排序时更新读屏描述，无截止日期时不显示时间列", async t => {
  t.mock.timers.enable({ apis: ["Date"], now: Date.parse("2026-12-24T10:00:00Z") });
  const item = task("timed", { updatedAt: "2026-12-24T08:00:00Z", createdAt: "2026-12-24T05:00:00Z" });
  const patch = { projection: { ...projection, allTasks: [item], visibleTasks: [item] } };
  for (const [sort, description] of [["recent", "最后更新: 2小时前"], ["created", "创建时间: 5小时前"]] as const) {
    const html = await renderList({ ...patch, filters: { ...baseProps.filters, sort } });
    const label = html.match(/<span class="sr-only" id="task-row-description-timed">([^<]*)<\/span>/)?.[1];
    assert.ok(label?.includes(description), label);
    assert.doesNotMatch(html.replace(/<span class="sr-only"[^>]*>[^<]*<\/span>/g, ""), /<time\b|最后更新:|创建时间:/);
  }
});
test("任务标签不占据任务行，但仍可作为筛选条件", async () => {
  const item = task("multi", { labels: ["制作", "发布", "制作", "审核", "沟通"] });
  const html = await renderList({ filters: { ...baseProps.filters, tags: ["制作"] }, projection: { ...projection, allTasks: [item], visibleTasks: [item] } });
  const row = html.match(/<li class="task-workspace-row-entry"[\s\S]*?<\/li>/)?.[0] ?? "";
  assert.ok(row.includes('data-task-id="multi"'));
  assert.doesNotMatch(row, /制作|发布|审核|沟通|ad-tag-badge/);
  assert.match(html, /aria-label="筛选任务 \(1\)"/);
  assert.match(html, /class="task-filter-count">1<\/span>/);
  assert.doesNotMatch(html, /已选筛选条件|清除标签筛选：制作/);
  assert.equal((html.match(/data-task-id="multi"/g) ?? []).length, 1);
});
test("未分配任务明确显示空缺，不把拟负责人当成正式负责人", async () => {
  const item = task("unassigned", { ownerId: "", proposedOwnerId: "me", createdBy: "me", updatedAt: "导入时" });
  const html = await renderList({ filters: { ...baseProps.filters, view: "all" }, projection: { ...projection, allTasks: [item], visibleTasks: [item] } });
  assert.match(html, /负责人：暂不分配/);
  assert.doesNotMatch(html, /负责人：当前成员/);
  assert.match(html, /最后更新: 时间未知/);
  assert.doesNotMatch(html, /<time\b|>—<\/time>/);
});
test("推荐页不错误高亮某个任务，空筛选保留恢复入口", async () => {
  const html = await renderList({ showingWorkbench: true });
  assert.doesNotMatch(html.match(/<button[^>]*data-task-id="first"[^>]*>/)?.[0] ?? "", /aria-current/);
  const empty = await renderList({ query: "不匹配", projection: { ...projection, visibleTasks: [] } });
  assert.match(empty, /没有匹配的任务/);
  assert.match(empty, />查看全部任务<\/button>/);
});

test("任务列表取消置顶分区和行级入口，每个任务仍只出现一次", async () => {
  const html = await renderList();
  assert.doesNotMatch(html, /task-workspace-pinned|task-workspace-row-pin|取消置顶/);
  assert.equal((html.match(/data-task-id="first"/g) ?? []).length, 1);
  assert.equal((html.match(/data-task-id="second"/g) ?? []).length, 1);
});

test("搜索、列表与层级切换、新建同时位于主列表工具栏", async () => {
  const html = await renderList({ onQuickCreateTask: async () => {} }, "en");
  const toolbar = html.slice(html.indexOf('class="task-workspace-list-toolbar"'), html.indexOf('class="task-workspace-list-scroll"'));
  assert.match(toolbar, /role="search"/);
  assert.match(toolbar, /aria-label="Hierarchy view"/);
  assert.match(toolbar, /aria-label="List view"/);
  assert.match(toolbar, /aria-label="New task"/);
});

test("任务搜索提示在空框中常显，搜索框与右侧筛选、排序操作分开", async () => {
  const html = await renderList();
  const searchStart = html.indexOf('class="task-search-field"');
  const toolbarStart = html.indexOf('class="task-list-results-toolbar"');
  const filterStart = html.indexOf('aria-label="筛选任务"');
  const sortStart = html.indexOf('aria-label="任务排序: 最近更新"');
  assert.ok(searchStart >= 0 && toolbarStart > searchStart);
  assert.ok(filterStart > toolbarStart && sortStart > filterStart);
  const search = html.slice(searchStart, toolbarStart);
  assert.match(search, /aria-label="搜索任务列表"/);
  assert.doesNotMatch(search, /aria-label="清除搜索"/);
  assert.match(search, /class="[^"]*task-workspace-search/);
  assert.match(search, /type="search"/);
  assert.match(search, /autocomplete="off"/i);
  assert.match(search, /placeholder="搜索"/);
  assert.doesNotMatch(search, /task-scope-switch|我负责的|我参与的|任务范围/);
  const selected = await renderList({ filters: { ...baseProps.filters, scope: "owned" }, query: "发布" });
  assert.doesNotMatch(selected, /aria-label="任务范围：我负责的"/);
  assert.match(selected, /value="发布"/);
  assert.match(selected, /aria-label="清除搜索"/);
});

test("列表工具栏提供筛选与排序，侧栏状态不重复计入筛选角标", async () => {
  const html = await renderList();
  assert.match(html, /aria-label="筛选任务"/);
  assert.match(html, /aria-label="任务排序: 最近更新"/);
  assert.doesNotMatch(html, /task-list-views|task-list-view-count|task-list-status-filters|筛选状态|task-filter-count/);
  const selected = await renderList({ filters: { ...baseProps.filters, statuses: ["已阻塞"], tags: ["制作"], deadline: { preset: "today" }, sort: "created" } });
  assert.match(selected, /aria-label="任务排序: 最新创建"/);
  assert.match(selected, /aria-label="筛选任务 \(2\)"/);
  assert.match(selected, /class="task-filter-count">2<\/span>/);
  assert.doesNotMatch(selected, /已选筛选条件|清除标签筛选|筛选状态/);
});

const memberFilters: TaskListFilters = {
  ...baseProps.filters, ownerIds: ["me"], participantIds: ["former"], includeUnknownCreator: true, deadline: { preset: "today" },
};

test("收起筛选器时统计负责人、不可用参与者和截止日期，不展示条件栏", async () => {
  const html = await renderList({ filters: memberFilters });
  assert.match(html, /aria-label="筛选任务 \(3\)"/);
  assert.match(html, /class="task-filter-count">3<\/span>/);
  assert.doesNotMatch(html, /标题与目标|已选筛选条件|task-filter-condition-chip|清除全部筛选/);
});

test("展开筛选后保留可清除的不可用成员，条件栏末尾的清除全部重置筛选", async () => {
  const { TaskListTools } = await import("../src/features/tasks/components/TaskListTools.tsx");
  const { TaskListFilterPanel } = await import("../src/features/tasks/components/TaskListFilterPanel.tsx");
  const { PopoverContent } = await import("../src/shared/ui/popover.tsx");
  const changes: TaskListFilters[] = [];
  let reset: (() => void) | undefined;
  function Capture() {
    const tools = TaskListTools({ ...baseProps, filters: memberFilters, touch: false, onFiltersChange: filters => changes.push(filters) });
    const filter = React.Children.toArray(tools.props.children).find(child => React.isValidElement(child) && child.type === TaskListFilterPanel);
    assert.ok(React.isValidElement<React.ComponentProps<typeof TaskListFilterPanel>>(filter));
    const menu = TaskListFilterPanel(filter.props);
    // 服务端渲染不挂载弹层，单独渲染其内容并保留真实的重置事件。
    const panel = React.Children.toArray(menu.props.children).find(child => React.isValidElement(child) && child.type === PopoverContent);
    assert.ok(React.isValidElement<{ children: React.ReactNode }>(panel));
    const selection = React.Children.toArray(panel.props.children).find(child =>
      React.isValidElement<{ role?: string }>(child) && child.props.role === "region");
    assert.ok(React.isValidElement<{ children: React.ReactNode }>(selection));
    const button = React.Children.toArray(selection.props.children).at(-1);
    assert.ok(React.isValidElement<{ onClick: () => void }>(button));
    reset = button.props.onClick;
    return createElement(React.Fragment, null, panel.props.children);
  }
  const html = renderToStaticMarkup(createElement(I18nProvider, { initialLocale: "zh-CN", children: createElement(Capture) }));
  assert.match(html, /class="task-filter-selection"[\s\S]*<button[^>]*task-filter-reset-all[^>]*>清除全部<\/button><\/div>$/);
  assert.equal(html.match(/task-filter-reset-all/g)?.length, 1);
  assert.doesNotMatch(html, /task-filter-menu-footer/);
  assert.equal(html.match(/class="task-filter-condition-chip"/g)?.length, 3);
  assert.match(html, /<button[^>]*aria-label="[^"]*不可用成员"[^>]*class="task-filter-chip-remove"/);
  assert.ok(reset);
  reset();
  assert.equal(changes.length, 1);
  assert.deepEqual(changes[0].ownerIds, []);
  assert.deepEqual(changes[0].participantIds, []);
  assert.equal(changes[0].deadline, undefined);
  assert.doesNotMatch(await renderList({ filters: changes[0] }), /task-filter-count/);
});

function taskIds(html: string) {
  return [...html.matchAll(/data-task-id="([^"]+)"/g)].map(match => match[1]);
}

async function renderWorkspace(nodes: TaskNode[], filters: TaskListFilters, query = "") {
  const { TaskWorkspace } = await import("../src/features/tasks/components/TaskWorkspace.tsx");
  const { WorkspaceNavigation } = await import("../src/app/workspace/components/WorkspaceNavigation.tsx");
  const noop = () => undefined;
  const props = { filters, nodes, query, tagDefinitions: tags };
  const sidebar = createElement(WorkspaceNavigation, {
    ...props, activeSection: "tasks", activeTeamId: "team", teams: [], theme: "light", userId: "me", userProfile: { name: "当前成员" },
    onOpenRecycleBin: noop, onOpenFavorites: noop, onConnectAi: noop, onCreateTask: noop, onOpenPersonalCenter: noop,
    onTeamChange: noop, toggleTheme: noop, onFiltersChange: noop, showDemoNotifications: false,
  });
  const list = createElement(TaskWorkspace, { ...baseProps, ...props, hidden: false, workbench: null });
  const render = (children: React.ReactNode) => renderToStaticMarkup(createElement(I18nProvider, { initialLocale: "zh-CN", children }));
  const nav = render(sidebar).match(/<nav\b[^>]*>[\s\S]*?<\/nav>/)?.[0] ?? "";
  const pressed = [...nav.matchAll(/<button[^>]*aria-pressed="true"[^>]*>[\s\S]*?<span>([^<]+)<\/span>/g)].map(match => match[1]);
  const html = render(list);
  return { html, pressed, ids: taskIds(html) };
}

test("普通列表默认展示团队全部，旧个人范围不再隐藏任务", async () => {
  const nodes = [
    task("owned", { name: "发布 A", participantIds: ["me"], labels: ["制作"] }),
    task("done", { name: "发布 B", status: "已完成", labels: ["制作"] }),
    task("participating", { name: "发布 C", ownerId: "other", participantIds: ["me"], labels: ["制作"] }),
    task("other", { name: "其他任务", ownerId: "other" }),
  ];
  for (const view of [undefined, "owned", "participating"] as const) {
    const { html, pressed, ids } = await renderWorkspace(nodes, { ...baseProps.filters, view });
    assert.deepEqual(pressed, ["全部任务", "全部状态"]);
    assert.deepEqual(ids.sort(), ["done", "other", "owned", "participating"]);
    assert.match(html, /aria-label="任务列表"/);
    assert.doesNotMatch(html, /task-list-view-count/);
    assert.match(html, /负责人：other/);
  }
  const filtered = await renderWorkspace(nodes, { ...baseProps.filters, view: "owned", statuses: ["进行中"], tags: ["制作"] }, "发布");
  assert.deepEqual(filtered.ids.sort(), ["owned", "participating"]);
  assert.deepEqual(filtered.pressed, ["全部任务", "进行中"]);
  assert.match(filtered.html, /aria-label="筛选任务 \(1\)"/);
});

test("工作区保留明确的参与人我与状态条件，清除后恢复全部", async () => {
  const nodes = [task("owned"), task("participating", { ownerId: "other", participantIds: ["me"] }), task("done", { ownerId: "other", participantIds: ["me"], status: "已完成" }), task("unassigned", { ownerId: "", createdBy: "me" })];
  const filters: TaskListFilters = { ...baseProps.filters, view: "owned", participantIsMe: true, completion: "open" };
  const selected = await renderWorkspace(nodes, filters);
  assert.deepEqual(selected.ids, ["participating"]);
  assert.deepEqual(selected.pressed, ["我参与的", "进行中"]);
  assert.doesNotMatch(selected.html, /task-filter-count/);
  const all = await renderWorkspace(nodes, { ...filters, ...clearedTaskListConditions });
  assert.deepEqual(all.ids.sort(), ["done", "owned", "participating", "unassigned"]);
  assert.deepEqual(all.pressed, ["全部任务", "全部状态"]);
  assert.match(all.html, /负责人：暂不分配/);
});

test("侧栏任务范围和状态可组合，列表结果同步且不重复计入高级筛选", async () => {
  const nodes = [task("owned"), task("participating", { ownerId: "other", participantIds: ["me"] }), task("done", { ownerId: "other", participantIds: ["me"], status: "已完成" })];
  for (const [scope, label, statuses, expected] of [
    ["all", "全部任务", [], ["done", "owned", "participating"]],
    ["owned", "我负责的", [], ["owned"]],
    ["participating", "我参与的", [], ["done", "participating"]],
    ["participating", "我参与的", ["进行中"], ["participating"]],
    ["participating", "我参与的", ["已完成"], ["done"]],
  ] as const) {
    const { html, ids, pressed } = await renderWorkspace(nodes, { ...baseProps.filters, scope, statuses: [...statuses] });
    assert.deepEqual(pressed, [label, statuses[0] ?? "全部状态"]);
    assert.deepEqual(ids.sort(), expected);
    assert.doesNotMatch(html, /task-filter-count|task-scope-switch|筛选状态/);
  }
});

test("任务列表搜索的清除区仅在有输入时出现，英文层级视图空框显示 Search", async () => {
  const empty = await renderList();
  assert.doesNotMatch(empty, /aria-label="清除搜索"/);
  const english = await renderList({ filters: { ...baseProps.filters, listView: "hierarchy" } }, "en");
  assert.match(english.split('class="task-list-results-toolbar"')[0], /placeholder="Search"/);
  const entered = await renderList({ query: "#152" }, "en");
  assert.ok(entered.includes('value="#152"'));
  assert.equal(entered.match(/aria-label="Clear search"/g)?.length, 1);
});

test("列表和层级复用任务编号，只有精确命中编号高亮", async () => {
  for (const listView of ["flat", "hierarchy"] as const) {
    const props = { taskNumbers: new Map([["first", 26], ["second", 29]]), filters: { ...baseProps.filters, listView },
      projection: { ...projection, numberMatchId: "first" }, query: "#26" };
    const html = await renderList(props);
    assert.match(html, /aria-label="复制任务编号 26"[^>]*data-matched="true"[^>]*>#26<\/button>/);
    assert.match(html, /aria-label="复制任务编号 29"[^>]*>#29<\/button>/);
    assert.equal(html.match(/data-matched="true"/g)?.length, 1);
  }
});
