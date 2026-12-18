import { useI18n } from "@/shared/i18n/I18nProvider";
import { useProgressCopy } from "@/features/tasks/i18n/progress-copy";
import { useGlobalUi } from "@/shared/i18n/global-ui";
import React from "react";
import { ChevronDown } from "lucide-react";
import { getTaskProgressDisplay, type TaskProgressContext } from "@/features/tasks/lib/task-progress-display";
import { TaskProgressOverview } from "@/features/tasks/components/TaskProgressOverview";
import { TaskProgressStage } from "@/features/tasks/components/TaskProgressStage";
import { TaskProgressRefresh } from "@/features/tasks/components/TaskProgressRefresh";
import { getTaskWorkloadProjection } from "@/features/tasks/lib/task-workload-projection";
import { useTeamTimeZone } from "@/shared/lib/useTeamTimeZone";
import type { TaskBurnUpSeries } from "@/shared/model/task-burn-up";
import { formatEffortPersonDays } from "@/features/tasks/lib/task-effort";
import { type TaskEffortDistributionInput } from "@/features/tasks/lib/task-effort-distribution";
import { TaskBurnUpSparkline } from "@/features/tasks/components/TaskBurnUpSparkline";
import { TaskEffortCost } from "@/features/tasks/components/TaskEffortCost";
import { TaskProgressComparison } from "@/features/tasks/components/TaskProgressComparison";
import { getTaskProgressComparison, type TaskProgressComparisonSeries } from "@/features/tasks/lib/task-progress-comparison";

const partialBasisLabels = [
  ["UNKNOWN_WORK_PROGRESS", "{count} 项工作进度未知"],
  ["MISSING_EFFORT", "{count} 个任务缺少工作量估算"],
  ["STALE_EFFORT", "{count} 个任务的工作量估算已过期"],
] as const;

