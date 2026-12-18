import assert from "node:assert/strict";
import test from "node:test";
import { buildTaskListProjection, buildTaskScopeCounts } from "../src/features/tasks/lib/task-list-projection.ts";
import { buildTaskListHierarchy } from "../src/features/tasks/lib/task-list-hierarchy.ts";
import type { TaskListFilters } from "../src/features/tasks/components/task-list-filters.ts";
import type { TaskNode } from "../src/shared/model/task-model.ts";

const filters: TaskListFilters = { owner: "all", status: "all", tag: "all", scope: "all" };
function task(id: string, name: string, patch: Partial<TaskNode> = {}): TaskNode {
  return { id, name, kind: "task", parentId: null, teamId: "team", updatedAt: "2026-12-17", ownerId: "me", status: "进行中", ...patch };
}
const parent = task("root", "迭代");
const target = task("target", "授权管理", { status: "已完成", parentTaskId: "root", ownerId: "other", participantIds: ["me"], labels: ["研发"] });
const title = task("title", "型号 #1520");
const goal = task("goal", "数量", { goal: "交付 152 个" });
const nodes = [parent, title, goal, target, target];
const numbers = new Map([["root", 1], ["title", 1520], ["target", 152], ["hidden", 99]]);
const displayTitle = (t: TaskNode) => t.id === "title" ? "Model #152" : t.name;
const project = (query: string, patch: Partial<TaskListFilters> = {}) =>
  buildTaskListProjection(nodes, query, { ...filters, ...patch }, [], "me", displayTitle, undefined, numbers);

test("#编号精确匹配，排除编号前缀、标题文本、无权查看和未分配编号的任务", () => {
  assert.deepEqual(project("  #152  ").visibleTasks, [target]);
  assert.deepEqual(project("#15").visibleTasks, []);
  assert.deepEqual(project("#99").visibleTasks, []);
  assert.deepEqual(buildTaskListProjection(nodes, "#152", filters, [], "me", displayTitle).visibleTasks, []);
  assert.deepEqual(project("Model #152").visibleTasks, [title]);
  assert.deepEqual(project("#").visibleTasks, [title]);
});

test("纯数字优先同号任务，标题和目标数字保留匹配，层级优先同号分支且保留真实父节点", () => {
  const result = project("152");
  assert.equal(result.visibleTasks[0], target);
  assert.deepEqual(new Set(result.visibleTasks), new Set([target, title, goal]));
  assert.equal(result.visibleTasks.length, 3);
  assert.equal(result.statusCounts.all, 3);
  const tree = buildTaskListHierarchy(result.allTasks, result.visibleTasks, { numberMatchId: result.numberMatchId });
  assert.equal(tree.roots[0].task.id, parent.id);
  assert.equal(tree.roots[0].matches, false);
  assert.deepEqual(tree.ancestorsByTaskId.get(target.id), [parent.id]);
  assert.equal(tree.matchingTaskIds[0], target.id);
});

test("编号命中仍按范围、标签和状态筛选，计数和列表使用同一语义", () => {
  assert.deepEqual(project("#152", { scope: "owned" }).visibleTasks, []);
  assert.deepEqual(project("#152", { tags: ["产品"] }).visibleTasks, []);
  const hidden = project("#152", { statuses: ["进行中"] });
  assert.deepEqual(hidden.visibleTasks, []);
  assert.equal(hidden.statusCounts.byStatus["已完成"], 1);
  assert.equal(hidden.numberMatchId, undefined);
  assert.deepEqual(buildTaskScopeCounts(nodes, "#152", filters, [], "me", displayTitle, undefined, numbers),
    { all: 1, owned: 0, participating: 1 });
  assert.deepEqual(project("152", { scope: "owned" }).visibleTasks.map(t => t.id).sort(), ["goal", "title"]);
});
