import React, { useEffect, useState } from "react";
import { ChevronLeft, ChevronRight } from "lucide-react";
import { TaskFileDownload } from "@/features/tasks/files/components/TaskFileDownload";
import { readDiscussionBlob } from "@/features/tasks/files/lib/discussion-uploads";
import { readTaskTextPage, taskTextPageCount } from "@/features/tasks/files/lib/task-file-text-pages";
import { useI18n } from "@/shared/i18n/I18nProvider";
import type { TaskFileNode } from "@/shared/model/task-model";
import { Button } from "@/shared/ui/button";
import { Input } from "@/shared/ui/input";
import { Spinner } from "@/shared/ui/spinner";

type Props = { file: TaskFileNode; allowDownload?: boolean };

export function TaskFilePagedText({ file, allowDownload = true }: Props) {
  return <PagedReader key={JSON.stringify([file.id, file.version, file.blobId])} file={file} allowDownload={allowDownload} />;
}

function PagedReader({ file, allowDownload }: Props) {
  const { locale } = useI18n();
  const t = (zh: string, en: string) => locale === "en" ? en : zh;
  const [page, setPage] = useState(1);
  const [jump, setJump] = useState("1");
  const [attempt, setAttempt] = useState(0);
  const [source, setSource] = useState<Blob>();
  const [result, setResult] = useState<{ page: number; text: string }>();
  const [error, setError] = useState<"missing" | "read">();
  const count = taskTextPageCount(source?.size ?? file.sizeBytes ?? 0);
  const goto = (target: number) => {
    const next = Number.isSafeInteger(target) && target >= 1 && target <= count ? target : page;
    setJump(String(next));
    if (page !== next) {
      setError(undefined);
      setPage(next);
    }
  };

  useEffect(() => {
    let active = true;
    const read = async () => {
      const original = source ?? (file.blobId && await readDiscussionBlob(file.blobId));
      if (!active) return;
      if (!original) { setError("missing"); return; }
      if (!source) { setSource(original); return; }
      const text = await readTaskTextPage(original, page);
      if (active) setResult({ page, text });
    };
    void read().catch(() => { if (active) setError("read"); });
    return () => { active = false; };
  }, [file.blobId, source, page, attempt]);

  const retry = () => {
    setSource(undefined);
    setError(undefined);
    setAttempt(n => n + 1);
  };

  return <section className="flex h-full min-h-0 w-full flex-col gap-3" aria-label={t("分段查看原文", "Read original in sections")}>
    {source && <div className="flex shrink-0 flex-wrap items-center gap-1 text-sm text-muted-foreground">
      <span className="mr-2">{t("原文", "Original")}</span>
      <Button aria-label={t("上一段", "Previous section")} disabled={page <= 1} size="icon-sm" variant="ghost" type="button" onClick={() => goto(page - 1)}><ChevronLeft /></Button>
      <Input className="h-8 w-21 px-2 text-center" type="number" inputMode="numeric" min={1} max={count} aria-label={t("段号", "Section number")} value={jump}
        onChange={event => setJump(event.currentTarget.value)}
        onKeyDown={event => {
          if (event.key === "Enter") { event.preventDefault(); goto(Number(jump)); }
        }} />
      <span className="tabular-nums">/ {count}</span>
      <Button aria-label={t("下一段", "Next section")} disabled={page >= count} size="icon-sm" variant="ghost" type="button" onClick={() => goto(page + 1)}><ChevronRight /></Button>
      <Button type="button" size="sm" variant="outline" onClick={() => goto(Number(jump))}>{t("跳转", "Go")}</Button>
    </div>}
    {error ? <div className="flex flex-wrap items-center justify-center gap-2 p-4 text-sm" role="alert">
      {error === "missing" ? t("当前版本的原件已不可用。", "This version’s original is unavailable.") :
        <>{t("暂时无法读取原文。", "Unable to load the original right now.")}<Button size="sm" variant="outline" type="button" onClick={retry}>{t("重试", "Retry")}</Button>
        {allowDownload && <TaskFileDownload file={file} />}</>}
    </div> : result?.page === page ?
      <pre key={page} className="m-0 min-h-0 flex-1 overflow-auto overscroll-contain font-mono text-sm leading-relaxed whitespace-pre-wrap [overflow-wrap:anywhere]" tabIndex={0}
        aria-label={t(`原文第 ${page} 段，共 ${count} 段`, `Original section ${page} of ${count}`)}>{result.text}</pre> :
      <div className="flex items-center justify-center gap-2 p-4 text-sm" role="status"><Spinner />{t("正在读取原文…", "Loading original…")}</div>}
  </section>;
}