/** Recorded progress takes precedence; selected demo tasks may show an isolated pace comparison. */
export function TaskWorkloadSummary({ compact = false, progressTask, comparison, completedMinutesByTaskId, progressComparisonsByTaskId, effortTasks = [], hasSubtasks = effortTasks.length > 1, onOpenTask, onRepredict, headingAction, needsReview = false, series }: {
  compact?: boolean;
  headingAction?: React.ReactNode;
  comparison?: TaskProgressComparisonSeries;
  progressTask?: TaskProgressContext;
  completedMinutesByTaskId?: Readonly<Record<string, number | null>>;
  progressComparisonsByTaskId?: Readonly<Record<string, TaskProgressComparisonSeries | undefined>>;
  effortTasks?: TaskEffortDistributionInput[];
  hasSubtasks?: boolean;
  onOpenTask?: (taskId: string) => void;
  onRepredict?: () => Promise<void>;
  needsReview?: boolean;
  series?: TaskBurnUpSeries;
}) {
  const ui = useGlobalUi();
  const timeZone = useTeamTimeZone();
  const { locale } = useI18n();
  const p = useProgressCopy();
  const projection = getTaskWorkloadProjection({timeZone,comparison,progressTask,completedMinutesByTaskId,progressComparisonsByTaskId,effortTasks,hasSubtasks,series});
  const { assessment, mode, effort, comparison:summaryComparison, display } = projection;
  const { ratio, partialBasis } = display;
  const hasPartialEstimate = ratio !== null && Number.isFinite(ratio) && ratio >= 0 && ratio <= 1 && Boolean(partialBasis?.length);
  const basisGaps = hasPartialEstimate ? partialBasisLabels.flatMap(([code, label]) => {
    const count = new Set(partialBasis?.filter(item => item.code === code).map(item => item.taskId)).size;
    return count ? [{ code, label: ui(label, { count }) }] : [];
  }) : [];
  const basisNote = basisGaps.length ? <details className="task-ai-partial-basis">
    <summary>
      <span>{ui("依据不完整")} · {basisGaps.length === 1 ? ui("1 项说明") : ui("{count} 项说明", { count: basisGaps.length })}</span>
      <ChevronDown aria-hidden="true" size={14} />
      {ratio === 1 && <span>{ui("该估值仅反映已纳入的工作。")}</span>}
    </summary>
    <ul>{basisGaps.map(({ code, label }) => <li key={code}>{label}</li>)}</ul>
  </details> : null;
  const predictionAction = headingAction ?? (onRepredict && progressTask?.status !== "已完成" && progressTask?.status !== "已取消"
    ? <TaskProgressRefresh onRepredict={onRepredict}/> : undefined);
  const effortDays = formatEffortPersonDays(effort.knownMinutes, locale);
  const effortSummary = effort.state === "available" ? ui("预计投入 {0}", {0: effortDays})
    : effort.state === "partial" ? ui("已估部分 {0}", {0: effortDays})
      : effort.state === "stale" ? ui("预计投入 需重估")
        : effort.state === "invalid" ? ui("预计投入 待核对") : ui("预计投入 待估算");
  const breakdown = hasSubtasks && !compact ? <TaskEffortCost
    completedMinutesByTaskId={completedMinutesByTaskId}
    progressComparisonsByTaskId={series?.source === "recorded" ? undefined : progressComparisonsByTaskId}
    comparisonAsOf={comparison?.asOf}
    onOpenTask={onOpenTask}
    mode={mode}
    presentation="summary"
    showDistribution
    tasks={effortTasks}
  /> : null;
  // Estimates (including the creation baseline) are not progress history.
  const comparisonModel = summaryComparison?.source === "recorded" || series?.source !== "recorded"
    ? getTaskProgressComparison(summaryComparison, timeZone) : null;
  const hasCurrentAiAssessment = summaryComparison?.source === "recorded" && (display.aiAssessment?.completedMinutes ?? 0) > 0;
  const hasProgress = comparisonModel
    ? hasCurrentAiAssessment || comparisonModel.historyShowsCompletion && comparisonModel.history.some(point => point.completedMinutes > 0)
    : assessment.burnUp.points.some(point => point.completedHours !== null && point.completedHours > 0);
  if (!hasProgress) return <section aria-label={ui("任务进度")}>
    <TaskProgressStage model={display} action={predictionAction} unavailableLabel="暂无法判断进度"/>
    {basisNote}
    {!compact && <p className="task-completion-effort-total">{effortSummary}</p>}
    {breakdown}
    {assessment.state === "invalid" && <p className="task-burnup-state">{ui("数据待核对")}</p>}
    {display.scheduleIssue && <p className="task-schedule-error" role="status">{p(display.scheduleIssue)}{ui("请重新设置截止时间。")}</p>}
  </section>;
  if (summaryComparison && comparisonModel) return <>
    <TaskProgressComparison compact={compact} headingAction={predictionAction} progressTask={progressTask}
      breakdown={breakdown} currentScopeMinutes={summaryComparison.source === "recorded" ? display.total : effort.totalMinutes} currentEstimateLabel={effortSummary}
      presentation={{ display, historyLabel: hasPartialEstimate ? "上次记录" : undefined }} series={summaryComparison} />
    {basisNote}
  </>;
  // Keep saved burn-up history while giving every Demo task the same status semantics.
  // Standalone history has no task model; adapt its existing ratio only for the summary.
  const stageDisplay = compact && !progressTask && !hasPartialEstimate ? getTaskProgressDisplay({
    timeZone,
    scopeMinutes:assessment.scopeHours === null ? null : assessment.scopeHours * 60,
    completedMinutes:assessment.progressRatio === null || assessment.completedHours === null ? null : assessment.completedHours * 60,
  }) : display;
  const progress = compact ? <TaskProgressStage model={stageDisplay} action={predictionAction} unavailableLabel="暂无法判断进度"/> : progressTask || hasPartialEstimate ? <>
    <div className="task-burnup-heading"><span>{ui("完成进度")}</span>{predictionAction}</div>
    <TaskProgressOverview model={display} showSchedule={false} />
    {breakdown}
  </> : undefined;
  return <>
    <TaskBurnUpSparkline compact={compact} assessment={assessment} breakdown={breakdown} effortSummary={effortSummary} needsReview={needsReview} progress={progress} timing={progressTask || hasPartialEstimate ? display : undefined} />
    {basisNote}
  </>;
}
