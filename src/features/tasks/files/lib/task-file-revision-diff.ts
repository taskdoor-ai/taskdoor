import type { TaskFileContent, TaskFileRevision } from "@/features/tasks/files/lib/task-file-editing";

export type TaskFileRevisionComparison =
  | { mode: "full"; contentKind: TaskFileContent["kind"]; before: string; after: string }
  | { mode: "partial"; changes: TaskFileRevision["changes"] };

function tableCellText(value: string): string {
  return /[\t\r\n"]/.test(value) ? `"${value.replaceAll('"', '""')}"` : value;
}

export function contentText(content: TaskFileContent): string {
  if (content.kind === "text") return content.text;
  if (content.kind === "pdf") return content.pages.map((page, index) => `第 ${index + 1} 页\n${page}`).join("\n\n");
  return content.sheets.map(sheet => [
    `工作表：${tableCellText(sheet.name)}`,
    sheet.columns.map(tableCellText).join("\t"),
    ...sheet.rows.map(row => row.map(tableCellText).join("\t")),
  ].join("\n")).join("\n\n");
}

/** Missing historical snapshots can only establish the recorded changes, never a full file. */
export function getTaskFileRevisionComparison(revision: TaskFileRevision): TaskFileRevisionComparison {
  if (!revision.beforeContent || !revision.afterContent) return {
    mode: "partial",
    changes: revision.changes.map(change => ({ ...change })),
  };
  if (revision.beforeContent.kind !== revision.afterContent.kind) throw new Error("文件版本快照格式不一致。");
  return {
    mode: "full",
    contentKind: revision.afterContent.kind,
    before: contentText(revision.beforeContent),
    after: contentText(revision.afterContent),
  };
}

// The character diff in ReactDiffViewer is computed before virtualization.
// Bound its inputs, including single-line exports containing inline images.
export const REVISION_PAGE_SIZE = 16 * 1024;
export function needsPagedRevision(value: string): boolean {
  if (value.length > 48 * 1024) return true;
  let lines = 1;
  let start = 0;
  for (let i = 0; i < value.length; i++) {
    if (i - start >= 1024) return true;
    if (value[i] === "\n") {
      if (++lines > 800) return true;
      start = i + 1;
    }
  }
  return false;
}

function pageStart(value: string, page: number): number {
  const index = page * REVISION_PAGE_SIZE;
  // Keep both UTF-16 code units of a supplementary character on one page.
  const code = value.charCodeAt(index);
  return code >= 0xdc00 && code <= 0xdfff ? index - 1 : index;
}

export function revisionPage(value: string, page: number): string {
  return value.slice(pageStart(value, page), pageStart(value, page + 1));
}

export function firstChangedRevisionPage(before: string, after: string): number {
  const count = Math.ceil(Math.max(before.length, after.length) / REVISION_PAGE_SIZE);
  for (let i = 0; i < count; i++) {
    if (revisionPage(before, i) !== revisionPage(after, i)) return i;
  }
  return 0;
}

/** The range between a common prefix and suffix. Never compute an unbounded character diff. */
export function revisionChangeRange(left: string, right: string) {
  let start = 0;
  let end = 0;
  const length = Math.min(left.length, right.length);
  while (start < length && left[start] === right[start]) start++;
  while (end < length - start && left.at(-end - 1) === right.at(-end - 1)) end++;
  if (start && /[\ud800-\udbff]/.test(left[start - 1])) start--;
  if (end && /[\udc00-\udfff]/.test(left[left.length - end])) end--;
  return { start, end };
}
