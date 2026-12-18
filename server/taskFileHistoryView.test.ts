import assert from "node:assert/strict";
import test from "node:test";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { I18nProvider } from "../src/shared/i18n/I18nProvider.tsx";
import * as diff from "../src/features/tasks/files/lib/task-file-revision-diff.ts";
import type { TaskFileRevision } from "../src/features/tasks/files/lib/task-file-editing.ts";

import { BasicRevisionDiff, TaskFileHistory } from "../src/features/tasks/files/components/TaskFileHistory.tsx";

(globalThis as typeof globalThis & { React: typeof React }).React = React;

const saved: TaskFileRevision = {
  id: "rev2", author: "Reviewer", createdAt: "2026-08-31T12:00:00Z", baseVersion: 1, version: 2, changes: [],
  beforeContent: { kind: "text", text: "原始正文" }, afterContent: { kind: "text", text: "新正文" },
};
const show = (props: Partial<React.ComponentProps<typeof TaskFileHistory>>) =>
  renderToStaticMarkup(React.createElement(I18nProvider, { initialLocale: "zh-CN", children: React.createElement(TaskFileHistory, {
    version: 2, revisions: [saved], onClose() {}, onDownloadVersion() {}, ...props,
  }) }));

test("活动直达 v1 的快照和下载目标，作者与时间不借自 v2，缺失版本不回退", () => {
  const initial = show({ initialVersion: 1 });
  const tab = initial.match(/<button[^>]*role="tab"[^>]*aria-selected="true"[\s\S]*?<\/button>/)?.[0];
  assert.match(tab ?? "", /v1/);
  assert.doesNotMatch(tab ?? "", /Reviewer|<time/);
  assert.match(initial, /下载 v1/);
  assert.match(initial, /原始正文/);
  assert.doesNotMatch(initial, /新正文/);
  assert.match(show({ initialVersion: 8 }), /找不到版本 v8/);
});

test("没有编辑记录的首版可从原件查看，不能误报为空历史", () => {
  const initial = show({ version: 1, revisions: [], renderVersion: v => React.createElement("p", null, "原件" + v) });
  assert.match(initial, /原件1/);
  assert.match(initial, /下载 v1/);
});

test("HTML 对比只显示源码，正文相同也标记样式差异，单版保留脚本和标签", () => {
  const source = (color: string) => "<style>p{color:#" + color + "}</style><p>同一段正文</p><script>run()</script>" + " ".repeat(1100);
  const revisions: TaskFileRevision[] = [{ ...saved,
    beforeContent: { kind: "text", text: source("111") }, afterContent: { kind: "text", text: source("222") },
  }];
  const comparison = show({ filePath: "页面.html", revisions });
  for (const label of ["查看全文", "下载 v2", "版本对比", "font-mono"]) assert.ok(comparison.includes(label));
  assert.match(comparison, /<mark[^>]*>111<\/mark>/);
  assert.match(comparison, /<mark[^>]*>222<\/mark>/);
  const full = show({ filePath: "文件 / 页面.HTM", revisions, initialVersion: 2 });
  assert.match(full, /对比版本/);
  assert.match(full, /color:#222/);
  assert.doesNotMatch(full, /color:#111/);
  for (const html of [comparison, full]) {
    assert.match(html, /&lt;script&gt;run\(\)&lt;\/script&gt;/);
    assert.match(html, /&lt;p&gt;同一段正文&lt;\/p&gt;/);
    assert.doesNotMatch(html, /内容对比|源码对比|>源码<|>正文<|提取完整的静态正文|<script>|<iframe/);
  }
});

test("HTML 原件在历史中只读源码，缺少快照时也不调用网页预览", () => {
  const props = { version: 1, revisions: [], renderVersion: () => React.createElement("iframe") };
  const page = { id: "page", kind: "file" as const, parentId: null, name: "页面", mimeType: "text/html", updatedAt: saved.createdAt };
  const inline = show({ ...props, publishedFile: { ...page, content: "<b>首版</b>" } });
  assert.ok(inline.includes("&lt;b&gt;首版&lt;/b&gt;") && inline.includes("font-mono"));
  const large = show({ ...props, publishedFile: { ...page, blobId: "page-blob", sizeBytes: 24 * 1024 * 1024 } });
  assert.match(large, /正在读取原文/);
  assert.doesNotMatch(inline + large, /<iframe/);
});

test("大文本、超长行、超多行切到分段阅读，精确定位首个变化且保留所有字", () => {
  const before = "x".repeat(8_600_000) + "中";
  const after = before.slice(0, -1) + "英";
  const html = show({ revisions: [{ ...saved, beforeContent: { kind: "text", text: before }, afterContent: { kind: "text", text: after } }] });
  assert.match(html, /首处变化/);
  assert.match(html, /<mark[^>]*>中<\/mark>/);
  assert.match(html, /<mark[^>]*>英<\/mark>/);
  assert.ok(html.length < 100_000, "只渲染所需区间");
  assert.ok(diff.needsPagedRevision(before));
  assert.ok(diff.needsPagedRevision("行\n".repeat(4000)));
  assert.ok(diff.needsPagedRevision("x".repeat(7000)));
  assert.ok(!diff.needsPagedRevision("标题\n正文"));
  const page = diff.firstChangedRevisionPage(before, after);
  assert.ok(page > 0);
  assert.ok(diff.revisionPage(after, page).endsWith("英"));
  const text = "x".repeat(diff.REVISION_PAGE_SIZE - 1) + "🔧\n尾行";
  const left = diff.revisionPage(text, 0), right = diff.revisionPage(text, 1);
  assert.equal(left + right, text);
  assert.ok(left.endsWith("🔧") || right.startsWith("🔧"));
});

test("保留缺少原版快照的片段记录，即使文件本身还有现版正文", () => {
  const html = show({ revisions: [{
    ...saved, beforeContent: undefined, afterContent: undefined,
    changes: [{ before: "旧", after: "新", location: "段落" }],
  }], versionContents: [{ version: 2, content: saved.afterContent! }] });
  assert.match(html, /查看全文/);
  assert.match(html, /版本对比/);
  assert.equal((html.match(/role="tab"/gu) ?? []).length, 1);
});

test("增强差异组件加载失败时仍可阅读两个版本及历史片段", () => {
  const basic = (props: React.ComponentProps<typeof BasicRevisionDiff>) => renderToStaticMarkup(
    React.createElement(I18nProvider, { initialLocale: "zh-CN", children: React.createElement(BasicRevisionDiff, props) }));
  const html = basic({ comparison: { baseVersion: 1, version: 2, before: "旧", after: "新" } });
  assert.match(html, /<mark[^>]*>旧<\/mark>/);
  assert.match(html, /<mark[^>]*>新<\/mark>/);
  const fragments = basic({ revision: { ...saved, changes: [{ location: "第6行", before: "甲", after: "乙" }] } });
  for (const content of ["第6行", "甲", "乙"]) assert.ok(fragments.includes(content));
});
