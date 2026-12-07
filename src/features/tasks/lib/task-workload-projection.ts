import { getTaskProgressDisplay, type TaskProgressContext } from "@/features/tasks/lib/task-progress-display";
import { rollupProgressForecast } from "@/ai/mock/data/taskProgressHistory";
import type { TaskBurnUpSeries } from "@/shared/model/task-burn-up";
import { getTaskEffortDistribution, type TaskEffortDistributionInput } from "@/features/tasks/lib/task-effort-distribution";
import { getTaskProgressAssessment } from "@/features/tasks/lib/task-progress-assessment";
import { getTaskProgressComparison, type TaskProgressComparisonSeries } from "@/features/tasks/lib/task-progress-comparison";
import { getTaskPartialProgressEstimate, readTaskPartialProgressEstimate } from "@/features/tasks/lib/task-partial-progress";

/** Shared evidence projection for the progress chart and the current-situation analysis. */
export function getTaskWorkloadProjection({ comparison, progressTask, completedMinutesByTaskId, progressComparisonsByTaskId, effortTasks = [], hasSubtasks = effortTasks.length > 1, series, timeZone }: {
  timeZone?: string;
  comparison?: TaskProgressComparisonSeries;
  progressTask?: TaskProgressContext;
  completedMinutesByTaskId?: Readonly<Record<string, number | null>>;
  progressComparisonsByTaskId?: Readonly<Record<string, TaskProgressComparisonSeries | undefined>>;
  effortTasks?: TaskEffortDistributionInput[];
  hasSubtasks?: boolean;
  series?: TaskBurnUpSeries;
}) {
  const assessment = getTaskProgressAssessment(series, effortTasks);
  const mode: "example" | "detail" = assessment.source === "example"
    || (series?.source !== "recorded" && comparison?.source === "example" && getTaskProgressComparison(comparison, timeZone)) ? "example" : "detail";
  const effort = getTaskEffortDistribution(effortTasks, mode);
  const recorded = series?.source === "recorded";
  const partialMode = mode === "example" || Object.values(progressComparisonsByTaskId ?? {}).some(item => item?.source === "example")
    ? "example" : "detail";
  const partialEstimate = readTaskPartialProgressEstimate(comparison?.partialEstimate)
    ?? (hasSubtasks && (!recorded || assessment.progressRatio === null) ? getTaskPartialProgressEstimate({
      effortTasks, progressTask, progressComparisonsByTaskId, completedMinutesByTaskId, timeZone,
      mode: partialMode, effort: partialMode === mode ? effort : undefined,
    }) : undefined);
  const childProgress = hasSubtasks ? effort.rows.map(row => getTaskProgressDisplay({timeZone, series:progressComparisonsByTaskId?.[row.id],
    task:effortTasks.find(task => task.id === row.id),scopeMinutes:row.minutes,
    completedMinutes:progressComparisonsByTaskId?.[row.id] ? undefined : completedMinutesByTaskId?.[row.id] ?? null,
    expectedAsOf:comparison?.asOf})) : [];
  const aggregate = childProgress.length > 0 && effortTasks.some(task => task.status)
    ? childProgress.every(item => item.currentMinutes !== null) ? childProgress.reduce((sum,item)=>sum+item.currentMinutes!,0) : null : undefined;
  // Project the latest leaf observations at one date, without rewriting saved fixture history.
  let summaryComparison = comparison;
  if (!partialEstimate && comparison?.source === "example" && aggregate != null && effort.totalMinutes === comparison.workload.at(-1)?.scopeMinutes) {
    const asOf = [comparison.asOf,...childProgress.map(item=>item.asOf)].sort().at(-1)!;
    const point = {...comparison.workload.at(-1)!,at:asOf,completedMinutes:Math.round(aggregate),note:"按叶子当前完成量汇总；原 AI 快照保留"};
    summaryComparison = {...comparison,asOf,workload:asOf > comparison.asOf ? [...comparison.workload,point] : [...comparison.workload.slice(0,-1),point],
    };
    const observations = childProgress.map((item): TaskProgressComparisonSeries | undefined => {
      if (!item.historySeries) return undefined;
      const saved = item.historySeries, latest = saved.workload.at(-1)!;
      const point = {...latest, completedMinutes: Math.round(item.currentMinutes!)};
      return {...saved, workload: [...saved.workload.slice(0,-1), point],
        timing: {...saved.timing, forecastOn:item.forecastOn, completedOn:item.completedOn ?? undefined},
        forecastTrend:item.forecastOn ? saved.forecastTrend : undefined};
    });
    const remaining = childProgress.filter(item => item.currentMinutes !== item.total);
    const forecastOn = remaining.length && remaining.every(item=>item.forecastOn && item.forecastOn>=asOf)
      ? remaining.map(item=>item.forecastOn!).sort().at(-1)! : null;
    summaryComparison.timing={...comparison.timing,forecastOn};
    summaryComparison.forecastTrend = observations.every((item): item is TaskProgressComparisonSeries => Boolean(item))
      ? rollupProgressForecast(observations,point) : undefined;
  }
  const fallbackDisplay = getTaskProgressDisplay({timeZone, task:progressTask,
    scopeMinutes:recorded && assessment.scopeHours !== null ? assessment.scopeHours * 60 : effort.totalMinutes,
    completedMinutes:recorded ? assessment.completedHours === null ? null : assessment.completedHours * 60 : aggregate ?? null,
    sourceLabel:!recorded && aggregate !== undefined ? "子任务汇总" : undefined});
  const display = partialEstimate
    ? getTaskProgressDisplay({ timeZone, task: progressTask, series: summaryComparison, partialEstimate })
    : summaryComparison?.source === "recorded" && getTaskProgressComparison(summaryComparison, timeZone)
    ? getTaskProgressDisplay({timeZone,series:summaryComparison,task:progressTask,scopeMinutes:effort.totalMinutes ?? undefined})
    : series?.source !== "recorded" && summaryComparison && getTaskProgressComparison(summaryComparison, timeZone)
    ? getTaskProgressDisplay({timeZone,series:summaryComparison,task:progressTask,scopeMinutes:effort.totalMinutes,completedMinutes:aggregate,sourceLabel:aggregate !== undefined ? "子任务汇总" : undefined})
    : fallbackDisplay;
  return { assessment, mode, effort, aggregate, comparison:summaryComparison, display };
}
