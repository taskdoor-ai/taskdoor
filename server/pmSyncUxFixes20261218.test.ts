import assert from "node:assert/strict";
import { register } from "node:module";
import test from "node:test";
import React, { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import type { TaskFileNode } from "../src/shared/model/task-model.ts";

(globalThis as typeof globalThis & { React: typeof React }).React = React;
register(`data:text/javascript,${encodeURIComponent(`
  export async function load(url, context, nextLoad) {
    if (url.endsWith(".svg")) return { format: "module", source: "export default " + JSON.stringify(url), shortCircuit: true };
    if (url.endsWith(".css")) return { format: "module", source: "export default {}", shortCircuit: true };
    return nextLoad(url, context);
  }
`)}`, import.meta.url);

const { I18nProvider } = await import("../src/shared/i18n/I18nProvider.tsx");
const { prepareResponsibilityUpdate } = await import("../src/ai/mock/lib/responsibilityProposals.ts");
const { resolveActivityFile } = await import("../src/features/tasks/lib/task-activity.ts");
const { TaskActivityFileLink } = await import("../src/features/tasks/components/TaskActivityFileLink.tsx");
const { readTaskTextPage, TASK_TEXT_PAGE_BYTES, taskTextPageCount } = await import("../src/features/tasks/files/lib/task-file-text-pages.ts");
const { canViewTaskFileHistory } = await import("../src/features/tasks/files/lib/task-file-capabilities.ts");
const { TaskFileNodeMenu } = await import("../src/features/tasks/files/components/TaskFileTree.tsx");
const { TaskWorkloadSummary } = await import("../src/features/tasks/components/TaskWorkloadSummary.tsx");
const { createManualEffortEstimate } = await import("../src/features/tasks/lib/task-effort.ts");

test("职责建议合并后与原文完全一致时标记 changed=false，避免弹出假更新", () => {
  const result = prepareResponsibilityUpdate({
    responsibilityDocument: { content: "负责首发投放预算评审与复盘", revisionId: "R1", updatedAt: "2026-12-17", updatedBy: "周岚" },
    observedClaims: [{
      id: "c-dup",
      description: "负责首发投放预算评审与复盘",
      updatedAt: "2026-12-17",
      evidence: [{ id: "e1", label: "来源任务", meta: "12-17" }],
      proposal: { operation: "add", baseRevisionId: "R1" },
    }],
  });
  assert.equal(result.status, "pending");
  if (result.status === "pending") {
    assert.equal(result.changed, false);
  }
});

test("活动文件链接解析严格匹配文件 ID 与版本，无版本显当前文件", () => {
  const files: TaskFileNode[] = [
    { id: "f1", parentId: null, kind: "file", name: "模板.html", updatedAt: "2026-12-17", version: 3 },
    { id: "f2", parentId: "dir", kind: "file", name: "模板.html", updatedAt: "2026-12-17", version: 1 },
  ];
  assert.deepEqual(resolveActivityFile(files, "模板.html", { fileId: "f1", version: 1 }), { fileId: "f1", version: 1 });
  assert.equal(resolveActivityFile(files, "模板.html"), undefined, "重名且无固定引用时不猜测");
  const versioned = renderToStaticMarkup(createElement(I18nProvider, {
    initialLocale: "zh-CN",
    children: createElement(TaskActivityFileLink, { fileId: "f1", fileName: "模板.html", version: 1, onOpen() {} }),
  }));
  assert.match(versioned, /v1/);
  const current = renderToStaticMarkup(createElement(I18nProvider, {
    initialLocale: "zh-CN",
    children: createElement(TaskActivityFileLink, { fileId: "f1", fileName: "模板.html", currentLink: true, onOpen() {} }),
  }));
  assert.match(current, /当前文件/);
});

test("大文档 UTF-8 跨页切片完整保留中文与四字节表情且不截断", async () => {
  const unit = "中文段落🚀";
  const repeated = unit.repeat(Math.ceil((TASK_TEXT_PAGE_BYTES * 2.3) / Buffer.byteLength(unit)));
  const blob = new Blob([repeated]);
  const pages = taskTextPageCount(blob.size);
  assert.ok(pages >= 3);
  let joined = "";
  for (let p = 1; p <= pages; p++) joined += await readTaskTextPage(blob, p);
  assert.equal(joined, repeated);
});

test("文件行更多菜单按读写权限隔离，只读开放查看版本记录且隐藏写操作", () => {
  const htmlFile: TaskFileNode = { id: "h1", parentId: null, kind: "file", name: "落地页.html", mimeType: "text/html", updatedAt: "2026-12-17", version: 2 };
  const folder: TaskFileNode = { id: "d1", parentId: null, kind: "folder", name: "目录", updatedAt: "2026-12-17" };
  assert.equal(canViewTaskFileHistory(htmlFile), true);
  assert.equal(canViewTaskFileHistory(folder), false);
  // Read-only folder with no favorite/history/edit rights renders nothing
  const readOnlyFolderHtml = renderToStaticMarkup(createElement(I18nProvider, {
    initialLocale: "zh-CN",
    children: createElement(TaskFileNodeMenu, { node: folder, canEdit: false, canDelete: true, onAction() {} }),
  }));
  assert.equal(readOnlyFolderHtml, "");
  // Read-only HTML file keeps menu trigger for viewing history
  const readOnlyFileHtml = renderToStaticMarkup(createElement(I18nProvider, {
    initialLocale: "zh-CN",
    children: createElement(TaskFileNodeMenu, { node: htmlFile, canEdit: false, canDelete: true, onAction() {} }),
  }));
  assert.match(readOnlyFileHtml, /落地页\.html的更多操作/);
});

test("任务分析依据不完整默认收起为单行，100% 估值收起态仍保留提示", () => {
  const scope1 = { name: "子任务1", goal: "完成核对", completionCriteria: ["验收通过"] };
  const estimate1 = createManualEffortEstimate(scope1, { minutes: 480, workMethod: "人工核对", reason: "历史同类任务基准" });
  const html = renderToStaticMarkup(createElement(I18nProvider, {
    initialLocale: "zh-CN",
    children: createElement(TaskWorkloadSummary, {
      effortTasks: [
        { id: "t1", ...scope1, status: "已完成", effortEstimate: estimate1 },
        { id: "t2", name: "子任务2", goal: "待估算", completionCriteria: ["待定"], status: "进行中" },
      ],
      completedMinutesByTaskId: { t1: 480, t2: null },
      progressTask: { status: "进行中" },
    }),
  }));
  assert.match(html, /<details class="task-ai-partial-basis">/);
  assert.doesNotMatch(html, /<details class="task-ai-partial-basis" open/);
  assert.match(html, /依据不完整/);
  assert.match(html, /项说明/);
  assert.match(html, /该估值仅反映已纳入的工作/);
});
