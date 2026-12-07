import { discussionSubtaskRequestSchema, parseDiscussionSubtaskDraft } from "../../src/features/tasks/lib/discussion-subtask-draft.ts";
import { readFileSync } from 'node:fs';
import { isDeepStrictEqual } from 'node:util';
import Ajv2020 from 'ajv/dist/2020.js';
import { z } from 'zod';
import { taskCalendarDate } from '../../src/shared/lib/date-time-format.ts';
import { taskProgressPercent } from '../../src/features/tasks/lib/task-progress-percent.ts';
import { activityAnalysisChartRule, confirmedAnalysisChartRule, currentAnalysisChartRule, getAnalysisCreation, getAnalysisStart, hasAnalysisWorkload, recordedAnalysisChartRule, splitConfirmedAnalysisChartRule, structuredAnalysisProgress } from './analysis-response-schema.ts';
import { getWeightedAnalysisProgress } from './task-analysis-estimate.ts';
import type { SkillId } from '../../src/test-lab/types.ts';
const ajv=new Ajv2020({allErrors:true,strict:false,validateFormats:false});
const planner=ajv.compile(JSON.parse(readFileSync(new URL('../../skills/agentdoor-task-planner/references/planning-v0.2.schema.json',import.meta.url),'utf8')));
const obj=z.record(z.string(),z.unknown());const array=z.array(z.unknown());const n=z.number().nonnegative().nullable();
const ewdEstimate=z.object({knownEwdMinutes:n,totalEwdMinutes:n,personDays:n}).passthrough();
const envelope=z.object({schemaVersion:z.string(),skillId:z.string(),ruleVersion:z.string().min(1),requestId:z.string(),principalId:z.string(),teamId:z.string(),inputVersions:obj,coverage:obj,evaluatedAt:z.string(),status:z.enum(['ready','partial','needs_context','no_change','stale']),result:obj,evidenceRefs:array,unknowns:array,warnings:array,writeReceipt:z.null()});
const displayPercent = z.union([z.literal(0), z.literal(25), z.literal(50), z.literal(75), z.literal(100)]).nullable();
const chartDay=z.string().regex(/^\d{4}-\d{2}-\d{2}$/);
const chartPoint=z.object({at:chartDay,completedMinutes:z.number().int().nonnegative()});
const progressComparison=z.object({asOf:chartDay,explanation:z.string(),workload:z.array(chartPoint.extend({scopeMinutes:z.number().int().positive(),scopeVersion:z.string().min(1)})).min(1),expected:z.object({scopeVersion:z.string().min(1),points:z.array(chartPoint)}),timing:z.object({startOn:chartDay,dueOn:chartDay.nullable(),forecastOn:chartDay.nullable(),scopeVersion:z.string().min(1),basis:z.string(),completedOn:chartDay.optional()}),forecastTrend:z.object({asOf:chartDay,scopeVersion:z.string(),startMinutes:z.number().int().nonnegative(),points:z.array(chartPoint.extend({note:z.string()}))}).optional()});
const chartScopeVersion = z.string().trim().min(1).nullable();
const confirmedPoint = chartPoint.extend({
  completedMinutes:z.number().nonnegative(),
  scopeMinutes:z.number().int().positive(), scopeVersion:z.string().trim().min(1), connectToPrevious:z.boolean(),
});
const recordedProgressComparison = progressComparison.extend({
  historyBasis:z.literal('done_leaf_effort').optional(),
  confirmedHistory:z.array(confirmedPoint).min(1).optional(),
  workload: z.array(chartPoint.extend({scopeMinutes:z.number().int().nonnegative(), scopeVersion:chartScopeVersion})).min(1),
  expected: progressComparison.shape.expected.extend({scopeVersion:chartScopeVersion}),
  timing: progressComparison.shape.timing.extend({scopeVersion:chartScopeVersion}),
  creation: z.object({at:chartDay, scopeMinutes:z.number().int().nonnegative()}).nullish(),
  aiAssessment: z.object({
    observedAt:z.string(), completedMinutes:z.number().nonnegative(), scopeMinutes:z.number().positive(), scopeVersion:chartScopeVersion,
    completionPercent:z.number().min(0).max(100).optional(), basis:z.string().optional(),
  }).optional(),
});
const replayCriterion = z.object({
  criterionId:z.string().min(1), percent:displayPercent,
  evidenceRefs:z.array(z.string()).min(1),
});
const replayWorkload = z.object({
  at:chartDay, scopeMinutes:z.number().int().positive(), completedMinutes:z.number().nonnegative(),
  scopeVersion:z.string().trim().min(1), criteriaVersion:z.number().int().nonnegative(),
  effortVersion:z.number().int().nonnegative(), connectToPrevious:z.boolean(),
  criterionAssessments:z.array(replayCriterion),
});
const replayDay = replayWorkload.pick({at:true,scopeVersion:true,criteriaVersion:true,effortVersion:true,connectToPrevious:true}).extend({
  criterionEwdMinutes:z.record(z.string().min(1),z.number().int().nonnegative()),
  evidenceRefs:z.array(z.string()).min(1),
  confirmedCriterionIds:z.array(z.string().min(1)).optional(),
  confirmationOnly:z.boolean().optional(),
  criterionAiPercents:z.record(z.string().min(1),displayPercent).optional(),
  taskConfirmed:z.boolean().optional(),
  scopeMinutes:z.number().int().positive().optional(),
});
const activityReplayComparison = recordedProgressComparison.extend({
  historyBasis:z.literal('activity_replay'),
  workload:z.array(replayWorkload).min(1),
  forecastTrend:z.object({
    asOf:chartDay, scopeVersion:z.string().trim().min(1), startMinutes:z.number().nonnegative(),
    points:z.array(z.object({at:chartDay,completedMinutes:z.number().nonnegative(),note:z.string().trim().min(1)})).min(1),
  }).optional(),
});
const calendarDayMs = 86400000;
type ReplayScope = Pick<z.infer<typeof replayWorkload>,'scopeVersion'|'criteriaVersion'|'effortVersion'|'scopeMinutes'>;
const sameReplayScope = (a:ReplayScope, b:ReplayScope) =>
  a.scopeVersion===b.scopeVersion && a.criteriaVersion===b.criteriaVersion && a.effortVersion===b.effortVersion && a.scopeMinutes===b.scopeMinutes;

