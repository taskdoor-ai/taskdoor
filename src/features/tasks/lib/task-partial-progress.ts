import { getTaskEffortDistribution, type TaskEffortDistribution, type TaskEffortDistributionInput } from "@/features/tasks/lib/task-effort-distribution";
import type { TaskPartialProgressEstimate, TaskPartialProgressGap, TaskProgressComparisonSeries } from "@/features/tasks/lib/task-progress-comparison";
import { getTaskProgressDisplay, type TaskProgressContext } from "@/features/tasks/lib/task-progress-display";

export { readTaskPartialProgressEstimate } from "@/features/tasks/lib/task-progress-comparison";

/** Calculates a current estimate from available leaf observations without creating a history point. */
export function getTaskPartialProgressEstimate({
  effortTasks, progressTask, progressComparisonsByTaskId, completedMinutesByTaskId, timeZone, mode = "detail", effort,
}: {
  effortTasks: readonly TaskEffortDistributionInput[];
  progressTask?: TaskProgressContext;
  progressComparisonsByTaskId?: Readonly<Record<string, TaskProgressComparisonSeries | undefined>>;
  completedMinutesByTaskId?: Readonly<Record<string, number | null>>;
  timeZone?: string;
  mode?: "detail" | "example";
  effort?: TaskEffortDistribution;
}): TaskPartialProgressEstimate | undefined {
  const distribution = effort ?? getTaskEffortDistribution(effortTasks, mode);
  if (distribution.state === "invalid" || ![progressTask, ...effortTasks].some(task => task?.completionCriteria?.some(criterion => criterion.trim()))) return undefined;

  const gaps: TaskPartialProgressGap[] = [];
  let scopeMinutes = 0;
  let completedMinutes = 0;
  let hasKnownProgress = false;
  for (const [index, row] of distribution.rows.entries()) {
    if (row.minutes === null) {
      gaps.push({ code: row.state === "stale" ? "STALE_EFFORT" : "MISSING_EFFORT", taskId: row.id });
      continue;
    }
    scopeMinutes += row.minutes;
    const task = effortTasks[index];
    const series = progressComparisonsByTaskId?.[row.id];
    const display = getTaskProgressDisplay({
      timeZone, series, task: { ...task, status: undefined, completedAt: undefined },
      scopeMinutes: row.minutes,
      completedMinutes: series ? undefined : completedMinutesByTaskId?.[row.id] ?? null,
    });
    const amount = display.aiAssessment?.scopeMinutes === row.minutes
      && display.aiAssessment.scopeVersion === display.historySeries?.workload.at(-1)?.scopeVersion
      ? display.aiAssessment.completedMinutes : display.currentMinutes;
    if (amount === null || display.partialBasis) {
      gaps.push({ code: "UNKNOWN_WORK_PROGRESS", taskId: row.id });
      continue;
    }
    hasKnownProgress = true;
    completedMinutes += amount;
  }
  if (!gaps.length || !hasKnownProgress || !Number.isSafeInteger(scopeMinutes) || scopeMinutes <= 0) return undefined;
  return { scopeMinutes, completedMinutes, gaps };
}
