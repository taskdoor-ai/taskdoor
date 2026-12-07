import { taskCalendarDate } from '../../src/shared/lib/date-time-format.ts';

type AnalysisSchemaTask = {
  id: string;
  createdAt?: string;
  criteria?: { items?: unknown[] };
  effortBaseline?: { at?: string; minutes?: number } | null;
};
type AnalysisSchemaInput = {
  requestId?: string;
  taskId?: string | null;
  timezone?: string;
  inputVersions?: Record<string, unknown>;
  sources?: Array<{ ref?: string }>;
  context?: { sourceRefs?: Array<{ id?: string }>; discussions?: Array<{ id?: string }> };
  analysisContext?: { tasks?: AnalysisSchemaTask[] };
  tasks?: AnalysisSchemaTask[];
  evidence?: Array<{ content?: string; readState?: string }>;
  progressHistory?: { points?: AnalysisWorkloadPoint[]; historyBasis?: 'done_leaf_effort' };
  activityReplay?: { days?: ActivityReplayDay[] };
};

type ActivityReplayDay = {
  at: string;
  scopeVersion: string;
  criteriaVersion: number;
  effortVersion: number;
  criterionEwdMinutes: Record<string, number>;
  evidenceRefs: string[];
  connectToPrevious: boolean;
  confirmedCriterionIds?: string[];
  confirmationOnly?: boolean;
  criterionAiPercents?: Record<string, 0 | 25 | 50 | 75 | 100>;
  taskConfirmed?: boolean;
  scopeMinutes?: number;
};
type AnalysisWorkloadPoint = { at: string; scopeMinutes: number; completedMinutes: number; scopeVersion?: string | null };
const isMinutes = (value: unknown): value is number => typeof value === 'number' && Number.isSafeInteger(value) && value >= 0;
const isDate = (value: unknown): value is string => typeof value === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(value);
const isRecordedPoint = (point: AnalysisWorkloadPoint | null | undefined) => Boolean(point && isDate(point.at)
  && isMinutes(point.scopeMinutes) && isMinutes(point.completedMinutes) && point.completedMinutes <= point.scopeMinutes);

function readAnalysisEvidenceRecords(input?: AnalysisSchemaInput) {
  return (input?.evidence ?? []).flatMap(evidence => {
    if (evidence.readState === 'unavailable') return [];
    try {
      const record: unknown = JSON.parse(evidence.content ?? '');
      return record && typeof record === 'object' && !Array.isArray(record) ? [record as Record<string, any>] : [];
    } catch { return []; }
  });
}

export const currentAnalysisChartRule = 'TASK-ANALYSIS-2026-11-20-v22';
export const splitConfirmedAnalysisChartRule = /TASK-ANALYSIS-2026-11-20-v(?:21|22)(?!\d)/;
export const confirmedAnalysisChartRule = /TASK-ANALYSIS-2026-11-20-v(?:19|20|21|22)(?!\d)/;
export const activityAnalysisChartRule = /TASK-ANALYSIS-2026-11-20-v(?:18|19|20|21|22)(?!\d)/;
export const recordedAnalysisChartRule = /TASK-ANALYSIS-(2026-11-19-v17|2026-11-20-v(?:18|19|20|21|22))(?!\d)/;
export const structuredAnalysisProgress = /TASK-ANALYSIS-(2026-10-11-v7|2026-10-14-v(?:8|9|10)|2026-11-10-v(?:11|12|13|14|15)|2026-11-19-v(?:16|17)|2026-11-20-v(?:18|19|20|21|22))(?!\d)/;

/** CLI days are already projected by the caller; keep their values and coverage intact. */
export function hasAnalysisWorkload(input?: AnalysisSchemaInput) {
  const histories = [input?.progressHistory?.points, ...readAnalysisEvidenceRecords(input).map(record => record.workload)];
  return histories.some(points => Array.isArray(points) && points.some(isRecordedPoint));
}