/** Confirmation supersedes the matching AI assessment only in the corrected series. */
function projectConfirmedHistory(rawDays:unknown, startOn:string|null, aiWorkload?:z.infer<typeof replayWorkload>[]) {
  const points:z.infer<typeof confirmedPoint>[] = [];
  const taskConfirmationDays = new Set<string>();
  const aiByDay = new Map(aiWorkload?.map(point=>[point.at,point]));
  const correctedRule = aiWorkload!==undefined;
  let hasActiveCorrection = false;
  let lastAi: {scope:ReplayScope; percents:Map<string,number|null>}|undefined;
  let previous:ReplayScope|undefined;
  let previousDate:string|undefined;
  if (!Array.isArray(rawDays)) return {points,taskConfirmationDays};
  for (const rawDay of rawDays) {
    const parsed = replayDay.safeParse(rawDay);
    const day = parsed.data;
    if (!day || startOn && day.at<startOn || previousDate && day.at<=previousDate) {
      previous = undefined;
      lastAi = undefined;
      continue;
    }
    previousDate = day.at;
    const weights = Object.entries(day.criterionEwdMinutes);
    const weightTotal = weights.reduce((sum,[,minutes])=>sum+minutes,0);
    const scopeMinutes = day.scopeMinutes ?? weightTotal;
    const current = {...day,scopeMinutes};
    const replay = aiByDay.get(day.at);
    const carried = day.confirmationOnly && day.connectToPrevious && lastAi && sameReplayScope(lastAi.scope,current)
      ? lastAi.percents : undefined;
    const percents = new Map(carried);
    for (const [id,percent] of Object.entries(day.criterionAiPercents ?? {})) percents.set(id,percent);
    if (replay && sameReplayScope(replay,current)) {
      for (const {criterionId,percent} of replay.criterionAssessments) percents.set(criterionId,percent);
    }
    lastAi = percents.size ? {scope:current,percents} : undefined;
    const confirmed = new Set(day.confirmedCriterionIds);
    if (scopeMinutes<=0 || weightTotal>scopeMinutes ||
      !day.taskConfirmed && (day.confirmedCriterionIds===undefined || [...confirmed].some(id=>!Object.hasOwn(day.criterionEwdMinutes,id)))) {
      previous = undefined;
      continue;
    }
    const confirmedMinutes = [...confirmed].reduce((sum,id)=>sum+(day.criterionEwdMinutes[id] ?? 0),0);
    let completedMinutes = day.taskConfirmed ? scopeMinutes : confirmedMinutes;
    if (correctedRule) {
      const activeCorrection = day.taskConfirmed || confirmedMinutes>0;
      const showCorrection = activeCorrection || hasActiveCorrection;
      if (!activeCorrection) hasActiveCorrection = false;
      if (!showCorrection) {
        previous = undefined;
        continue;
      }
      if (!day.taskConfirmed) {
        const unconfirmed = weights.filter(([id])=>!confirmed.has(id));
        if (weightTotal!==scopeMinutes || unconfirmed.some(([id,minutes])=>minutes>0 && percents.get(id)==null)) {
          previous = undefined;
          continue;
        }
        completedMinutes += unconfirmed.reduce((sum,[id,minutes])=>sum+minutes*(percents.get(id) ?? 0)/100,0);
      }
      hasActiveCorrection = activeCorrection;
    }
    if (points.length || completedMinutes>0) {
      points.push({at:day.at,scopeVersion:day.scopeVersion,scopeMinutes,completedMinutes,
        connectToPrevious:Boolean(previous && day.connectToPrevious && sameReplayScope(previous,current))});
      if (day.taskConfirmed) taskConfirmationDays.add(day.at);
      previous = current;
    }
  }
  return {points,taskConfirmationDays};
}

