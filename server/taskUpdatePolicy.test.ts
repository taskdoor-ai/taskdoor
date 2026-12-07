import assert from "node:assert/strict";
import test from "node:test";
import type { TaskFileNode, TaskNode, WorkspaceNode } from "../src/shared/model/task-model";
import { createCollaborationSnapshot, postCollaborationMessage, type CollaborationMessage } from "../src/features/tasks/lib/task-collaboration";
import { buildTaskListHierarchy } from "../src/features/tasks/lib/task-list-hierarchy";
import { publishTaskDiscussion } from "../src/features/tasks/lib/task-mention-publishing";
import { changeRecycledTasks, recycleTask } from "../src/features/tasks/lib/task-recycle-bin";
import { shouldTouchTaskForFileTreeChange } from "../src/features/tasks/lib/task-update-policy";
import { getTaskDeletionPreview } from "../src/features/tasks/lib/workspace-subtask-editing";
import { updateWorkspaceTaskStatus } from "../src/features/tasks/lib/workspace-task-updates";

function memoryStorage(seed: Record<string, string> = {}) {
  const store = new Map(Object.entries(seed));
  return {
    getItem: (key: string) => store.get(key) ?? null,
    setItem: (key: string, value: string) => { store.set(key, value); },
    removeItem: (key: string) => { store.delete(key); },
  };
}

const baseTask = (overrides: Partial<TaskNode> & Pick<TaskNode, "id" | "name">): TaskNode => ({
  kind: "task",
  teamId: "team-1",
  parentId: null,
  ownerId: "u-owner",
  participantIds: ["u-member"],
  status: "进行中",
  createdAt: "2026-12-01T08:00:00.000Z",
  updatedAt: "2026-12-01T08:00:00.000Z",
  ...overrides,
});

test("普通讨论发布（无新增参与人）也会更新本任务 updatedAt 并持久化，且不改写父任务", () => {
  const parent = baseTask({ id: "parent", name: "父任务", updatedAt: "2026-12-01T08:00:00.000Z" });
  const child = baseTask({ id: "child", name: "子任务", parentTaskId: "parent", updatedAt: "2026-12-01T09:00:00.000Z" });
  const nodes: WorkspaceNode[] = [parent, child];
  const storage = memoryStorage({ "agentdoor-workspace-nodes": JSON.stringify(nodes) });
  const current = createCollaborationSnapshot([]);
  const message: CollaborationMessage = {
    id: "msg-1",
    author: "u-owner",
    createdAt: "2026-12-07T10:00:00.000Z",
    time: "12-07 10:00",
    type: "member-post",
    message: "同步最新进展",
  };
  const next = postCollaborationMessage(current, {
    message,
    contextMessages: [],
    visiblePeople: [{ id: "u-owner", name: "负责人" }, { id: "u-member", name: "成员" }],
  });

  const saved = publishTaskDiscussion({
    storage,
    scopeKey: JSON.stringify(["team-1", "child"]),
    teamId: "team-1",
    taskId: "child",
    actorId: "u-owner",
    actorName: "负责人",
    members: [{ id: "u-owner", name: "负责人" }, { id: "u-member", name: "成员" }],
    nodes,
    seeds: [],
    seedParticipants: ["u-member"],
    legacySnapshots: {},
    latestLegacySnapshot: null,
    current,
    next,
    message,
  });

  const savedParent = saved.nodes.find((n): n is TaskNode => n.kind === "task" && n.id === "parent")!;
  const savedChild = saved.nodes.find((n): n is TaskNode => n.kind === "task" && n.id === "child")!;
  assert.equal(savedChild.updatedAt, "2026-12-07T10:00:00.000Z");
  assert.equal(savedParent.updatedAt, "2026-12-01T08:00:00.000Z");
  const persisted = JSON.parse(storage.getItem("agentdoor-workspace-nodes")!) as TaskNode[];
  assert.equal(persisted.find((t) => t.id === "child")?.updatedAt, "2026-12-07T10:00:00.000Z");
});

test("直接子任务状态变更同步更新直接父任务 updatedAt，但不跨级改写祖父任务", () => {
  const grand = baseTask({ id: "grand", name: "祖父任务", updatedAt: "2026-12-01T08:00:00.000Z" });
  const parent = baseTask({ id: "parent", name: "父任务", parentTaskId: "grand", updatedAt: "2026-12-01T08:00:00.000Z" });
  const child = baseTask({ id: "child", name: "孙任务", parentTaskId: "parent", updatedAt: "2026-12-01T08:00:00.000Z" });

  const afterDone = updateWorkspaceTaskStatus([grand, parent, child], "child", "已完成");
  const nextGrand = afterDone[0] as TaskNode;
  const nextParent = afterDone[1] as TaskNode;
  const nextChild = afterDone[2] as TaskNode;

  assert.equal(nextChild.status, "已完成");
  assert.notEqual(nextChild.updatedAt, "2026-12-01T08:00:00.000Z");
  assert.equal(nextParent.updatedAt, nextChild.updatedAt);
  assert.equal(nextGrand.updatedAt, "2026-12-01T08:00:00.000Z");

  // 相同状态重复提交不改写任何时间
  const unchanged = updateWorkspaceTaskStatus(afterDone, "child", "已完成");
  assert.equal(unchanged, afterDone);
});

