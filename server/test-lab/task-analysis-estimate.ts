import { taskProgressPercent } from '../../src/features/tasks/lib/task-progress-percent.ts';

type CriterionAssessment = { criterionId: string | null; percent: number | null };
type WeightedAnalysisInput = {
  taskId?: string | null;
  tasks?: { id: string; criteria?: { items?: { id: string | null }[] } }[];
  analysisContext?: WeightedAnalysisInput;
  criterionEwdMinutes?: Record<string, number>;
};

export function getWeightedAnalysisProgress(input: WeightedAnalysisInput, assessments: CriterionAssessment[] | undefined) {
  const weights = input.criterionEwdMinutes;
  const criteria = (input.analysisContext?.tasks ?? input.tasks)?.find(task => task.id === input.taskId)?.criteria?.items;
  if (!weights || !criteria?.length || !Array.isArray(assessments) || criteria.length !== assessments.length) return null;
  const byId = new Map(assessments.map(item => [item?.criterionId, item?.percent]));
  let total = 0;
  let completed = 0;
  for (const { id } of criteria) {
    if (!id) return null;
    const minutes = weights[id];
    const percent = byId.get(id);
    if (!Number.isFinite(minutes) || minutes < 0 || percent == null || ![0, 25, 50, 75, 100].includes(percent)) return null;
    total += minutes;
    completed += minutes * percent / 100;
  }
  return total > 0 ? { total, completed, percent: completed / total * 100 } : null;
}

/** Recompute the display values from the identified weights, preserving the model's raw response for review. */
export function applyWeightedAnalysisProgress(output: any, input: WeightedAnalysisInput): unknown {
  const progress = output?.result?.progress;
  const weighted = getWeightedAnalysisProgress(input, output?.result?.criterionAssessments);
  if (!weighted || progress?.state !== 'current') return output;
  const {total, completed, percent} = weighted;
  const changed = progress.totalEwdMinutes !== total || progress.completedEwdMinutes !== completed
    || typeof progress.completionPercent !== 'number' || Math.abs(progress.completionPercent-percent)>1e-8;
  if (!changed) return output;
  const next = { ...progress, totalEwdMinutes:total, completedEwdMinutes:completed, completionPercent:percent,
    knownCompletedEwdMinutes:completed, unconfirmedEwdMinutes:0, displayPercent:taskProgressPercent(percent),
    reason:`按当前有效估算和逐条完成标准的评估加权计算，完成量为 ${completed} 分钟，总量为 ${total} 分钟。`,
  };
  if (progress.comparison?.aiAssessment) {
    const replay = progress.comparison.historyBasis === 'activity_replay';
    next.comparison = { ...progress.comparison,
      ...(!replay ? {explanation:'历史沿用已保存的工作量记录，当前 AI 分析按完成标准的 EWD 加权计算。'} : {}),
      aiAssessment:{ ...progress.comparison.aiAssessment, scopeMinutes:total, completedMinutes:completed, completionPercent:percent,
        basis:'根据当前有效 EWD 和逐条完成标准评估计算。' },
    };
    const latest = next.comparison.workload?.at(-1);
    const trend = next.comparison.forecastTrend;
    const anchoredInSavedHistory = latest?.scopeMinutes === total && Boolean(latest.scopeVersion)
      && trend?.asOf === latest.at && trend.scopeVersion === latest.scopeVersion
      && trend.startMinutes === latest.completedMinutes && Boolean(trend.points?.length);
    if (!replay && next.comparison.timing?.forecastOn && !anchoredInSavedHistory) {
      next.comparison.timing = { ...next.comparison.timing, forecastOn:null, basis:'当前完成量已校正，预计完成日待重新推算。' };
      delete next.comparison.forecastTrend;
    }
  }
  return { ...output, result:{ ...output.result, progress:next } };
}