function validateActivityReplay(chart:z.infer<typeof activityReplayComparison>, rawDays:unknown, blendConfirmations:boolean, startOn:string|null, errors:string[]) {
  const parsed = z.array(replayDay).safeParse(rawDays);
  if (!parsed.success) {
    errors.push('活动回放缺少经确认的当日范围、工时与证据');
    return;
  }
  const days = parsed.data.filter(day=>!day.confirmationOnly);
  const points = chart.workload;
  if (chart.timing.startOn!==(startOn??points[0].at)) errors.push('活动回放起点与任务创建日不一致');
  for (const [i, point] of points.entries()) {
    const dayIndex = days.findIndex(day=>day.at===point.at);
    const day = days[dayIndex];
    if (!day || point.scopeVersion!==day.scopeVersion || point.criteriaVersion!==day.criteriaVersion || point.effortVersion!==day.effortVersion) {
      errors.push('活动回放日期或范围、标准、工时版本与输入不一致');
      continue;
    }
    const assessments = new Map(point.criterionAssessments.map(criterion=>[criterion.criterionId,criterion]));
    const weights = Object.entries(day.criterionEwdMinutes);
    const isTaskConfirmed = blendConfirmations && day.taskConfirmed === true;
    const confirmed = new Set(blendConfirmations ? day.confirmedCriterionIds : undefined);
    const weightTotal = weights.reduce((sum,[,minutes])=>sum+minutes,0);
    const scope = day.scopeMinutes ?? weightTotal;
    const completeCoverage = assessments.size===weights.length && weights.every(([criterionId])=>{
      const assessment = assessments.get(criterionId);
      return assessment && (assessment.percent!==null || confirmed.has(criterionId));
    });
    if (assessments.size!==point.criterionAssessments.length || (!isTaskConfirmed && !completeCoverage)
      || point.criterionAssessments.some(assessment=> !Object.hasOwn(day.criterionEwdMinutes,assessment.criterionId)
        || !assessment.evidenceRefs.every(ref=>day.evidenceRefs.includes(ref)))) {
      errors.push('活动回放标准或当日证据未完整覆盖');
      continue;
    }
    const complete = isTaskConfirmed ? scope : weights.reduce((sum,[criterionId,minutes])=>
      sum + minutes * (confirmed.has(criterionId) ? 100 : assessments.get(criterionId)!.percent!)/100,0);
    if (scope!==point.scopeMinutes || weightTotal>scope || !isTaskConfirmed && weightTotal!==scope
      || Math.abs(complete-point.completedMinutes)>1e-8) {
      errors.push('活动回放工作量与标准 EWD 加权不一致');
    }
    const previous = points[i-1];
    if (point.connectToPrevious && (!previous || !day.connectToPrevious || days[dayIndex-1]?.at!==previous.at || !sameReplayScope(previous,point))) {
      errors.push('活动回放不能跨不可量化日或范围变更连接');
    }
  }
  const {forecastTrend,timing} = chart;
  if (blendConfirmations && timing.completedOn && (!days.some(day=>day.at===timing.completedOn && day.taskConfirmed)
    || !points.some(point=>point.at===timing.completedOn && point.completedMinutes===point.scopeMinutes))) {
    errors.push('活动回放确认完成日期缺少该日整任务确认和工作范围');
  }
  if (!timing.forecastOn && !forecastTrend) return;
  const latest = points.at(-1)!;
  const sample = [latest];
  for (let i=points.length-1;i>0;i--) {
    const current=points[i], previous=points[i-1];
    if (!current.connectToPrevious || !sameReplayScope(previous,latest) || previous.completedMinutes>current.completedMinutes
      || Date.parse(latest.at)-Date.parse(previous.at)>=30*calendarDayMs) break;
    sample.unshift(previous);
  }
  const earlier = sample.at(-2);
  if (timing.completedOn || days.at(-1)?.at!==latest.at || !earlier || sample.length<3 || latest.completedMinutes<=earlier.completedMinutes || latest.completedMinutes>=latest.scopeMinutes) {
    errors.push('活动回放预测至少需要同范围下三个可比日期且最近完成量上升');
    return;
  }
  const span = (Date.parse(latest.at)-Date.parse(sample[0].at))/calendarDayMs;
  const advancement = latest.completedMinutes-sample[0].completedMinutes;
  const duration = Math.ceil((latest.scopeMinutes-latest.completedMinutes)*span/advancement);
  const finishTime = Date.parse(latest.at)+duration*calendarDayMs;
  const finishDate = duration>0 && duration<=90 && Number.isFinite(finishTime)
    ? new Date(finishTime).toISOString().slice(0,10) : null;
  const milestones = forecastTrend?.points ?? [];
  if (!finishDate || timing.forecastOn!==finishDate || forecastTrend?.scopeVersion!==latest.scopeVersion
    || forecastTrend.asOf!==latest.at || forecastTrend.startMinutes!==latest.completedMinutes
    || milestones.at(-1)?.at!==finishDate || milestones.at(-1)?.completedMinutes!==latest.scopeMinutes
    || milestones.some((point,index)=>{
      const elapsed = (Date.parse(point.at)-Date.parse(latest.at))/calendarDayMs;
      return !(elapsed>0 && elapsed<=duration) || index>0 && point.at<=milestones[index-1].at
        || Math.abs(point.completedMinutes-Math.min(latest.scopeMinutes,latest.completedMinutes+advancement*elapsed/span))>1e-8;
    })) errors.push('活动回放预测日期或节点与可比历史不一致');
}

