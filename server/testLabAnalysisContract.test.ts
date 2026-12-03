import test from 'node:test';
import assert from 'node:assert/strict';
import {validateOutput} from './test-lab/validation.ts';
import {evaluateAssertions} from './test-lab/assertions.ts';
import {analysisResponseSchema, currentAnalysisChartRule} from './test-lab/analysis-response-schema.ts';
import {applyWeightedAnalysisProgress} from './test-lab/task-analysis-estimate.ts';

test('absence assertion distinguishes omitted user confirmation from present confirmation',()=>{
 const rule={id:'no-confirm',stepId:'s1',label:'AI cannot confirm completion',path:'timing.completedOn',operator:'exists' as const,expected:false};
 assert.equal(evaluateAssertions({timing:{}},[rule])[0].status,'passed');
 assert.equal(evaluateAssertions({timing:{completedOn:'2026-10-11'}},[rule])[0].status,'failed');
});
for (const ruleVersion of ['TASK-ANALYSIS-2026-10-11-v7', 'TASK-ANALYSIS-2026-10-14-v8', 'TASK-ANALYSIS-2026-10-14-v9', 'TASK-ANALYSIS-2026-10-14-v10', 'TASK-ANALYSIS-2026-11-10-v11', 'TASK-ANALYSIS-2026-11-10-v12', 'TASK-ANALYSIS-2026-11-10-v13', 'TASK-ANALYSIS-2026-11-10-v14', 'TASK-ANALYSIS-2026-11-10-v15']) test(`${ruleVersion} rejects a renamed chart object even when dates are numerically correct`,()=>{
 const input={requestId:'r',principalId:'p',teamId:'t',inputVersions:{},taskId:'x',tasks:[{id:'x',version:1,status:'进行中'}],sources:[]};
 const output={schemaVersion:'agentdoor.task-status-analysis.v0.1',skillId:'agentdoor-task-status-analyzer',ruleVersion,requestId:'r',principalId:'p',teamId:'t',inputVersions:{},coverage:{},evaluatedAt:'2026-10-09',status:'partial',evidenceRefs:[],unknowns:[],warnings:[],writeReceipt:null,result:{taskId:'x',taskVersion:1,formalStatus:'进行中',formalStatusUnchanged:true,criteriaVersion:null,criterionAssessments:[],currentSituation:{summary:'No historical records',evidenceRefs:[]},nextActions:[],progress:{state:'unknown',completionPercent:null,displayPercent:null,totalEwdMinutes:null,completedEwdMinutes:null,comparison:{workload:{totalMinutes:240},timing:{predictedCompletionDate:'2026-10-11'}}}}};
 assert.ok(validateOutput('agentdoor-task-status-analyzer',output,input).some(x=>x.includes('燃起图比较结构')));
 output.result.progress.comparison=null as any;
 assert.deepEqual(validateOutput('agentdoor-task-status-analyzer',output,input),[]);
});