/** The estimate saved at creation is independent of today's estimate and all AI observations. */
export function getAnalysisCreation(input?: AnalysisSchemaInput) {
  const task = (input?.analysisContext?.tasks ?? input?.tasks)?.find(item => item.id === input?.taskId);
  const baseline = task?.effortBaseline;
  const day = taskCalendarDate(baseline?.at, input?.timezone);
  if (day && isMinutes(baseline?.minutes) && baseline.minutes > 0) {
    return { at: day, scopeMinutes: baseline.minutes };
  }
  for (const record of readAnalysisEvidenceRecords(input)) {
    const creation = record.creation;
    if (creation && isDate(creation.at) && isMinutes(creation.scopeMinutes) && creation.scopeMinutes > 0) {
      return { at: creation.at, scopeMinutes: creation.scopeMinutes };
    }
  }
  return null;
}

export function getAnalysisStart(input?: AnalysisSchemaInput) {
  const task = (input?.analysisContext?.tasks ?? input?.tasks)?.find(item => item.id === input?.taskId);
  return taskCalendarDate(task?.createdAt, input?.timezone) ?? getAnalysisCreation(input)?.at ?? null;
}

/** Decoder constraints describe the public proposal contract, never inferred business answers. */
export function analysisResponseSchema(input?: AnalysisSchemaInput, allowUnversionedHistory = false, allowActivityReplay = allowUnversionedHistory, useConfirmedWorkload = allowActivityReplay, separateConfirmedHistory = useConfirmedWorkload) {
  const object = (properties: Record<string, unknown>, required = Object.keys(properties)) => ({
    type: 'object', properties, required, additionalProperties: false,
  });
  const array = (items: unknown) => ({ type: 'array', items });
  const nullable = (schema: unknown) => ({ anyOf: [{ type: 'null' }, schema] });
  const text = { type: 'string' };
  const strings = array(text);
  const number = { type: 'number', minimum: 0 };
  const minutes = { type: 'integer', minimum: 0, maximum: Number.MAX_SAFE_INTEGER };
  const date = { type: 'string', pattern: '^\\d{4}-\\d{2}-\\d{2}$' };
  const version = { type: ['integer', 'null'], minimum: 0 };
  const state = { enum: ['current', 'unknown', 'stale'] };
  const displayPercent = { enum: [0, 25, 50, 75, 100, null] };
  const versions = { type: 'object' };
  const tasks = input?.analysisContext?.tasks ?? input?.tasks ?? [];
  const criterionIds = (items: unknown[] = []) => items.flatMap(item => {
    const id = item && typeof item === 'object' && 'id' in item ? item.id : null;
    return typeof id === 'string' && id.length ? [id] : [];
  });
  // Keep this directory aligned with validateOutput; candidate estimate IDs are not sources.
  const knownRefs = [...new Set([
    input?.requestId,
    ...(input?.sources ?? []).map(source => source.ref),
    ...(input?.context?.sourceRefs ?? []).map(source => source.id),
    ...(input?.context?.discussions ?? []).map(source => source.id),
    ...tasks.flatMap(task => criterionIds(task.criteria?.items)),
  ].filter((ref): ref is string => typeof ref === 'string' && ref.length > 0))];
  const sourceId = knownRefs.length ? { type: 'string', enum: knownRefs } : text;
  const evidenceRefs = { $ref: '#/$defs/evidenceRefs' };
  const currentCriteria = tasks.find(task => task.id === input?.taskId)?.criteria?.items;
  const currentCriterionIds = criterionIds(currentCriteria);
  const criterionId = currentCriterionIds.length ? { enum: [...currentCriterionIds, null] } : { type: ['string', 'null'] };
  const records = readAnalysisEvidenceRecords(input);
  const hasRecordedWorkload = records.some(record => Array.isArray(record.workload) && record.workload.length > 0
    && record.workload.every((point: any) => point && isDate(point.at) && isMinutes(point.scopeMinutes) && isMinutes(point.completedMinutes) && typeof point.scopeVersion === 'string' && point.scopeVersion.length > 0));
  const hasCreation = getAnalysisCreation(input) !== null;
  const allowPartialChart = useConfirmedWorkload && (hasCreation || separateConfirmedHistory && Boolean(input?.activityReplay?.days?.length));
  const hasRecordedStart = hasCreation || records.some(record => isDate(record.timing?.startOn) || isDate(record.startOn));
  const activityReplay = allowActivityReplay && Boolean(input?.activityReplay?.days?.length);
  const hasLedger = allowUnversionedHistory && input?.progressHistory?.historyBasis === 'done_leaf_effort'
    && (!useConfirmedWorkload || Boolean(input.progressHistory.points?.some(isRecordedPoint)));
  const doneLeafHistory = hasLedger && !activityReplay;
  const hasSchedule = !doneLeafHistory && (!allowUnversionedHistory || hasRecordedWorkload) && records.some(record => Array.isArray(record.executionSchedule) && record.executionSchedule.length > 0
    && record.executionSchedule.every((point: any) => point?.confirmed === true && isMinutes(point.remainingMinutes) && isDate(point.deliveryOn) && isDate(point.reviewOn)));

  const dimensionCheck = object({
    decision: { enum: ['include', 'adjust', 'not_applicable', 'unknown'] },
    work: text, quantity: nullable(text), reason: text, evidenceRefs,
  });
  const estimate = object({
    basis: { enum: ['platform', 'team_rule', 'history', 'unknown'] }, estimationRuleVersion: text,
    items: array(object({
      id: text, breakdownItem: text,
      criteriaRefs: array({ anyOf: [
        currentCriterionIds.length ? { type: 'string', enum: currentCriterionIds } : text,
        object({ taskId: text, index: { type: 'integer', minimum: 0 }, text }),
      ] }),
      dimensionChecks: object(Object.fromEntries([
        'deliverableScale', 'implementationDifficulty', 'uncertainty', 'inputReadiness',
        'coordination', 'iteration', 'verification', 'tooling',
      ].map(key => [key, { $ref: '#/$defs/dimensionCheck' }]))),
      quantity: nullable(text), basis: text,
      additionalFactors: array(object({ factor: text, affectedItemIds: strings, reason: text, evidenceRefs })),
      threePoint: object({
        optimisticMinutes: nullable(number), mostLikelyMinutes: nullable(number),
        pessimisticMinutes: nullable(number), expectedMinutes: nullable(number),
      }),
      ewdMinutes: nullable(number), evidenceRefs,
    })),
    knownEwdMinutes: number, totalEwdMinutes: nullable(number), personDays: nullable(number), assumptions: strings, unknowns: strings,
  });
  const criterion = object({
    criterionId, text, criteriaVersion: version,
    completedContent: strings, remainingContent: strings, pendingChecks: strings, reason: text, evidenceRefs,
    state, percent: displayPercent,
  });
  const resultEntry = object({ text, evidenceRefs });
  const point = object({ at: date, completedMinutes: minutes });
  const creation = object({ at: date, scopeMinutes: minutes });
  const historyScopeVersion = allowUnversionedHistory ? nullable(text) : text;
  const historicalAmount = activityReplay ? { ...number, maximum: Number.MAX_SAFE_INTEGER } : minutes;
  const replayPointFields = activityReplay ? {
    criteriaVersion: minutes, effortVersion: minutes, connectToPrevious: {type:'boolean'},
    criterionAssessments: { type:'array', minItems:useConfirmedWorkload && !separateConfirmedHistory ? 0 : 1, items:object({
      criterionId:text, percent:useConfirmedWorkload && !separateConfirmedHistory ? displayPercent : {enum:[0,25,50,75,100]},
      evidenceRefs:{type:'array', minItems:1, items:sourceId},
    }) },
  } : {};
  const comparison = object({
    asOf: date, explanation: text,
    workload: { type: 'array', minItems: allowPartialChart ? 0 : 1, items: object({
      at: date, scopeMinutes: minutes, completedMinutes: historicalAmount, scopeVersion: historyScopeVersion,
      note: text, ...replayPointFields,
    }, ['at', 'scopeMinutes', 'completedMinutes', 'scopeVersion']) },
    ...(allowUnversionedHistory ? {
      historyBasis: activityReplay
        ? hasLedger ? {enum:['done_leaf_effort','activity_replay']} : {const:'activity_replay'}
        : {const:'done_leaf_effort'},
    } : {}),
    ...(separateConfirmedHistory ? { confirmedHistory: { type: 'array', minItems: 1, items:object({
      at: date, scopeMinutes: minutes, completedMinutes: historicalAmount, scopeVersion: text,
      connectToPrevious: {type:'boolean'},
    }) } } : {}),
    creation: hasCreation ? creation : nullable(creation),
    aiAssessment: object({ observedAt: text, completedMinutes: allowUnversionedHistory ? number : minutes, scopeMinutes: minutes, scopeVersion: historyScopeVersion, basis: text, ...(allowUnversionedHistory ? { completionPercent: { type: 'number', minimum: 0, maximum: 100 } } : {}) }, ['observedAt', 'completedMinutes', 'scopeMinutes', 'scopeVersion']),
    expected: object({ scopeVersion: historyScopeVersion, points: array(point) }),
    ...(!doneLeafHistory ? { forecastTrend: object({
      asOf: date, scopeVersion: text, startMinutes: historicalAmount,
      points: array(object({ at: date, completedMinutes: historicalAmount, note: text })),
      scopePoints: array(object({ at: date, scopeMinutes: minutes, note: text })),
    }, ['asOf', 'scopeVersion', 'startMinutes', 'points']) } : {}),
    timing: object({ startOn: date, dueOn: nullable(date), forecastOn: doneLeafHistory ? { type: 'null' } : nullable(date), completedOn: date, scopeVersion: historyScopeVersion, basis: text }, ['startOn', 'dueOn', 'forecastOn', 'scopeVersion', 'basis']),
  }, ['asOf', 'explanation', 'workload', 'creation', 'expected', 'timing', ...(doneLeafHistory ? ['historyBasis'] : []), ...(hasSchedule ? ['forecastTrend'] : [])]);
  const trend = object({
    points: { type: 'array', minItems: 1, items: object({
      at: date, totalEwdMinutes: minutes, completedEwdMinutes: minutes, unconfirmedEwdMinutes: minutes,
      inputVersions: versions, changeReasons: strings,
    }) },
    explanation: text,
  });
  return {
    ...object({
      schemaVersion: { const: 'agentdoor.task-status-analysis.v0.1' }, skillId: { const: 'agentdoor-task-status-analyzer' },
      ruleVersion: text, requestId: text, principalId: text, teamId: text,
      inputVersions: input?.inputVersions === undefined ? versions : { ...versions, const: input.inputVersions }, coverage: { type: 'object' },
      evaluatedAt: text, status: { enum: ['ready', 'partial', 'needs_context', 'no_change', 'stale'] },
      result: object({
        taskId: text, taskVersion: { type: ['string', 'number'] }, formalStatus: text, formalStatusUnchanged: { const: true },
        criteriaVersion: version,
        criterionAssessments: { type: 'array', ...(currentCriteria === undefined ? {} : { minItems: currentCriteria.length, maxItems: currentCriteria.length }), items: criterion },
        currentSituation: object({
          summary: text, confirmedResults: array(resultEntry), unmetResults: array(resultEntry), pendingChecks: array(resultEntry), recentChanges: array(resultEntry), evidenceRefs,
        }),
        nextActions: array(object({ action: text, actorId: { type: ['string', 'null'] }, diagnosisType: { enum: ['execution_blockage', 'decision_conflict', null] }, reason: text, evidenceRefs })),
        progress: object({
          state, displayPercent, ewdResultRef: nullable(text), inputVersions: nullable(versions),
          estimate: { ...nullable({ $ref: '#/$defs/estimate' }), description: '本次必要补估或重估时返回完整 EWD 提案；复用有效估算或尚不足以估算时为 null，不补造工作条件。' },
          totalEwdMinutes: nullable(number), completedEwdMinutes: nullable(number), completionPercent: { type: ['number', 'null'], minimum: 0, maximum: 100 },
          knownCompletedEwdMinutes: nullable(number), unconfirmedEwdMinutes: nullable(number),
          trend: doneLeafHistory ? { type: 'null' } : hasRecordedWorkload ? trend : nullable(trend),
          comparison: (useConfirmedWorkload && hasCreation || (allowUnversionedHistory ? hasAnalysisWorkload(input) : hasRecordedWorkload && hasRecordedStart)) ? comparison : nullable(comparison), reason: text,
        }),
      }),
      evidenceRefs, unknowns: strings, warnings: strings, writeReceipt: { type: 'null' },
    }),
    $defs: { evidenceRefs: array(sourceId), dimensionCheck, estimate },
  };
}
