import assert from "node:assert/strict";
import test from "node:test";
import {
  buildResponsibilityAnalysisSnapshot,
  type ResponsibilityTaskInput,
} from "../src/features/members/lib/responsibility-snapshot-budget.ts";

const NOW = "2026-12-10T00:00:00Z";
const ME = "member-me";

test("不读文件正文，仅保留文件名，并按最近更新时间倒序排列任务", () => {
  const tasks: ResponsibilityTaskInput[] = [
    {
      taskId: "0000-older-task",
      title: "十月旧任务",
      goal: "旧需求",
      status: "DONE",
      membership: "MEMBER",
      updatedAt: "2026-10-15T00:00:00Z",
      filePaths: ["spec.md", "screenshot.png"],
      discussions: [
        {
          commentId: "c-old",
          taskId: "0000-older-task",
          updatedAt: "2026-10-15T00:00:00Z",
          authorMemberId: "member-other",
          body: "历史讨论",
        },
      ],
    },
    {
      taskId: "zzzz-recent-owner-task",
      title: "新接手的数据中台规划",
      goal: "牵头数据中台指标体系与权限规划",
      status: "IN_PROGRESS",
      membership: "OWNER",
      updatedAt: "2026-12-09T12:00:00Z",
      filePaths: ["指标方案.md", "流程图.png"],
      discussions: [
        {
          commentId: "c-new",
          taskId: "zzzz-recent-owner-task",
          updatedAt: "2026-12-09T12:00:00Z",
          authorMemberId: ME,
          body: "本周开始我来负责数据中台整体方案推进。",
        },
      ],
    },
  ];

  const snapshot = buildResponsibilityAnalysisSnapshot({
    currentMemberId: ME,
    tasks,
    now: NOW,
    lastAnalyzedAt: "2026-11-10T17:36:00Z",
  });

  assert.equal(snapshot.tasks.length, 2);
  assert.equal(snapshot.tasks[0]?.taskId, "zzzz-recent-owner-task");
  assert.equal(snapshot.tasks[0]?.isIncremental, true);
  assert.deepEqual(snapshot.tasks[0]?.filePaths, ["指标方案.md", "流程图.png"]);
  assert.equal(snapshot.discussions[0]?.commentId, "c-new");
  assert.equal(snapshot.discussions[0]?.isIncremental, true);
});

test("过滤已取消、已归档与超过 90 天的旧任务，不混入分析干扰", () => {
  const tasks: ResponsibilityTaskInput[] = [
    {
      taskId: "task-cancelled",
      title: "已取消任务",
      status: "CANCELLED",
      membership: "OWNER",
      updatedAt: "2026-12-09T00:00:00Z",
      discussions: [
        {
          commentId: "c-cancel",
          taskId: "task-cancelled",
          updatedAt: "2026-12-09T00:00:00Z",
          authorMemberId: ME,
          body: "取消了",
        },
      ],
    },
    {
      taskId: "task-archived",
      title: "已归档任务",
      status: "ARCHIVED",
      membership: "OWNER",
      updatedAt: "2026-12-08T00:00:00Z",
      discussions: [],
    },
    {
      taskId: "task-120d-ago",
      title: "120 天前旧任务",
      status: "DONE",
      membership: "OWNER",
      updatedAt: "2026-08-01T00:00:00Z",
      discussions: [
        {
          commentId: "c-120d",
          taskId: "task-120d-ago",
          updatedAt: "2026-08-01T00:00:00Z",
          authorMemberId: ME,
          body: "很久以前",
        },
      ],
    },
  ];

  const snapshot = buildResponsibilityAnalysisSnapshot({
    currentMemberId: ME,
    tasks,
    now: NOW,
  });

  assert.equal(snapshot.tasks.length, 0);
  assert.equal(snapshot.discussions.length, 0);
  assert.equal(snapshot.stats.skippedCancelledOrArchived, 2);
  assert.equal(snapshot.stats.skippedOlderThanWindow, 1);
});

test("讨论排序优先纳入上次更新后的增量、负责任务与本人发言", () => {
  const tasks: ResponsibilityTaskInput[] = [
    {
      taskId: "task-a",
      title: "近期参与任务",
      status: "IN_PROGRESS",
      membership: "MEMBER",
      updatedAt: "2026-12-09T10:00:00Z",
      discussions: [
        {
          commentId: "c-other",
          taskId: "task-a",
          updatedAt: "2026-12-09T10:00:00Z",
          authorMemberId: "member-other",
          body: "同事普通发言",
        },
        {
          commentId: "c-mention",
          taskId: "task-a",
          updatedAt: "2026-12-09T09:00:00Z",
          authorMemberId: "member-other",
          mentionsCurrentMember: true,
          body: "@我 帮忙评审一下接口",
        },
      ],
    },
    {
      taskId: "task-b",
      title: "近期负责任务",
      status: "IN_PROGRESS",
      membership: "OWNER",
      updatedAt: "2026-12-08T10:00:00Z",
      discussions: [
        {
          commentId: "c-owner-me",
          taskId: "task-b",
          updatedAt: "2026-12-08T10:00:00Z",
          authorMemberId: ME,
          body: "由我主导这块产品规划",
        },
      ],
    },
  ];

  const snapshot = buildResponsibilityAnalysisSnapshot({
    currentMemberId: ME,
    tasks,
    now: NOW,
    lastAnalyzedAt: "2026-12-01T00:00:00Z",
  });

  assert.deepEqual(
    snapshot.discussions.map((d) => d.commentId),
    ["c-owner-me", "c-mention", "c-other"],
  );
});
