import test from 'node:test';
import assert from 'node:assert/strict';
import Ajv2020 from 'ajv/dist/2020.js';
import { analysisResponseSchema } from './test-lab/analysis-response-schema.ts';

const ajv = new Ajv2020({ allErrors: true, strict: false, validateFormats: false });
const input = {
  requestId: 'request-current', taskId: 'task-current',
  sources: [{ ref: 'task-current' }, { ref: 'observation-record-1' }],
  analysisContext: { tasks: [{ id: 'task-current', criteria: { items: [{ id: 'criterion-current', text: '完成本阶段结果' }] } }] },
};
const history = {
  scopeVersion: 'scope-current',
  creation: { at: '2026-11-01', scopeMinutes: 240 },
  workload: [{ at: '2026-11-02', scopeMinutes: 240, completedMinutes: 120, scopeVersion: 'scope-current' }],
};
function output(): any {
  return {
    schemaVersion: 'agentdoor.task-status-analysis.v0.1', skillId: 'agentdoor-task-status-analyzer',
    ruleVersion: 'TASK-ANALYSIS-2026-11-10-v12', requestId: input.requestId,
    principalId: 'member-current', teamId: 'team-current', inputVersions: { task: 2 },
    coverage: {}, evaluatedAt: '2026-11-10T08:00:00Z', status: 'partial',
    result: {
      taskId: input.taskId, taskVersion: 2, formalStatus: '进行中', formalStatusUnchanged: true,
      criteriaVersion: 1,
      criterionAssessments: [{
        criterionId: 'criterion-current', text: '完成本阶段结果', criteriaVersion: 1, state: 'current',
        percent: 50, completedContent: ['主体结果已提供'], remainingContent: ['约定核验尚未完成'],
        pendingChecks: [], reason: '当前内容包含主体结果，约定核验仍待完成。', evidenceRefs: ['observation-record-1'],
      }],
      currentSituation: {
        summary: '主体结果已提供，约定核验尚未完成。',
        confirmedResults: [{ text: '主体结果已提供。', evidenceRefs: ['observation-record-1'] }],
        unmetResults: [], pendingChecks: [], recentChanges: [], evidenceRefs: ['task-current'],
      },
      nextActions: [{ action: '完成约定核验。', actorId: null, diagnosisType: null, reason: '核验属于本阶段承诺。', evidenceRefs: ['criterion-current'] }],
      progress: {
        state: 'unknown', displayPercent: null, ewdResultRef: null, inputVersions: { task: 2 },
        estimate: null, totalEwdMinutes: null, completedEwdMinutes: null, completionPercent: null,
        knownCompletedEwdMinutes: null, unconfirmedEwdMinutes: null, trend: null, comparison: null,
        reason: '现有信息尚不足以形成完整工作量，保留未知。',
      },
    },
    evidenceRefs: ['request-current', 'task-current'], unknowns: ['尚缺必要工作条件'], warnings: [], writeReceipt: null,
  };
}
function estimate(): any {
  const dimension = { decision: 'not_applicable', work: '无额外工作', quantity: null, reason: '已包含在主体工作中。', evidenceRefs: ['task-current'] };
  return {
    basis: 'platform', estimationRuleVersion: 'ewd-current',
    items: [{
      id: 'candidate-work-1', breakdownItem: '完成主体结果及约定核验', criteriaRefs: ['criterion-current'],
      dimensionChecks: Object.fromEntries(['deliverableScale', 'implementationDifficulty', 'uncertainty', 'inputReadiness', 'coordination', 'iteration', 'verification', 'tooling'].map(key => [key, structuredClone(dimension)])),
      quantity: '一项结果', basis: '按已知工作范围估算。', additionalFactors: [],
      threePoint: { optimisticMinutes: 60, mostLikelyMinutes: 120, pessimisticMinutes: 180, expectedMinutes: 120 },
      ewdMinutes: 120, evidenceRefs: ['task-current'],
    }],
    knownEwdMinutes: 120, totalEwdMinutes: 120, personDays: 0.25, assumptions: [], unknowns: [],
  };
}
function recordedOutput(): any {
  const o = output();
  o.result.progress.comparison = {
    asOf: '2026-11-10', explanation: '仅保留输入中的历史和创建记录。', workload: history.workload,
    creation: history.creation,
    expected: { scopeVersion: 'scope-current', points: [] },
    timing: { startOn: '2026-11-01', dueOn: null, forecastOn: null, scopeVersion: 'scope-current', basis: '已保存业务记录。' },
  };
  o.result.progress.trend = {
    points: [{ at: '2026-11-02', totalEwdMinutes: 240, completedEwdMinutes: 120, unconfirmedEwdMinutes: 0, inputVersions: { task: 2 }, changeReasons: ['保存内容核对'] }],
    explanation: '只有一个真实历史观察点。',
  };
  return o;
}
function validate(value: unknown, schemaInput: Parameters<typeof analysisResponseSchema>[0] = input) {
  const check = ajv.compile(analysisResponseSchema(schemaInput));
  return { valid: check(value), errors: ajv.errorsText(check.errors) };
}