test("文件树变更判定：新增、重命名、移动、版本更新触发更新；纯删除或无变化不触发", () => {
  const fileA: TaskFileNode = { id: "f1", kind: "file", name: "方案.md", parentId: null, version: 1, content: "v1", updatedAt: "2026-12-01T08:00:00.000Z" };
  const folderA: TaskFileNode = { id: "d1", kind: "folder", name: "设计稿", parentId: null, updatedAt: "2026-12-01T08:00:00.000Z" };
  const before = [fileA, folderA];

  assert.equal(shouldTouchTaskForFileTreeChange(before, before), false);
  assert.equal(shouldTouchTaskForFileTreeChange(before, [folderA]), false); // 纯删除文件
  assert.equal(shouldTouchTaskForFileTreeChange(before, [fileA]), false); // 纯删除文件夹
  assert.equal(shouldTouchTaskForFileTreeChange(before, [...before, { ...fileA, id: "f2", name: "新文档.md" }]), true); // 新增文件
  assert.equal(shouldTouchTaskForFileTreeChange(before, [{ ...fileA, name: "方案-终版.md" }, folderA]), true); // 重命名
  assert.equal(shouldTouchTaskForFileTreeChange(before, [{ ...fileA, parentId: "d1" }, folderA]), true); // 移动
  assert.equal(shouldTouchTaskForFileTreeChange(before, [{ ...fileA, version: 2, content: "v2" }, folderA]), true); // 新版本/内容保存
});

test("从回收站恢复子任务时更新恢复任务与直接父任务 updatedAt，不跨级影响祖父任务", () => {
  const grand = baseTask({ id: "grand", name: "祖父任务", updatedAt: "2026-12-01T08:00:00.000Z" });
  const parent = baseTask({ id: "parent", name: "父任务", parentTaskId: "grand", updatedAt: "2026-12-01T08:00:00.000Z" });
  const child = baseTask({ id: "child", name: "子任务", parentTaskId: "parent", updatedAt: "2026-12-01T08:00:00.000Z" });
  const team = {
    id: "team-1",
    name: "团队",
    memberships: [{ memberId: "u-owner", role: "owner" as const, status: "active" as const }],
  };
  const initialState = {
    nodes: [grand, parent, child] as WorkspaceNode[],
    activities: {},
    detailSeeds: [],
    ownerProposals: {},
    participantInvitations: {},
    periodOverrides: {},
    legacySnapshots: {},
    latestLegacySnapshot: null,
  };
  const storage = memoryStorage();
  const preview = getTaskDeletionPreview(initialState.nodes, "child");
  const recycled = recycleTask(initialState, "child", preview.signature, team, "u-owner", "负责人", storage, Date.parse("2026-12-05T08:00:00.000Z"));
  const restoreNow = Date.parse("2026-12-07T12:00:00.000Z");
  const restored = changeRecycledTasks(
    recycled.next,
    recycled.entries,
    [recycled.entries[0].id],
    "restore",
    team,
    "u-owner",
    "",
    restoreNow,
  );

  const restoredGrand = restored.next.nodes.find((n): n is TaskNode => n.kind === "task" && n.id === "grand")!;
  const restoredParent = restored.next.nodes.find((n): n is TaskNode => n.kind === "task" && n.id === "parent")!;
  const restoredChild = restored.next.nodes.find((n): n is TaskNode => n.kind === "task" && n.id === "child")!;
  assert.equal(restoredChild.updatedAt, "2026-12-07T12:00:00.000Z");
  assert.equal(restoredParent.updatedAt, "2026-12-07T12:00:00.000Z");
  assert.equal(restoredGrand.updatedAt, "2026-12-01T08:00:00.000Z");
});

test("树形列表按最新更新排序：子任务更新后（不改父任务 updatedAt），所属父分支仍按分支最大时间浮到前面", () => {
  const parentA = baseTask({ id: "a", name: "老主任务A", updatedAt: "2026-12-01T08:00:00.000Z" });
  const childA = baseTask({ id: "a-1", name: "刚发讨论的子任务", parentTaskId: "a", updatedAt: "2026-12-07T11:30:00.000Z" });
  const taskB = baseTask({ id: "b", name: "独立任务B", updatedAt: "2026-12-06T08:00:00.000Z" });
  const doneTaskC = baseTask({ id: "c", name: "刚完成的任务C", status: "已完成", updatedAt: "2026-12-07T12:00:00.000Z" });

  const { roots } = buildTaskListHierarchy([parentA, childA, taskB, doneTaskC], [parentA, childA, taskB, doneTaskC], { sort: "recent" });
  assert.deepEqual(roots.map((r) => r.task.id), ["a", "b", "c"]);
});
