import type { TaskFileNode } from "@/shared/model/task-model";
import { getTaskFileContent, type TaskFileContent, type TaskFileRevision } from "@/features/tasks/files/lib/task-file-editing";
import { readDiscussionBlob } from "@/features/tasks/files/lib/discussion-uploads";
import { getPreviewKind } from "@/features/tasks/files/lib/task-file-tree";
import { isTaskFileTextPreviewDeferred } from "@/features/tasks/files/lib/task-file-upload";
import { useI18n } from "@/shared/i18n/I18nProvider";
import { useGlobalUi } from "@/shared/i18n/global-ui";
import React, { Suspense, useMemo, useState } from "react";
import * as Tabs from "@radix-ui/react-tabs";
import { ArrowRight, Download, FileText, History, X } from "lucide-react";
import { contentText, needsPagedRevision } from "@/features/tasks/files/lib/task-file-revision-diff";
import { TaskFilePagedText } from "@/features/tasks/files/components/TaskFilePagedText";
import { TaskFileVersionText } from "@/features/tasks/files/components/TaskFileVersionText";
import { PersonAvatar, PersonName } from "@/shared/ui/PersonAvatar";
import { Badge } from "@/shared/ui/badge";
import { Button } from "@/shared/ui/button";
import { Empty, EmptyDescription, EmptyHeader, EmptyMedia, EmptyTitle } from "@/shared/ui/empty";
import { ScrollArea } from "@/shared/ui/scroll-area";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/shared/ui/select";
import { Separator } from "@/shared/ui/separator";
import { Spinner } from "@/shared/ui/spinner";
import { formatDisplayDateTime } from "@/shared/lib/date-time";

type DiffProps = React.ComponentProps<typeof import("@/features/tasks/files/components/TaskFileRevisionDiff").TaskFileRevisionDiff>;

// An expired chunk or an offline client must not make the saved versions inaccessible.
export function BasicRevisionDiff({ revision, comparison }: DiffProps) {
  if (comparison) return <TaskFileVersionText {...comparison} />;
  return <ScrollArea className="h-full">
    {revision.changes.map((change, index) => <section key={index} className="mb-4">
      <strong className="text-xs">{change.location}</strong>
      <div className="h-80"><TaskFileVersionText {...change} baseVersion={revision.baseVersion} version={revision.version} source /></div>
    </section>)}
  </ScrollArea>;
}

const TaskFileRevisionDiff = React.lazy(async () => {
  try {
    const module = await import("@/features/tasks/files/components/TaskFileRevisionDiff");
    return { default: module.TaskFileRevisionDiff };
  } catch {
    return { default: BasicRevisionDiff };
  }
});

function isHtmlFile(file: TaskFileNode) {
  return getPreviewKind(file.name, file.mimeType) === "html";
}

type TaskFileHistoryProps = {
  revisions: TaskFileRevision[];
  version: number;
  initialVersion?: number;
  publishedFile?: TaskFileNode;
  onDownloadVersion?: (version: number) => void;
  renderVersion?: (version: number) => React.ReactNode;
  filePath?: string;
  versionContents?: readonly { version: number; content: TaskFileContent }[];
  onClose: () => void;
};

