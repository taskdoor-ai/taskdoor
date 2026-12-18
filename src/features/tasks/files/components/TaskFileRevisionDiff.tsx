import React from "react";
import ReactDiffViewer, { DiffMethod } from "react-diff-viewer-continued";
import { useGlobalUi } from "@/shared/i18n/global-ui";
import type { TaskFileRevision } from "@/features/tasks/files/lib/task-file-editing";
import { needsPagedRevision } from "@/features/tasks/files/lib/task-file-revision-diff";
import { TaskFileVersionText } from "@/features/tasks/files/components/TaskFileVersionText";
import { ScrollArea } from "@/shared/ui/scroll-area";

const theme = {
  diffViewerBackground: "var(--ad-surface)", diffViewerColor: "var(--ad-ink)",
  diffViewerTitleBackground: "var(--ad-surface-quiet)", diffViewerTitleColor: "var(--ad-ink-secondary)", diffViewerTitleBorderColor: "var(--ad-border-soft)",
  gutterBackground: "var(--ad-surface-quiet)", gutterBackgroundDark: "var(--ad-surface-subtle)", gutterColor: "var(--ad-ink-tertiary)",
  addedBackground: "var(--ad-task-status-success-soft)", addedColor: "var(--ad-ink)", addedGutterBackground: "var(--ad-task-status-success-soft)", addedGutterColor: "var(--ad-ink-secondary)",
  removedBackground: "var(--ad-task-status-failed-soft)", removedColor: "var(--ad-ink)", removedGutterBackground: "var(--ad-task-status-failed-soft)", removedGutterColor: "var(--ad-ink-secondary)",
  wordAddedBackground: "color-mix(in srgb, var(--ad-task-status-success) 30%, var(--ad-surface))", wordRemovedBackground: "color-mix(in srgb, var(--ad-task-status-failed) 30%, var(--ad-surface))",
  codeFoldBackground: "var(--ad-surface-quiet)", codeFoldGutterBackground: "var(--ad-surface-subtle)", codeFoldContentColor: "var(--ad-ink-secondary)", emptyLineBackground: "var(--ad-surface)",
};
const styles = { variables: { light: theme, dark: theme }, diffContainer: { minWidth: 0 }, contentText: { fontFamily: "var(--ad-font-mono)" } };

type Comparison = { before: string; after: string; version: number; baseVersion: number };
type DiffProps = { revision: TaskFileRevision; comparison?: never } | { comparison: Comparison; revision?: never };

export function TaskFileRevisionDiff({ revision, comparison }: DiffProps) {
  const ui = useGlobalUi();
  const { version, baseVersion } = revision ?? comparison;
  const props = {
    splitView: true, compareMethod: DiffMethod.CHARS, hideLineNumbers: false,
    disableWordDiff: Boolean(comparison && comparison.before.length + comparison.after.length > 16_384), showDiffOnly: true, extraLinesSurroundingDiff: 3, hideSummary: true,
    leftTitle: `v${baseVersion}`, rightTitle: `v${version}`, styles,
    codeFoldMessageRenderer: (count: number) => <span>{ui("展开 {0} 行未修改内容", {0: count})}</span>,
  };
  if (comparison) return <div className="task-file-revisions-diff-frame h-full min-w-0 overflow-auto rounded-lg border">
    <div className="task-file-revisions-diff"><ReactDiffViewer {...props} newValue={comparison.after} oldValue={comparison.before} /></div>
  </div>;
  return <ScrollArea className="task-file-revisions-diff-fragments h-full">
    <div className="flex flex-col gap-4">
      <p className="m-0 text-xs text-muted-foreground">{ui("此版本仅保留修改片段。")}</p>
      {revision.changes.map((change, index) => <section className="flex min-w-0 flex-col gap-2" key={index}>
        <strong className="text-xs">{change.location}</strong>
        {needsPagedRevision(change.before) || needsPagedRevision(change.after)
          ? <div className="h-80"><TaskFileVersionText after={change.after} before={change.before} baseVersion={baseVersion} version={version} source /></div>
          : <div className="overflow-x-auto rounded-lg border"><div className="task-file-revisions-diff"><ReactDiffViewer {...props} newValue={change.after} oldValue={change.before} /></div></div>}
      </section>)}
    </div>
  </ScrollArea>;
}
