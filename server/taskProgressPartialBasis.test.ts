import assert from "node:assert/strict";
import test from "node:test";
import React, { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { TaskWorkloadSummary } from "../src/features/tasks/components/TaskWorkloadSummary.tsx";
import { createManualEffortEstimate } from "../src/features/tasks/lib/task-effort.ts";
import type { TaskEffortDistributionInput } from "../src/features/tasks/lib/task-effort-distribution.ts";
import type { TaskProgressComparisonSeries } from "../src/features/tasks/lib/task-progress-comparison.ts";
import type { TaskBurnUpSeries } from "../src/shared/model/task-burn-up.ts";
import { I18nProvider } from "../src/shared/i18n/I18nProvider.tsx";

(globalThis as typeof globalThis & { React: typeof React }).React = React;

const effortTasks = ["review", "copy", "launch"].map((id): TaskEffortDistributionInput => {
  const scope = { goal: "交付可核对的结果", completionCriteria: ["结果已复核"] };
  return {
    id,
    name: id,
    status: "进行中",
    ...scope,
    effortEstimate: createManualEffortEstimate(scope, { minutes: 480, workMethod: "逐项处理", reason: "按已确认范围估算" }),
  };
});

const previous: TaskProgressComparisonSeries = {
  source: "example",
  asOf: "2026-09-14",
  explanation: "已保存的范围记录",
  workload: [{ at: "2026-09-14", scopeMinutes: 1440, completedMinutes: 960, scopeVersion: "v1" }],
  expected: { scopeVersion: "v1", points: [] },
  timing: { startOn: "2026-09-01", dueOn: "2026-09-22", forecastOn: "2026-09-23", scopeVersion: "v1", basis: "已保存的完工预测" },
};

function renderSummary(
  locale: "en" | "zh-CN",
  completedMinutesByTaskId: Record<string, number>,
  comparison?: TaskProgressComparisonSeries,
  tasks = effortTasks,
  series?: TaskBurnUpSeries,
) {
  return renderToStaticMarkup(createElement(I18nProvider, {
    initialLocale: locale,
    children: createElement(TaskWorkloadSummary, {
      compact: true,
      comparison,
      completedMinutesByTaskId,
      effortTasks: tasks,
      series,
      progressTask: { status: "进行中", createdAt: "2026-09-01", plannedEndOn: "2026-09-22" },
    }),
  }));
}

test("保守估值保留进度分段，并以当前语言说明未知的工作项", () => {
  const html = renderSummary("zh-CN", { review: 480 });
  assert.match(html, /data-progress-state="available"/);
  assert.equal((html.match(/data-filled="true"/g) ?? []).length, 1);
  assert.match(html, /依据不完整/);
  assert.match(html, /2 项工作进度未知/);
  assert.doesNotMatch(html, /task-burnup-chart/);

  const english = renderSummary("en", { review: 480 });
  assert.match(english, /Incomplete basis/);
  assert.match(english, /Work items with unknown progress \(2\)/);
  assert.doesNotMatch(english, /依据不完整|项工作进度未知/);
});

test("缺口按原因分别计数，有依据的零完成量仍能展示", () => {
  const tasks = [
    effortTasks[0],
    { ...effortTasks[1], effortEstimate: undefined },
    { ...effortTasks[2], goal: "交付范围已更新" },
  ];
  const html = renderSummary("zh-CN", { review: 0 }, undefined, tasks);
  assert.match(html, /data-progress-state="available"/);
  assert.doesNotMatch(html, /data-filled="true"/);
  assert.match(html, /1 个任务缺少工作量估算/);
  assert.match(html, /1 个任务的工作量估算已过期/);
  assert.doesNotMatch(html, /项工作进度未知/);
});

test("部分估值达到四格时说明它只反映纳入的工作", () => {
  const tasks = [effortTasks[0], { ...effortTasks[1], effortEstimate: undefined }];
  const html = renderSummary("zh-CN", { review: 480 }, undefined, tasks);
  assert.equal((html.match(/data-filled="true"/g) ?? []).length, 4);
  assert.match(html, /依据不完整/);
  assert.match(html, /该估值仅反映已纳入的工作。/);
});

test("保守估值显示在旧燃起图旁，旧记录不生成新的实际完成量或预测线", () => {
  const html = renderSummary("zh-CN", { review: 480 }, previous);
  assert.equal((html.match(/data-filled="true"/g) ?? []).length, 1);
  assert.match(html, /依据不完整/);
  assert.match(html, /上次记录/);
  assert.match(html, /class="task-progress-actual-path"/);
  assert.match(html, /完成量\s*<strong>2<\/strong>/);
  assert.doesNotMatch(html, /task-progress-chart-forecast-date|task-progress-forecast-trend|task-progress-scope-forecast/);
});

test("旧燃起图的录入数据保留原样，部分估值不延长总量线", () => {
  const series: TaskBurnUpSeries = {
    source: "recorded",
    points: [
      { at: "2026-09-12", scopeHours: 24, completedHours: 8, estimatedLeafCount: 3, totalLeafCount: 3 },
      { at: "2026-09-14", scopeHours: 24, completedHours: null, estimatedLeafCount: 3, totalLeafCount: 3 },
    ],
  };
  const html = renderSummary("zh-CN", { review: 480 }, undefined, effortTasks, series);
  assert.match(html, /依据不完整/);
  assert.match(html, /class="task-burnup-chart"/);
  assert.match(html, /完成量 1 人天/);
  assert.match(html, /上次记录/);
  assert.doesNotMatch(html, /task-progress-scope-forecast/);
});

test("全部有据或所有完成量未知时不显示保守估值提示", () => {
  assert.doesNotMatch(renderSummary("zh-CN", { review: 480, copy: 60, launch: 0 }), /依据不完整/);
  const unknown = renderSummary("zh-CN", {});
  assert.match(unknown, /data-progress-state="unknown"/);
  assert.doesNotMatch(unknown, /依据不完整/);
});


test("只有当前 AI 评估时显示总量和紫色评估点，无完成量阶梯或预测", () => {
  const html = renderSummary("en", {}, {
    source: "recorded",
    historyBasis: "done_leaf_effort",
    asOf: "2026-09-10",
    explanation: "Known workload",
    workload: [{ at: "2026-09-10", scopeMinutes: 1440, completedMinutes: 0, scopeVersion: "v1" }],
    aiAssessment: { observedAt: "2026-09-10", scopeMinutes: 1440, completedMinutes: 480, scopeVersion: "v1" },
    expected: { scopeVersion: "v1", points: [] },
    timing: { startOn: "2026-09-01", dueOn: "2026-09-22", forecastOn: null, scopeVersion: "v1", basis: "" },
  }, []);
  assert.match(html, /task-progress-scope-path/);
  assert.match(html, /task-progress-legend-assessment/);
  assert.match(html, /No historical AI assessments are available to plot/);
  assert.doesNotMatch(html, /task-progress-actual-path|task-progress-chart-forecast-date/);
});