test('无历史及无估算提案时保留明确未知，不强制生成估算或燃起图', () => {
  const result = validate(output());
  assert.equal(result.valid, true, result.errors);
});

test('标准 native schema 使用平坦完整对象并先列内容，避免提供方只生成稀疏分支', () => {
  const schema: any = analysisResponseSchema(input);
  const criterion = schema.properties.result.properties.criterionAssessments.items;
  assert.equal(criterion.anyOf, undefined);
  const keys = Object.keys(criterion.properties);
  assert.deepEqual(keys, ['criterionId', 'text', 'criteriaVersion', 'completedContent', 'remainingContent', 'pendingChecks', 'reason', 'evidenceRefs', 'state', 'percent']);
  assert.deepEqual(criterion.required, keys);
  const o = output();
  assert.equal(validate(o).valid, true);
  o.result.criterionAssessments = [{ completedContent: [] }];
  assert.equal(validate(o).valid, false);
});

test('完整补估提案可读取，缺少明细或三点估算不能伪装成完整提案', () => {
  const o = output(); o.result.progress.estimate = estimate();
  assert.equal(validate(o).valid, true);
  delete o.result.progress.estimate.items[0].threePoint;
  assert.equal(validate(o).valid, false);
  o.result.progress.estimate = { knownEwdMinutes: 120, totalEwdMinutes: 120, personDays: 0.25 };
  assert.equal(validate(o).valid, false);
});

test('提案保留未知明细及离线文本标准，候选明细 ID 不会变成证据来源', () => {
  const o = output(); const e = estimate();
  e.items[0].criteriaRefs = [{ taskId: 'task-current', index: 0, text: '完成本阶段结果' }];
  e.items[0].threePoint = { optimisticMinutes: null, mostLikelyMinutes: null, pessimisticMinutes: null, expectedMinutes: null };
  e.items[0].ewdMinutes = null; e.knownEwdMinutes = 0; e.totalEwdMinutes = null; e.personDays = null; e.unknowns = ['必要工作条件未知'];
  o.result.progress.estimate = e;
  assert.equal(validate(o).valid, true);
  e.items[0].evidenceRefs = ['candidate-work-1'];
  assert.equal(validate(o).valid, false);
});

test('所有层级引用只能使用当前来源目录，能阻止来源 ID 的拼写错误', () => {
  const changes = [
    (o: any) => { o.evidenceRefs = ['observation-observation-record-1']; },
    (o: any) => { o.result.currentSituation.confirmedResults[0].evidenceRefs = ['observation-observation-record-1']; },
    (o: any) => { o.result.nextActions[0].evidenceRefs = ['observation-observation-record-1']; },
    (o: any) => { o.result.criterionAssessments[0].evidenceRefs = ['observation-observation-record-1']; },
    (o: any) => { o.result.progress.estimate = estimate(); o.result.progress.estimate.items[0].dimensionChecks.verification.evidenceRefs = ['observation-observation-record-1']; },
  ];
  for (const change of changes) { const o = output(); change(o); assert.equal(validate(o).valid, false); }
});

test('当前情况与下一步必须符合契约，错误字段及缺失结构会被拒绝', () => {
  const malformed = [
    (o: any) => { o.result.currentSituation = {}; },
    (o: any) => { o.result.currentSituation.confirmedResults = ['已完成']; },
    (o: any) => { o.result.nextActions = [{ action: '继续' }]; },
    (o: any) => { o.result.nextActions[0].diagnosisType = 'unverified_blockage'; },
    (o: any) => { o.result.progress.predictedCompletionAt = '2026-11-11'; },
  ];
  for (const change of malformed) { const o = output(); change(o); assert.equal(validate(o).valid, false); }
});