test('readable CLI history requires a chart even without a scope version or forecast', () => {
 const skillId = 'agentdoor-task-status-analyzer';
 const point = {at: '2026-11-18', scopeMinutes: 300, completedMinutes: 0, scopeVersion: null};
 const input = {
  requestId:'r', principalId:'p', teamId:'t', inputVersions:{}, taskId:'x',
  tasks:[{id:'x', version:1, status:'IN_PROGRESS', dueDate:'2026-11-30', criteria:{items:[{id:'c'}]}}],
  sources:[{ref:'x'}], progressHistory:{points:[point]}, criterionEwdMinutes:{c:300},
 };
 const comparison = {
  asOf:point.at, explanation:'已完成叶子的历史记录',
  workload:[point], expected:{scopeVersion:null, points:[]},
  aiAssessment:{observedAt:'2026-11-19', scopeMinutes:300, completedMinutes:75, scopeVersion:null},
  timing:{startOn:point.at, dueOn:'2026-11-30', forecastOn:null as string | null, scopeVersion:null, basis:'历史起点'},
 };
 const output = {
  schemaVersion:'agentdoor.task-status-analysis.v0.1', skillId, ruleVersion:currentAnalysisChartRule,
  requestId:'r', principalId:'p', teamId:'t', inputVersions:{}, coverage:{}, evaluatedAt:'2026-11-19',
  status:'partial', evidenceRefs:[], unknowns:[], warnings:[], writeReceipt:null,
  result:{
   taskId:'x', taskVersion:1, formalStatus:'IN_PROGRESS', formalStatusUnchanged:true,
   criteriaVersion:1,
   criterionAssessments:[{criterionId:'c', criteriaVersion:1, text:'交付结果', state:'current', percent:25,
    completedContent:['已有初步材料'], remainingContent:[], pendingChecks:[], reason:'已核对初步材料', evidenceRefs:['x']}],
   currentSituation:{summary:'已有初步材料', evidenceRefs:['x']}, nextActions:[],
   progress:{state:'current', totalEwdMinutes:300, completedEwdMinutes:75, completionPercent:25, displayPercent:25,
    comparison:comparison as typeof comparison | null},
  },
 };
 const progress = output.result.progress;
 assert.deepEqual(validateOutput(skillId,output,input),[]);
 const schema:any = analysisResponseSchema(input,true);
 assert.ok('properties' in schema.properties.result.properties.progress.properties.comparison);
 progress.comparison=null;
 assert.match(validateOutput(skillId,output,input).join('\n'),/已有可绘历史/);
 progress.comparison={...comparison,workload:[{...point,completedMinutes:75}]};
 assert.match(validateOutput(skillId,output,input).join('\n'),/历史与已读取记录不一致/);
 progress.comparison={...comparison,timing:{...comparison.timing,forecastOn:'2026-11-25'}};
 assert.match(validateOutput(skillId,output,input).join('\n'),/范围版本不能生成预测/);
 progress.comparison=comparison;
 progress.completedEwdMinutes=100;
 assert.match(validateOutput(skillId,output,input).join('\n'),/EWD 加权不一致/);
 const projected = applyWeightedAnalysisProgress(output,input);
 assert.deepEqual(validateOutput(skillId,projected,input),[]);
 assert.equal(progress.completedEwdMinutes,100);

 const ledgerInput = {...input,progressHistory:{...input.progressHistory,historyBasis:'done_leaf_effort' as const}};
 const ledgerOutput = structuredClone(projected) as typeof output;
 assert.match(validateOutput(skillId,ledgerOutput,ledgerInput).join('\n'),/缺少已完成叶子台账口径/);
 const ledgerChart = {...comparison, historyBasis:'done_leaf_effort'};
 ledgerOutput.result.progress.comparison = ledgerChart;
 assert.deepEqual(validateOutput(skillId,ledgerOutput,ledgerInput),[]);
 ledgerOutput.result.progress.comparison = {...ledgerChart, timing:{...ledgerChart.timing,forecastOn:'2026-11-25'}};
 assert.match(validateOutput(skillId,ledgerOutput,ledgerInput).join('\n'),/已完成叶子台账不能当作 AI 历史或预测/);
 const ledgerSchema:any = analysisResponseSchema(ledgerInput,true);
 const properties = ledgerSchema.properties.result.properties.progress.properties;
 assert.equal(properties.trend.type,'null');
 assert.ok(properties.comparison.required.includes('historyBasis'));
 assert.equal(properties.comparison.properties.timing.properties.forecastOn.type,'null');

 const creation = {at:'2026-11-17',scopeMinutes:300};
 const creationInput = {...input,timezone:'Asia/Shanghai',
  tasks:[{...input.tasks[0],effortBaseline:{at:'2026-11-16T23:00:00Z',minutes:300,version:1,source:'AI'}}]};
 const creationOutput = structuredClone(projected) as typeof output;
 creationOutput.result.progress.comparison = {...comparison,
  timing:{...comparison.timing,startOn:creation.at}, creation} as typeof comparison;
 assert.deepEqual(validateOutput(skillId,creationOutput,creationInput),[]);
 assert.match(validateOutput(skillId,creationOutput,input).join('\n'),/创建基线与已保存记录不一致/);
 const baselineOnly = {...creationInput,progressHistory:undefined};
 assert.match(validateOutput(skillId,creationOutput,baselineOnly).join('\n'),/无可绘历史/);
 creationOutput.result.progress.comparison = null;
 assert.match(validateOutput(skillId,creationOutput,baselineOnly).join('\n'),/已保存创建估工/);
 creationOutput.result.progress.comparison = {...comparison, asOf:creation.at, workload:[], creation,
  timing:{...comparison.timing,startOn:creation.at}} as typeof comparison;
 assert.deepEqual(validateOutput(skillId,creationOutput,baselineOnly),[]);
 assert.equal((analysisResponseSchema(baselineOnly,true) as any).properties.result.properties.progress.properties.comparison.properties.workload.minItems,0);
 assert.deepEqual(validateOutput(skillId,creationOutput,{
  ...baselineOnly, progressHistory:{historyBasis:'done_leaf_effort',points:[]},
 }),[]);
 const syntheticZero = structuredClone(creationOutput);
 syntheticZero.result.progress.comparison!.workload=[{...point,at:creation.at}];
 assert.match(validateOutput(skillId,syntheticZero,baselineOnly).join('\n'),/无可绘历史/);

 const observed = {...point, completedMinutes:75, scopeVersion:'scope-1'};
 const forecastTrend = {asOf:observed.at,scopeVersion:'scope-1',startMinutes:75,
  points:[{at:'2026-11-25',completedMinutes:300,note:'有已核对的交付依据'}]};
 const forecastChart = {...comparison,workload:[observed],forecastTrend,
  timing:{...comparison.timing,forecastOn:'2026-11-25',scopeVersion:'scope-1'}};
 const withForecast = {...output,result:{...output.result,progress:{...progress,comparison:forecastChart}}};
 const corrected = applyWeightedAnalysisProgress(withForecast,input) as typeof withForecast;
 assert.equal(corrected.result.progress.comparison?.timing.forecastOn,'2026-11-25');
 assert.deepEqual(corrected.result.progress.comparison?.forecastTrend,forecastTrend);
 const changedScope = applyWeightedAnalysisProgress(withForecast,{...input,criterionEwdMinutes:{c:400}}) as typeof withForecast;
 assert.equal(changedScope.result.progress.comparison?.timing.forecastOn,null);
 assert.equal(changedScope.result.progress.comparison?.forecastTrend,undefined);
});