const criterionAssessment = z.object({criterionId:z.string().nullable(),text:z.string(),criteriaVersion:z.number().int().nonnegative().nullable(),state:z.enum(['current','unknown','stale']),percent:displayPercent,completedContent:z.array(z.string()),remainingContent:z.array(z.string()),pendingChecks:z.array(z.string()),reason:z.string(),evidenceRefs:z.array(z.string())});
const schemas={
 'agentdoor-member-matcher':z.object({taskId:z.string(),taskVersion:z.number().int(),candidates:z.array(z.object({memberId:z.string(),responsibilityVersion:z.number().int(),matchLevel:z.enum(['high','partial','low','unknown']),matchPercent:z.union([z.literal(0),z.literal(25),z.literal(50),z.literal(75),z.literal(100)]).nullable().optional(),requirementAssessments:z.array(z.object({requirement:z.string(),coverage:z.enum(['full','partial','none','unknown']),reason:z.string(),evidenceRefs:z.array(z.string())})).optional(),suggestedRole:z.enum(['owner','participant']).nullable(),matchedRequirements:z.array(z.string()),gaps:z.array(z.string()),pendingChecks:z.array(z.string()),reason:z.string(),evidenceRefs:z.array(z.string())})),recommendedOwnerId:z.string().nullable(),assignmentUnchanged:z.literal(true)}),
 'agentdoor-responsibility-advisor':z.object({mode:z.enum(['analyze','prepare_update','apply_confirmed']),responsibilityVersion:z.union([z.string(),z.number()]).nullable(),proposals:z.array(z.object({operation:z.enum(['add','update','deprecate','no_change']),reason:z.string(),evidenceRefs:array})),update:z.null()}),
 'agentdoor-task-status-analyzer':z.object({taskId:z.string(),taskVersion:z.union([z.string(),z.number()]),formalStatus:z.string(),currentSituation:z.object({summary:z.string(),evidenceRefs:array}),nextActions:array,progress:z.object({state:z.enum(['current','unknown','stale']),completionPercent:z.number().min(0).max(100).nullable(),displayPercent:displayPercent.optional(),estimate:ewdEstimate.nullable().optional()}),criteriaVersion:z.number().int().nonnegative().nullable().optional(),criterionAssessments:z.array(criterionAssessment).optional(),formalStatusUnchanged:z.literal(true)}),
 'agentdoor-task-diagnostician':z.object({taskId:z.string(),taskVersion:z.union([z.string(),z.number()]).nullable(),diagnoses:z.array(z.object({type:z.enum(['execution_blockage','decision_conflict']),summary:z.string(),sides:z.array(z.object({claim:z.string(),evidenceRefs:array})).min(2),evidenceRefs:array})),checks:array,unknowns:array,formalStatusUnchanged:z.literal(true)}),
 'agentdoor-personal-priority':z.object({rankedTasks:z.array(z.object({rank:z.number().int().positive(),taskId:z.string(),factors:z.object({B:z.number(),C:z.number(),P:z.number(),D:z.number(),H:z.number(),Q:z.number()}),I:z.number().min(0).max(100),U:z.number().min(0).max(100),W:z.number().min(0).max(100),reason:z.string()})),excluded:array}),
 'agentdoor-ewd-progress':z.object({mode:z.enum(['estimate','progress','trend']),estimate:ewdEstimate.nullable(),progress:z.object({totalEwdMinutes:n,completedEwdMinutes:n,completionPercent:z.number().min(0).max(100).nullable()}).passthrough().nullable(),trend:obj.nullable()}),
};
const versions:Record<string,string>={'agentdoor-member-matcher':'agentdoor.member-match.v0.1','agentdoor-responsibility-advisor':'agentdoor.responsibility-advice.v0.1','agentdoor-task-status-analyzer':'agentdoor.task-status-analysis.v0.1','agentdoor-task-diagnostician':'agentdoor.task-diagnosis.v0.1','agentdoor-personal-priority':'agentdoor.personal-priority.v0.1','agentdoor-ewd-progress':'agentdoor.ewd-progress.v0.1'};
export function validateOutput(id:SkillId,output:unknown,input:any):string[]{
  if(id==='taskdoor-discussion-subtask') { try { parseDiscussionSubtaskDraft(output, discussionSubtaskRequestSchema.parse(input)); return []; } catch(error) { return [error instanceof Error ? error.message : '草稿无效']; } }
  if(id==='taskdoor-decompose-task')return ['子任务建议必须通过独立只读协议校验，不能使用旧分析或创建协议'];
  const errors:string[]=[];const o=output as any;
  const knownRefs=new Set([input.requestId,...(input.sources??[]).map((s:any)=>s.ref),...(input.context?.sourceRefs??[]).map((s:any)=>s.id),...(input.context?.discussions??[]).map((s:any)=>s.id),...(input.analysisContext?.tasks??input.tasks??[]).flatMap((t:any)=>(t.criteria?.items??[]).map((c:any)=>c.id))]);
  const inspectRefs=(value:unknown)=>{if(!value||typeof value!=='object')return;for(const [key,child] of Object.entries(value)){if(key==='evidenceRefs'&&Array.isArray(child)){for(const ref of child){const id=typeof ref==='string'?ref:ref?.ref;if(typeof id!=='string'||!knownRefs.has(id))errors.push('存在未读取或无权使用的证据引用');}}else inspectRefs(child);}};
  inspectRefs(o);
  if(id==='agentdoor-task-planner'){
    if(!planner(output))errors.push(...(planner.errors??[]).map(e=>`${e.instancePath}: ${e.message}`));
    if(o?.requestId!==input.requestId||o?.baseSnapshotId!==input.context?.snapshotId||o?.baseRevision!==input.revision)errors.push('规划未绑定当前请求／快照／修订');
    if(JSON.stringify(Object.entries(o?.baseTaskVersions??{}).sort())!==JSON.stringify((input.context?.tasks??[]).map((t:any)=>[t.id,t.version]).sort()))errors.push('任务版本映射不完整或过期');
  }else{
    const parsed=envelope.safeParse(output);if(!parsed.success)return parsed.error.issues.map(e=>`${e.path.join('.')}: ${e.message}`);
    if(o.schemaVersion!==versions[id]||o.skillId!==id)errors.push('Skill 或输出协议版本错误');
    if(o.requestId!==input.requestId||o.principalId!==input.principalId||o.teamId!==input.teamId)errors.push('输出未绑定当前请求或人员视角');
    if(!isDeepStrictEqual(o.inputVersions,input.inputVersions))errors.push('输入版本未完整回显或已过期');
    const r=schemas[id].safeParse(o.result);if(!r.success)errors.push(...r.error.issues.map(e=>`result.${e.path.join('.')}: ${e.message}`));
    if(id==='agentdoor-member-matcher'&&r.success){
      const result=o.result,task=input.tasks.find((t:any)=>t.id===input.taskId);
      if(!task||result.taskId!==task.id||result.taskVersion!==task.version)errors.push('匹配任务或版本错误');
      const ids=new Set<string>();for(const item of result.candidates){const member=input.members.find((m:any)=>m.id===item.memberId);if(o.ruleVersion==='MEMBER-MATCH-2026-10-11-v2'){if(item.matchPercent===undefined||!item.requirementAssessments?.length)errors.push('缺少匹配百分比或逐项覆盖依据');else{const level=item.matchPercent===null?'unknown':item.matchPercent>=75?'high':item.matchPercent>0?'partial':'low';if(item.matchLevel!==level)errors.push('匹配百分比与梯度不一致');if(item.matchPercent===100&&item.requirementAssessments.some((a:any)=>a.coverage!=='full'))errors.push('100%必须完整覆盖全部结果');if(item.requirementAssessments.some((a:any)=>a.coverage==='unknown')&&item.matchPercent!==null)errors.push('未知覆盖不能生成百分比');}}if(ids.has(item.memberId)||!input.candidateMemberIds?.includes(item.memberId)||!member||item.responsibilityVersion!==member.version)errors.push('候选身份或责任版本错误');ids.add(item.memberId);if(item.matchLevel==='unknown'&&item.suggestedRole!==null||item.matchLevel==='low'&&item.suggestedRole!==null||item.suggestedRole==='owner'&&item.matchLevel!=='high')errors.push('匹配级别与建议角色冲突');}
      if(result.candidates.filter((i:any)=>i.suggestedRole==='owner').length>1||result.recommendedOwnerId!==null&&!result.candidates.some((i:any)=>i.memberId===result.recommendedOwnerId&&i.matchLevel==='high'&&i.suggestedRole==='owner'))errors.push('负责人推荐不一致');
      if(ids.size!==input.candidateMemberIds?.length)errors.push('候选分析未完整覆盖');
    }
    if(id==='agentdoor-responsibility-advisor'&&r.success&&o.result.responsibilityVersion!==input.responsibilityVersion)errors.push('责任基准版本错误');
    if(id==='agentdoor-task-status-analyzer'&&r.success){
      const result=o.result,p=result.progress;
      if(structuredAnalysisProgress.test(o.ruleVersion)||o.ruleVersion==='TASK-ANALYSIS-2026-10-11-v6'){for(const key of ['criteriaVersion','criterionAssessments'])if(!(key in result))errors.push('当前任务分析缺少必填字段：'+key);for(const key of ['displayPercent','comparison','totalEwdMinutes','completedEwdMinutes'])if(!(key in p))errors.push('当前进度缺少必填字段：'+key);const task=(input.analysisContext?.tasks??input.tasks??[]).find((t:any)=>t.id===result.taskId);const criteria=task?.criteria?.items??[];if(criteria.length&&(!result.criterionAssessments||result.criterionAssessments.length!==criteria.length||recordedAnalysisChartRule.test(o.ruleVersion)&&criteria.some((criterion:any)=>!result.criterionAssessments.some((item:any)=>item.criterionId===criterion.id))))errors.push('逐条评估未完整覆盖当前完成标准');}

      if(recordedAnalysisChartRule.test(o.ruleVersion)){
        const confirmedWorkload = confirmedAnalysisChartRule.test(o.ruleVersion);
        const separateConfirmed = splitConfirmedAnalysisChartRule.test(o.ruleVersion);
        const replay = activityAnalysisChartRule.test(o.ruleVersion) && p.comparison?.historyBasis==='activity_replay';
        const creation = getAnalysisCreation(input);
        const start = confirmedWorkload ? getAnalysisStart(input) : null;
        const withoutAssessment = confirmedWorkload && Array.isArray(p.comparison?.workload) && !p.comparison.workload.length;
        const activityChart = replay
          ? (withoutAssessment && separateConfirmed ? activityReplayComparison.extend({workload:z.array(replayWorkload)}) : activityReplayComparison).safeParse(p.comparison)
          : undefined;
        const correctedAi = o.ruleVersion===currentAnalysisChartRule ? activityChart?.data?.workload ?? [] : undefined;
        const confirmed = separateConfirmed ? projectConfirmedHistory(input.activityReplay?.days,start,correctedAi) : null;
        const chart = activityChart ?? (withoutAssessment ? recordedProgressComparison.extend({workload:z.tuple([])}) : recordedProgressComparison).safeParse(p.comparison);
        const hasHistory = hasAnalysisWorkload(input);
        if(p.comparison===null && hasHistory) errors.push('已有可绘历史，燃起图比较结构不能为 null');
        if(p.comparison===null && confirmedWorkload && creation) errors.push('已保存创建估工须保留总量起点');
        if(p.comparison===null && confirmed?.points.length) errors.push('有可量化的人工确认历史须保留绿色确认线');
        if(p.comparison!=null && !hasHistory && !replay && !withoutAssessment) errors.push('无可绘历史，创建基线或本次分析不能作为历史观察');
        if(p.comparison!==null && !chart.success) errors.push('燃起图比较结构无法被任务详情组件读取');
        if(chart.success){
          const {workload, asOf, timing, expected, forecastTrend, aiAssessment, historyBasis} = chart.data;
          if(!isDeepStrictEqual(chart.data.creation ?? null, creation)) errors.push('燃起图创建基线与已保存记录不一致');
          if(start && timing.startOn!==start) errors.push('燃起图起点与任务创建日不一致');
          const latest = workload.at(-1);
          const latestConfirmed = confirmed?.points.at(-1);
          if(confirmed && !isDeepStrictEqual(chart.data.confirmedHistory ?? [],confirmed.points)) {
            errors.push('人工确认历史与有效确认和当日 EWD 不一致');
          }
          if(confirmed && timing.completedOn && (!confirmed.taskConfirmationDays.has(timing.completedOn) || timing.forecastOn || forecastTrend)) {
            errors.push('活动回放确认完成日期缺少该日整任务确认和工作范围');
          }
          if(!latest && (asOf!==(latestConfirmed?.at ?? creation?.at) || forecastTrend || timing.forecastOn
            || !latestConfirmed && (timing.completedOn || historyBasis))) {
            errors.push('只有创建估工时燃起图保留灰色总量起点');
          }
          if(!latest && hasHistory) errors.push('已有可绘历史，不能只展示创建总量');
          if(latest && (latest.at!==asOf || latest.scopeMinutes<=0 || workload.some((point,index)=>
            point.completedMinutes>point.scopeMinutes || start && point.at<start
            || index>0 && point.at<=workload[index-1].at))) errors.push('燃起图历史日期或工作量无效');
          const supplied = input.progressHistory?.points;
          if(!replay && Array.isArray(supplied) && supplied.length && !isDeepStrictEqual(
            workload.map(({at,scopeMinutes,completedMinutes,scopeVersion})=>({at,scopeMinutes,completedMinutes,scopeVersion})),
            supplied.map(({at,scopeMinutes,completedMinutes,scopeVersion}:typeof workload[number])=>({at,scopeMinutes,completedMinutes,scopeVersion:scopeVersion??null})))) {
            errors.push('燃起图历史与已读取记录不一致');
          }
          if(!replay && !withoutAssessment && input.progressHistory?.historyBasis==='done_leaf_effort' && historyBasis!=='done_leaf_effort') errors.push('燃起图缺少已完成叶子台账口径');
          if(historyBasis==='done_leaf_effort' && (p.trend!=null || timing.forecastOn || forecastTrend)) errors.push('已完成叶子台账不能当作 AI 历史或预测');
          if(activityChart?.success) {
            if(latest) validateActivityReplay(activityChart.data,input.activityReplay?.days,confirmedWorkload&&!separateConfirmed,start,errors);
            if(p.trend!=null) errors.push('活动回放仅输出到燃起图，不改写已有进度趋势');
          }
          if(confirmedWorkload || activityChart?.success) {
            const task=(input.analysisContext?.tasks??input.tasks??[]).find((item:any)=>item.id===result.taskId);
            const due=taskCalendarDate(task?.dueDate!==undefined ? task.dueDate : task?.dueOn ?? task?.dueAt, input.timezone);
            if(timing.dueOn!==due) errors.push('燃起图截止日期与任务记录不一致');
          }
          if((timing.forecastOn || forecastTrend) && (!latest?.scopeVersion || timing.scopeVersion!==latest.scopeVersion)) errors.push('未知或不匹配的范围版本不能生成预测');
          if(expected.points.length && (!latest?.scopeVersion || expected.scopeVersion!==latest.scopeVersion)) errors.push('计划曲线缺少同一范围版本');
          if(p.state==='current' && p.completionPercent!==null && !aiAssessment) errors.push('燃起图缺少本次独立 AI 观察');
          if(aiAssessment && (aiAssessment.completedMinutes!==p.completedEwdMinutes || aiAssessment.scopeMinutes!==p.totalEwdMinutes
            || aiAssessment.completionPercent!==undefined && aiAssessment.completionPercent!==p.completionPercent)) errors.push('燃起图 AI 观察与本次进度不一致');
        }
        const weighted = getWeightedAnalysisProgress(input,result.criterionAssessments);
        if(weighted && p.state==='current' && (p.totalEwdMinutes!==weighted.total || typeof p.completedEwdMinutes!=='number'
          || Math.abs(p.completedEwdMinutes-weighted.completed)>1e-8 || p.completionPercent===null
          || Math.abs(p.completionPercent-weighted.percent)>1e-8)) errors.push('整体进度与完成标准 EWD 加权不一致');
      } else if(structuredAnalysisProgress.test(o.ruleVersion) && p.comparison!==null && !progressComparison.safeParse(p.comparison).success){
        errors.push('燃起图比较结构无法被任务详情组件读取：请使用workload数组、asOf、expected.points及timing.startOn/dueOn/forecastOn');
      }
      if(p.displayPercent!==undefined && p.displayPercent!==(p.state==='current'?taskProgressPercent(p.completionPercent):null))errors.push('展示进度与有效原始进度不一致');
      for(const item of result.criterionAssessments??[]){
        if(/^TASK-ANALYSIS-2026-11-10-v(?:14|15)$/.test(o.ruleVersion)&&item.percent===0&&item.completedContent.length)errors.push('已达成内容与零进度矛盾：先核对本条完整范围，再给分档');
        if(item.criteriaVersion!==result.criteriaVersion)errors.push('标准评估版本不一致');
        if(item.percent!==null&&(item.state!=='current'||!item.reason.trim()||!item.evidenceRefs.length))errors.push('标准百分比缺乏当前依据');
      }
    }
    if(id==='agentdoor-ewd-progress'&&r.success){
      const e=o.result.estimate,p=o.result.progress;
      if(e&&e.totalEwdMinutes!==null&&e.personDays!==null&&Math.abs(e.totalEwdMinutes/480-e.personDays)>0.011)errors.push('人天与分钟换算不一致');
      if(e?.totalEwdMinutes!==null&&e?.knownEwdMinutes>e?.totalEwdMinutes)errors.push('已知估算不能超过总估算');
      if(p?.totalEwdMinutes!==null&&p?.completedEwdMinutes>p?.totalEwdMinutes)errors.push('完成量不能超过总量');
      if(p?.completionPercent!==null&&p?.completionPercent!==undefined&&(p.totalEwdMinutes===null||p.totalEwdMinutes<=0||p.completedEwdMinutes===null||Math.abs(p.completedEwdMinutes/p.totalEwdMinutes*100-p.completionPercent)>0.11))errors.push('完成比例缺乏有效总量或计算错误');
    }
    if(id==='agentdoor-personal-priority'&&r.success){
      const seen=new Set<string>();let previous:any=null;
      for(const [index,t] of o.result.rankedTasks.entries()){
        const f=t.factors;if(t.I!==f.B+f.C+f.P||t.U!==Math.max(f.D,f.H,f.Q)||Math.abs(t.W-(.6*t.I+.4*t.U))>1e-8)errors.push(`任务 ${t.taskId} 权重计算错误`);
        const original=input.tasks.find((item:any)=>item.id===t.taskId);
        if(!original||!['待开始','进行中','已阻塞'].includes(original.status)||(original.ownerId!==input.principalId&&!original.participantIds.includes(input.principalId)))errors.push(`任务 ${t.taskId} 不符合入选范围`);
        if(original&&t.taskVersion!==original.version)errors.push(`任务 ${t.taskId} 版本错误`);
        if(seen.has(t.taskId)||t.rank!==index+1)errors.push('排序序号重复、缺失或任务重复');seen.add(t.taskId);
        if(previous&&(t.W>previous.W||(t.W===previous.W&&t.I>previous.I)||(t.W===previous.W&&t.I===previous.I&&t.U>previous.U)))errors.push('未按权重、重要度、紧急度降序排列');previous=t;
      }
    }
    if(['agentdoor-task-status-analyzer','agentdoor-task-diagnostician'].includes(id)&&r.success){const task=input.tasks.find((t:any)=>t.id===o.result.taskId);if(!task||o.result.taskId!==input.taskId||o.result.taskVersion!==task.version)errors.push('分析对象或任务版本不匹配');if(id==='agentdoor-task-status-analyzer'&&task&&o.result.formalStatus!==task.status)errors.push('正式任务状态被模型改写');}
  }
  return errors.slice(0,30);
}
