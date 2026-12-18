import React, { useLayoutEffect, useMemo, useRef, useState } from "react";
import { ChevronLeft, ChevronRight } from "lucide-react";
import { useI18n } from "@/shared/i18n/I18nProvider";
import { Button } from "@/shared/ui/button";
import { Input } from "@/shared/ui/input";
import { firstChangedRevisionPage, REVISION_PAGE_SIZE, revisionChangeRange, revisionPage } from "@/features/tasks/files/lib/task-file-revision-diff";

type Props = { version: number; after: string; before?: string; baseVersion?: number; source?: boolean };

/** Keep the complete original available, rendering at most one bounded section per side. */
export function TaskFileVersionText({ version, after, baseVersion, before, source }: Props) {
  const { locale } = useI18n();
  const t = (zh: string, en: string) => locale === "en" ? en : zh;
  const count = Math.max(1, Math.ceil(Math.max(before?.length ?? 0, after.length) / REVISION_PAGE_SIZE));
  const first = useMemo(() => before == null ? 0 : firstChangedRevisionPage(before, after), [before, after]);
  const [requested, setRequested] = useState(first);
  const page = Math.min(requested, count - 1);
  const left = before === undefined ? undefined : revisionPage(before, page);
  const right = revisionPage(after, page);
  const range = left != null && left !== right ? revisionChangeRange(left, right) : null;
  const frame = useRef<HTMLDivElement>(null);
  const revealChange = () => {
    const viewport = frame.current;
    const mark = viewport?.querySelector("mark");
    if (mark && viewport) viewport.scrollTop += mark.getBoundingClientRect().top - viewport.getBoundingClientRect().top - 100;
  };
  useLayoutEffect(revealChange, [page, left, right]);
  function renderRange(text: string, side: "left" | "right") {
    if (!text) return <span className="text-muted-foreground">{count === 1 ? t("正文为空", "Empty document") : t("本段没有内容", "No text in this section")}</span>;
    if (!range) return text;
    const { start, end } = range;
    const finish = text.length - end;
    return <>{text.slice(0, start)}<mark className="text-inherit" style={{ backgroundColor: side === "left" ? "var(--ad-task-status-failed-soft)" : "var(--ad-task-status-success-soft)" }}>{text.slice(start, finish)}</mark>{text.slice(finish)}</>;
  }
  const section = (text: string, number: number, side: "left" | "right") =>
    <div className="min-w-0 flex-1">
      {before !== undefined && <div className="sticky top-0 border-b bg-background px-3 py-2 text-xs font-medium">v{number}</div>}
      <pre className={`m-0 p-3 text-sm leading-6 whitespace-pre-wrap [overflow-wrap:anywhere] ${source ? "font-mono" : "font-sans"}`}>
        {renderRange(text, side)}
      </pre>
    </div>;
  return <div className="flex h-full min-h-0 flex-col gap-2">
    {(count > 1 || before !== undefined) && <div className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
      {before !== undefined && <span>{t("按相同字符区间并排查看，底色标记有变化的区间。", "Showing equal-size text sections side by side. Changed sections are shaded.")}</span>}
      {count > 1 && <div className="ml-auto flex flex-wrap items-center gap-1">
        {before !== undefined && <Button size="xs" variant="ghost" onClick={() => page === first ? revealChange() : setRequested(first)}>{t("首处变化", "First change")}</Button>}
        <Button aria-label={t("上一段", "Previous section")} disabled={page === 0} size="icon-sm" variant="ghost" onClick={() => setRequested(page - 1)}><ChevronLeft /></Button>
        <Input aria-label={t("跳转到段落", "Go to section")} className="h-7 w-16 px-1 text-center" key={page} type="number" min={1} max={count} defaultValue={page + 1}
          onBlur={event => { event.currentTarget.value = String(page + 1); }}
          onKeyDown={event => {
            if (event.key !== "Enter") return;
            event.preventDefault();
            const n = event.currentTarget.valueAsNumber;
            if (Number.isInteger(n) && n >= 1 && n <= count) setRequested(n - 1);
            else event.currentTarget.value = String(page + 1);
          }} />
        <span aria-live="polite">/ {count}</span>
        <Button aria-label={t("下一段", "Next section")} disabled={page + 1 >= count} size="icon-sm" variant="ghost" onClick={() => setRequested(page + 1)}><ChevronRight /></Button>
      </div>}
    </div>}
    <div className="flex min-h-0 flex-1 divide-x overflow-auto rounded-lg border" key={page} ref={frame} tabIndex={0}>
      {left !== undefined && section(left, baseVersion!, "left")}
      {section(right, version, "right")}
    </div>
  </div>;
}