export function TaskFileHistory({ revisions, version, initialVersion, publishedFile, onDownloadVersion, renderVersion, filePath, versionContents, onClose }: TaskFileHistoryProps) {
  const { locale } = useI18n();
  const ui = useGlobalUi();
  const t = (zh: string, en: string) => locale === "en" ? en : zh;
  const [selectedVersion, selectVersion] = useState<number | undefined>(initialVersion);
  const [customBaseVersion, setCustomBaseVersion] = useState<number | null>(null);
  const originals = useMemo(() => {
    const map = new Map<number, TaskFileNode>();
    if (publishedFile) map.set(version, publishedFile);
    return map;
  }, [publishedFile, version]);
  const current = selectedVersion ?? version;
  const htmlBlob = (number: number) => {
    const file = originals.get(number);
    return file?.blobId && isHtmlFile(file) && !isTaskFileTextPreviewDeferred(file)
      && !getTaskFileContent(file) ? file.blobId : undefined;
  };
  const currentBlob = htmlBlob(current);
  const previousBlob = htmlBlob(customBaseVersion ?? current - 1);
  const [loaded, setLoaded] = useState<Map<string, TaskFileContent | null>>(new Map());
  React.useEffect(() => {
    const ids = [currentBlob, previousBlob].filter((id): id is string => Boolean(id));
    let disposed = false;
    if (!ids.length) {
      setLoaded(previous => previous.size ? new Map() : previous);
      return;
    }
    void Promise.all(ids.map(async id => {
      try {
        const blob = await readDiscussionBlob(id);
        return blob && { id, text: await blob.text() };
      } catch { return null; }
    })).then(results => {
      if (disposed) return;
      const next = new Map<string, TaskFileContent | null>();
      results.forEach((result, index) => next.set(ids[index], result ? { kind: "text", text: result.text } : null));
      setLoaded(next);
    });
    return () => { disposed = true; };
  }, [currentBlob, previousBlob]);

  const entries = useMemo(() => {
    const snapshots = new Map<number, TaskFileContent>();
    const metadata = new Map(revisions.map(revision => [revision.version, revision]));
    for (const revision of revisions) {
      if (revision.beforeContent) snapshots.set(revision.baseVersion, revision.beforeContent);
      if (revision.afterContent) snapshots.set(revision.version, revision.afterContent);
    }
    for (const item of versionContents ?? []) snapshots.set(item.version, item.content);
    for (const [number, file] of originals) {
      const useOriginal = number !== version || (!snapshots.has(number) && isHtmlFile(file));
      const saved = (file.blobId ? loaded.get(file.blobId) : null) ?? (useOriginal && getTaskFileContent(file));
      if (saved) snapshots.set(number, saved);
    }
    const numbers = new Set([...metadata.keys(), ...snapshots.keys(), ...originals.keys()]);
    if (renderVersion) numbers.add(version);
    return [...numbers].sort((a, b) => b - a).map(number => ({
      version: number, content: snapshots.get(number), revision: metadata.get(number), upload: originals.get(number),
    }));
  }, [revisions, versionContents, version, renderVersion, originals, loaded]);

  const [single, setSingle] = useState(initialVersion != null);
  const [baseSelectOpen, setBaseSelectOpen] = useState(false);
  const selected = selectedVersion === undefined ? entries[0] : entries.find(item => item.version === selectedVersion);
  const revision = selected?.revision;
  const content = selected?.content;
  const bases = selected && content ? entries.filter(item => item.version < selected.version && item.content?.kind === content.kind) : [];
  const base = bases.find(item => item.version === (customBaseVersion ?? revision?.baseVersion)) ?? bases[0];
  const comparable = Boolean(base?.content && content);
  const fragments = !comparable && revision?.changes.length ? revision : null;
  const canCompare = comparable || Boolean(fragments);
  const comparing = canCompare && (!single || !content);
  const file = selected?.upload ?? publishedFile;
  const html = file ? isHtmlFile(file) : getPreviewKind(filePath ?? "") === "html";
  const right = useMemo(() => content && contentText(content), [content]);
  const left = useMemo(() => comparing && base?.content ? contentText(base.content) : undefined, [comparing, base?.content]);
  const canDownload = Boolean(onDownloadVersion && (content || (renderVersion && !fragments) || (html && selected?.upload?.blobId)));

  function showContent(item: typeof entries[number]) {
    if (currentBlob && !loaded.has(currentBlob)) {
      return <div role="status" className="flex items-center justify-center gap-2 p-8"><Spinner />{t("正在读取版本…", "Reading version…")}</div>;
    }
    if (fragments && comparing) return <TaskFileRevisionDiff revision={fragments} />;
    if (html && right == null) {
      return item.upload?.blobId ? <TaskFilePagedText file={item.upload} allowDownload={false} />
        : <p role="status">{t("此版本的源码不可用。", "Source is unavailable for this version.")}</p>;
    }
    if (right == null) return renderVersion?.(item.version) ?? <p role="status">{t("此版本没有可读取的正文。", "No document content was saved for this version.")}</p>;
    if (left == null || left === right || needsPagedRevision(left) || needsPagedRevision(right)) {
      return <TaskFileVersionText after={right} baseVersion={base?.version} before={left === right ? undefined : left} source={html} version={item.version} />;
    }
    return <TaskFileRevisionDiff comparison={{ before: left, after: right, baseVersion: base!.version, version: item.version }} />;
  }

  return <aside aria-label={ui("文件版本记录")} className="task-file-revisions flex h-full min-h-0 min-w-0 flex-col" onKeyDown={event => {
    if (event.key === "Escape" && !event.defaultPrevented && !baseSelectOpen) {
      event.stopPropagation();
      onClose();
    }
  }}>
    <header className="flex flex-wrap shrink-0 items-center gap-2 p-4">
      <strong>{ui("文件历史")}</strong>
      {selected && <span className="text-sm text-muted-foreground">v{selected.version} · {t("只读", "Read only")}</span>}
      <div className="ml-auto flex flex-wrap items-center gap-1">
        {selected && onDownloadVersion && canDownload && <Button onClick={() => onDownloadVersion(selected.version)} size="sm" variant="outline">
          <Download />{t("下载", "Download")} v{selected.version}
        </Button>}
        <Button aria-label={ui("关闭版本记录")} onClick={onClose} size="icon-sm" variant="ghost"><X data-icon="inline-start" /></Button>
      </div>
    </header>
    <Separator />
    {selected ? <Tabs.Root activationMode="manual" className="task-file-revisions-layout" onValueChange={id => {
      selectVersion(Number(id)); setCustomBaseVersion(null);
    }} orientation="vertical" value={String(selected.version)}>
      <main className="flex min-h-0 min-w-0 flex-col">
        <Tabs.Content className="flex min-h-0 flex-1 flex-col px-4 pb-4 outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring" key={selected.version} value={String(selected.version)}>
          <div className="flex shrink-0 flex-wrap items-center justify-between gap-x-4 gap-y-1 py-3">
            {filePath && <div className="flex min-w-0 items-center gap-2 text-muted-foreground"><FileText aria-hidden="true" className="size-4 shrink-0" /><span className="min-w-0 break-words">{filePath}</span></div>}
            {comparing && <div className="ml-auto flex items-center gap-1.5 text-xs font-medium whitespace-nowrap">
              <span className="text-muted-foreground">{t("版本对比", "Compare versions")}</span>
              {bases.length > 1 ? <Select onOpenChange={setBaseSelectOpen} onValueChange={value => setCustomBaseVersion(value === null ? null : Number(value))} open={baseSelectOpen} value={String(base?.version)}>
                <SelectTrigger aria-label={t("选择对照起点版本", "Select comparison start version")} size="sm"><SelectValue>v{base?.version}</SelectValue></SelectTrigger>
                <SelectContent align="start" alignItemWithTrigger={false}>
                  {bases.map(item => <SelectItem key={item.version} value={String(item.version)}>v{item.version}</SelectItem>)}
                </SelectContent>
              </Select> : <span>v{base?.version ?? revision?.baseVersion}</span>}
              <ArrowRight aria-hidden="true" size={13} /><span>v{selected.version}</span>
            </div>}
            {canCompare && content && <Button className={comparing ? undefined : "ml-auto"} size="sm" variant="outline" onClick={() => setSingle(!single)}>{single ? t("对比版本", "Compare versions") : t("查看全文", "View full text")}</Button>}
          </div>
          {left != null && left === right && <p className="mb-2 text-xs text-muted-foreground" role="status">{html
            ? t("这两个版本的源码相同。", "The source is the same in both versions.")
            : t("这两个版本的文字相同。", "The text is the same in both versions.")}</p>}
          <div className="min-h-0 flex-1" key={`${base?.version}:${selected.version}:${comparing}`}>
            <Suspense fallback={<div className="flex items-center justify-center gap-2 p-8" role="status"><Spinner /><span>{ui("正在加载差异")}</span></div>}>{showContent(selected)}</Suspense>
          </div>
        </Tabs.Content>
      </main>
      <Separator orientation="vertical" />
      <aside aria-label={ui("更新历史")} className="flex min-h-0 min-w-0 flex-col">
        <ScrollArea className="task-file-revisions-list-scroll min-h-0 flex-1">
          <Tabs.List aria-label={ui("更新历史")} className="flex flex-col gap-2 p-3">
            {entries.map(item => {
              const itemRevision = item.revision;
              return <Tabs.Trigger asChild key={item.version} value={String(item.version)}>
                <Button className="h-auto w-full justify-start gap-2 whitespace-normal p-3 text-left" variant={selected.version === item.version ? "secondary" : "ghost"}>
                  {itemRevision && <PersonAvatar name={itemRevision.author} personId={itemRevision.author} profilePreviewFocusable={false} size="sm" />}
                  <span className="flex min-w-0 flex-1 flex-col gap-1">
                    <span className="flex min-w-0 items-center gap-2">{itemRevision && <PersonName className="min-w-0 flex-1 truncate" name={itemRevision.author} personId={itemRevision.author} showProfilePreview={false} />}<Badge variant="outline">v{item.version}</Badge></span>
                    {itemRevision && <time className="text-xs font-normal text-muted-foreground" dateTime={itemRevision.createdAt} title={formatDisplayDateTime(itemRevision.createdAt, { locale, year: "always" }) ?? undefined}>{formatDisplayDateTime(itemRevision.createdAt, { locale }) ?? "—"}</time>}
                    {item.version === version && <span className="text-xs font-normal text-muted-foreground">{ui("当前版本")}</span>}
                  </span>
                </Button>
              </Tabs.Trigger>;
            })}
          </Tabs.List>
        </ScrollArea>
      </aside>
    </Tabs.Root> : selectedVersion !== undefined ? <p className="p-4 text-muted-foreground" role="status">{t("找不到版本", "Version unavailable")} v{selectedVersion}</p> : <Empty className="flex-1"><EmptyHeader><EmptyMedia variant="icon"><History /></EmptyMedia><EmptyTitle>{ui("还没有修改记录")}</EmptyTitle><EmptyDescription>{ui("编辑并保存后会显示在这里。")}</EmptyDescription></EmptyHeader></Empty>}
  </aside>;
}