test('activity replay validates daily weighted points and an independent prediction without a deadline', () => {
 const skillId = 'agentdoor-task-status-analyzer';
 const days = ['2026-11-14','2026-11-15','2026-11-16'];
 const scope = {scopeVersion:'scope-activity',criteriaVersion:4,effortVersion:4};
 const recipe = {invite:60,collect:90,summarize:150};
 const input = {
  requestId:'r', principalId:'p', teamId:'t', inputVersions:{}, taskId:'x',
  tasks:[{id:'x',version:5,status:'IN_PROGRESS',dueDate:null}],
  sources:days.map((_,i)=>({ref:'activity-'+i})),
  activityReplay:{days:days.map((at,index)=>({at,...scope,criterionEwdMinutes:recipe,
    evidenceRefs:['activity-'+index],connectToPrevious:index>0}))},
 };
 const workload = days.map((at,index)=>({
  at,...scope, scopeMinutes:300, completedMinutes:index===2?187.5:150, connectToPrevious:index>0,
  criterionAssessments:Object.keys(recipe).map(criterionId=>({criterionId,percent:criterionId==='summarize'?(index===2?50:25):75,
   evidenceRefs:['activity-'+index]})),
 }));
 const comparison = {
  historyBasis:'activity_replay',asOf:days[2],explanation:'按日回放估算',workload,creation:null,
  expected:{scopeVersion:null,points:[]},
  forecastTrend:{asOf:days[2],scopeVersion:scope.scopeVersion,startMinutes:187.5,
   points:[{at:'2026-11-22',completedMinutes:300,note:'沿当前评估节奏'}]},
  timing:{startOn:days[0],dueOn:null as string|null,forecastOn:'2026-11-22',scopeVersion:scope.scopeVersion,basis:'按回放预测'},
 };
 const output = {
  schemaVersion:'agentdoor.task-status-analysis.v0.1',skillId,ruleVersion:currentAnalysisChartRule,
  requestId:'r',principalId:'p',teamId:'t',inputVersions:{},coverage:{},evaluatedAt:'2026-11-20',
  status:'partial',evidenceRefs:[],unknowns:[],warnings:[],writeReceipt:null,
  result:{taskId:'x',taskVersion:5,formalStatus:'IN_PROGRESS',formalStatusUnchanged:true,
   criteriaVersion:null,criterionAssessments:[],currentSituation:{summary:'已核对三日活动',evidenceRefs:[]},
   nextActions:[],progress:{state:'unknown',displayPercent:null,totalEwdMinutes:null,completedEwdMinutes:null,
    completionPercent:null,comparison}},
 };
 assert.deepEqual(validateOutput(skillId,output,input),[]);
 assert.deepEqual(validateOutput(skillId,{...output,ruleVersion:'TASK-ANALYSIS-2026-11-20-v18'},input),[]);
 assert.deepEqual(validateOutput(skillId,{...output,ruleVersion:'TASK-ANALYSIS-2026-11-20-v19'},input),[]);
 const sameDayInput = {...input,tasks:[{...input.tasks[0],createdAt:days[0],effortBaseline:{at:days[0],minutes:300}}]};
 const sameDay = {...output,result:{...output.result,progress:{...output.result.progress,
  comparison:{...comparison,creation:{at:days[0],scopeMinutes:300}}}}};
 assert.deepEqual(validateOutput(skillId,sameDay,sameDayInput),[]);
 const schema:any = analysisResponseSchema(input,true);
 const chart = schema.properties.result.properties.progress.properties.comparison.anyOf[1].properties;
 assert.deepEqual(chart.historyBasis,{const:'activity_replay'});
 assert.equal(chart.workload.items.properties.completedMinutes.type,'number');
 const missing = structuredClone(output);
 missing.result.progress.comparison.workload.splice(1,1);
 assert.match(validateOutput(skillId,missing,input).join('\n'),/回放.*预测|回放.*连接/);
 const inflated = structuredClone(output);
 inflated.result.progress.comparison.workload[2].completedMinutes=200;
 assert.match(validateOutput(skillId,inflated,input).join('\n'),/回放.*加权/);
 const altered = structuredClone(output);
 altered.result.progress.comparison.timing.dueOn='2026-11-30';
 assert.match(validateOutput(skillId,altered,input).join('\n'),/截止.*不一致/);

 const creation = {at:'2026-11-09',scopeMinutes:300};
 const ids = [[],['invite'],[]];
 const confirmed = {
  ...input,
  tasks:[{...input.tasks[0],createdAt:creation.at,effortBaseline:{at:creation.at,minutes:300}}],
  activityReplay:{days:input.activityReplay.days.map((day,i)=>({...day,confirmedCriterionIds:ids[i]}))},
 };
 const weighted = structuredClone(output).result.progress.comparison;
 const withoutForecast = {...weighted,creation,forecastTrend:undefined,
  timing:{...weighted.timing,startOn:creation.at,forecastOn:null}};
 withoutForecast.workload[1].completedMinutes=165;
 assert.equal(withoutForecast.workload[1].criterionAssessments[0].percent,75);
 const applied = {...output,ruleVersion:'TASK-ANALYSIS-2026-11-20-v20',
  result:{...output.result,progress:{...output.result.progress,comparison:withoutForecast}}};
 assert.deepEqual(validateOutput(skillId,applied,confirmed),[]);
 assert.match(validateOutput(skillId,applied,{...confirmed,activityReplay:input.activityReplay}).join('\n'),/回放.*加权/);
 const originalStart = structuredClone(applied);
 originalStart.result.progress.comparison.timing.startOn=days[0];
 assert.match(validateOutput(skillId,originalStart,confirmed).join('\n'),/起点与任务创建日/);
 const double = structuredClone(applied);
 double.result.progress.comparison.workload[1].completedMinutes=210;
 assert.match(validateOutput(skillId,double,confirmed).join('\n'),/回放.*加权/);
 const removeBlue = structuredClone(applied);
 const invite = removeBlue.result.progress.comparison.workload[1].criterionAssessments[0];
 (invite as {percent:number|null}).percent=null;
 assert.deepEqual(validateOutput(skillId,removeBlue,confirmed),[]);
 (removeBlue.result.progress.comparison.workload[2].criterionAssessments[0] as {percent:number|null}).percent=null;
 assert.match(validateOutput(skillId,removeBlue,confirmed).join('\n'),/当日证据未完整覆盖/);
 const claimedDone = structuredClone(applied);
 claimedDone.result.progress.comparison.workload[2].completedMinutes=300;
 claimedDone.result.progress.comparison.workload[2].criterionAssessments=[];
 const event = {...claimedDone,result:{...claimedDone.result,progress:{...claimedDone.result.progress,
  comparison:{...claimedDone.result.progress.comparison,timing:{...claimedDone.result.progress.comparison.timing,completedOn:days[2]}}}}};
 const eventInput = {...confirmed,activityReplay:{days:confirmed.activityReplay.days.map((day,i)=>i===2
  ? {...day,taskConfirmed:true,scopeMinutes:300,criterionEwdMinutes:{}} : day)}};
 assert.deepEqual(validateOutput(skillId,event,eventInput),[]);
 assert.match(validateOutput(skillId,event,confirmed).join('\n'),/确认完成日期缺少该日/);

 const confirmedHistory = [
  {at:days[1],scopeVersion:scope.scopeVersion,scopeMinutes:300,completedMinutes:165,connectToPrevious:false},
  {at:days[2],scopeVersion:scope.scopeVersion,scopeMinutes:300,completedMinutes:187.5,connectToPrevious:true},
 ];
 const separated = {...output,result:{...output.result,progress:{...output.result.progress,
  comparison:{...comparison,creation,confirmedHistory,timing:{...comparison.timing,startOn:creation.at}}}}};
 assert.deepEqual(validateOutput(skillId,separated,confirmed),[]);
 const v21 = structuredClone(separated);
 v21.ruleVersion='TASK-ANALYSIS-2026-11-20-v21';
 v21.result.progress.comparison.confirmedHistory[0].completedMinutes=60;
 v21.result.progress.comparison.confirmedHistory[1].completedMinutes=0;
 assert.deepEqual(validateOutput(skillId,v21,confirmed),[]);
 const missingReversal = structuredClone(separated);
 missingReversal.result.progress.comparison.confirmedHistory.pop();
 assert.match(validateOutput(skillId,missingReversal,confirmed).join('\n'),/人工确认历史.*不一致/);
 const combined = structuredClone(separated);
 combined.result.progress.comparison.workload[1].completedMinutes+=60;
 assert.match(validateOutput(skillId,combined,confirmed).join('\n'),/回放.*加权/);
 const noConfirmedOutput = {...separated,result:{...separated.result,progress:{...separated.result.progress,
  comparison:{...separated.result.progress.comparison,confirmedHistory:undefined}}}};
 assert.match(validateOutput(skillId,noConfirmedOutput,confirmed).join('\n'),/人工确认历史.*不一致/);
 const confirmedSchema:any = analysisResponseSchema(confirmed,true);
 assert.ok(confirmedSchema.properties.result.properties.progress.properties.comparison.properties.confirmedHistory);

 const confirmedOnly = {...separated,result:{...separated.result,progress:{...separated.result.progress,
  comparison:{...separated.result.progress.comparison,workload:[],forecastTrend:undefined,
   confirmedHistory:[{at:days[2],scopeVersion:scope.scopeVersion,scopeMinutes:300,completedMinutes:300,connectToPrevious:false}],
   timing:{...separated.result.progress.comparison.timing,forecastOn:null,completedOn:days[2]}}}}};
 const singleEvent = {...confirmed,activityReplay:{days:eventInput.activityReplay.days.slice(-1)}};
 assert.deepEqual(validateOutput(skillId,confirmedOnly,singleEvent),[]);
 const withoutFormalEvent = {...singleEvent,activityReplay:{days:singleEvent.activityReplay.days.map(day=>
  ({...day,taskConfirmed:false,confirmedCriterionIds:['invite']}))}};
 assert.match(validateOutput(skillId,confirmedOnly,withoutFormalEvent).join('\n'),/人工确认历史.*不一致|缺少该日整任务确认/);

 const earlyUnquantified = {...confirmed,activityReplay:{days:[
  {...confirmed.activityReplay.days[0],at:'2026-11-10',scopeMinutes:300,confirmedCriterionIds:['invite'],criterionEwdMinutes:{}},
  ...confirmed.activityReplay.days,
 ]}};
 assert.deepEqual(validateOutput(skillId,separated,earlyUnquantified),[]);

 const confirmationDay = '2026-11-17';
 const laterConfirmation = {...confirmed,activityReplay:{days:[
  ...confirmed.activityReplay.days,
  {...confirmed.activityReplay.days[2],at:confirmationDay,confirmationOnly:true,confirmedCriterionIds:['invite']},
 ]}};
 const withKnownDayAssessment = {...laterConfirmation,activityReplay:{days:laterConfirmation.activityReplay.days.map(day=>
  day.at===confirmationDay ? {...day,criterionAiPercents:{collect:75 as const,summarize:50 as const}} : day)}};
 const sameForecast = structuredClone(separated);
 sameForecast.result.progress.comparison.confirmedHistory.push(
  {at:confirmationDay,scopeVersion:scope.scopeVersion,scopeMinutes:300,completedMinutes:202.5,connectToPrevious:true});
 assert.deepEqual(validateOutput(skillId,sameForecast,laterConfirmation),[]);
 assert.deepEqual(validateOutput(skillId,sameForecast,withKnownDayAssessment),[]);

 const unknownNewEvidence = {...laterConfirmation,activityReplay:{days:[
  ...confirmed.activityReplay.days,
  {...laterConfirmation.activityReplay.days[3],confirmationOnly:false},
  {...laterConfirmation.activityReplay.days[3],at:'2026-11-18'},
 ]}};
 const withoutUnknown = {...separated,result:{...separated.result,progress:{...separated.result.progress,
  comparison:{...separated.result.progress.comparison,forecastTrend:undefined,
   timing:{...separated.result.progress.comparison.timing,forecastOn:null}}}}};
 assert.deepEqual(validateOutput(skillId,withoutUnknown,unknownNewEvidence),[]);

 const laterUnconfirmed = {...withKnownDayAssessment,activityReplay:{days:[
  ...confirmed.activityReplay.days,
  {...confirmed.activityReplay.days[2],at:confirmationDay,confirmationOnly:true,confirmedCriterionIds:[],
   criterionAiPercents:{invite:75 as const,collect:75 as const,summarize:50 as const}},
 ]}};
 assert.deepEqual(validateOutput(skillId,separated,laterUnconfirmed),[]);
});