test('部分量与提案用明确 null 表达未生成，不能遗漏整个输出分支', () => {
  for (const key of ['estimate', 'knownCompletedEwdMinutes', 'unconfirmedEwdMinutes']) {
    const o = output(); delete o.result.progress[key];
    assert.equal(validate(o).valid, false, `缺少 ${key} 应被拒绝`);
  }
});

test('有真实历史时保留已有创建基线，无创建记录时仍可返回历史', () => {
  const withHistory = { ...input, evidence: [{ content: JSON.stringify(history) }] };
  const o = recordedOutput();
  assert.equal(validate(o, withHistory).valid, true);
  delete o.result.progress.comparison.creation;
  assert.equal(validate(o, withHistory).valid, false);
  const { creation: _creation, ...withoutCreation } = history;
  o.result.progress.comparison.creation = null;
  assert.equal(validate(o, { ...input, evidence: [{ content: JSON.stringify({ ...withoutCreation, timing: { startOn: '2026-11-01' } }) }] }).valid, true);
  o.result.progress.comparison = null;
  assert.equal(validate(o, withHistory).valid, false);
});

test('结构化历史未附正式起点时允许比较未知，业务材料的起点不由 schema 否定', () => {
  const { creation: _creation, ...withoutStart } = history;
  const recordedInput = { ...input, evidence: [{ content: JSON.stringify(withoutStart) }] };
  const o = recordedOutput();
  assert.equal(validate(o, recordedInput).valid, true);
  o.result.progress.comparison = null;
  assert.equal(validate(o, recordedInput).valid, true);
});

test('来源目录兼容上下文入口和无目录调用，EWD 结果引用使用独立标识', () => {
  const o = output();
  o.result.progress.ewdResultRef = 'stored-ewd-result-current';
  assert.equal(validate(o).valid, true);
  assert.equal(validate(o, {}).valid, true);
  const contextInput = {
    requestId: input.requestId, taskId: input.taskId, analysisContext: input.analysisContext,
    context: { sourceRefs: [{ id: 'task-current' }, { id: 'observation-record-1' }], discussions: [{ id: 'discussion-current' }] },
  };
  o.result.nextActions[0].evidenceRefs = ['discussion-current'];
  assert.equal(validate(o, contextInput).valid, true);
});

test('包络完整回显本次版本，未引用成员版本抄错也会拒绝，EWD 版本保持独立', () => {
  const inputVersions = {
    tasks: { 'task-current': 2 },
    responsibilities: { 'people-test-wrong-history-zhou': 3 },
    evidence: { 'observation-record-1': 1 },
  };
  const versionedInput = { ...input, inputVersions };
  const o = output();
  o.inputVersions = structuredClone(inputVersions);
  o.result.progress.inputVersions = { task: 2, estimate: 1 };
  assert.equal(validate(o, versionedInput).valid, true);
  o.inputVersions.responsibilities['people-test-wrong-history-zhou'] = 4;
  assert.equal(validate(o, versionedInput).valid, false);
  o.inputVersions = structuredClone(inputVersions);
  delete o.inputVersions.responsibilities['people-test-wrong-history-zhou'];
  assert.equal(validate(o, versionedInput).valid, false);
});

test('不可读历史或只有创建记录不强制补造历史，图表分钟保持安全整数', () => {
  assert.equal(validate(output(), { ...input, evidence: [{ content: JSON.stringify(history), readState: 'unavailable' }] }).valid, true);
  assert.equal(validate(output(), { ...input, evidence: [{ content: JSON.stringify({ creation: history.creation }) }] }).valid, true);
  const o = recordedOutput(); o.result.progress.comparison.workload = [{ ...history.workload[0], completedMinutes: 1.5 }];
  assert.equal(validate(o, { ...input, evidence: [{ content: JSON.stringify(history) }] }).valid, false);
  o.result.progress.comparison.workload[0].completedMinutes = Number.MAX_SAFE_INTEGER + 1;
  assert.equal(validate(o, { ...input, evidence: [{ content: JSON.stringify(history) }] }).valid, false);
});
