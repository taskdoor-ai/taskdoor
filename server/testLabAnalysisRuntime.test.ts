import test from 'node:test';
import assert from 'node:assert/strict';
import {loadSkill,analysisRuntimeSnapshot} from './test-lab/skills.ts';
import {serializePackage} from '../src/test-lab/skill-package.ts';
import {splitSkillDocuments} from '../src/test-lab/markdown-files.ts';

const id='agentdoor-task-status-analyzer';
const entry=`skills/${id}/SKILL.md`;
const manifestPath=`skills/${id}/references/analysis-runtime.json`;
const mcp='skills/shared/production-mcp-contract.md';
const ewd='skills/agentdoor-ewd-progress/references/output-contract.md';
const history=`skills/${id}/references/product-rules.md`;
const makeSnapshot=(manifest:unknown,extra:{path:string;content:string}[]=[])=>serializePackage([
  {path:entry,content:'# 冻结分析入口'},
  {path:mcp,content:'# 冻结工具契约，仅属于此版本'},
  {path:ewd,content:'# 冻结 EWD 契约，仅属于此版本'},
  {path:history,content:'# 冻结历史资料，仅用于追溯'},
  {path:manifestPath,content:JSON.stringify(manifest)},
  ...extra,
]);
const manifest={version:1,mode:'analysis',files:[entry,mcp,ewd]};

test('新分析包冻结完整资料，仅将清单内的当前规则用于两种运行环境',()=>{
  const skill=loadSkill(id);
  const snapshot=splitSkillDocuments(skill.snapshot);
  const runtime=JSON.parse(snapshot.find(file=>file.path===manifestPath)!.content);
  const excluded=[history,'skills/agentdoor-ewd-progress/references/product-rules.md','skills/shared/product-rules.md'];
  assert.ok(snapshot.some(file=>file.path===manifestPath));
  for(const path of excluded){
    assert.ok(snapshot.some(file=>file.path===path),`完整包缺少追溯文件：${path}`);
    assert.ok(!skill.instructions.includes(`--- FILE: ${path} ---`));
    assert.ok(!skill.productionInstructions.includes(`--- FILE: ${path} ---`));
  }
  for(const instructions of [skill.instructions,skill.productionInstructions]){
    assert.deepEqual(splitSkillDocuments(instructions).map(file=>file.path),runtime.files);
  }
  assert.ok(Buffer.byteLength(skill.instructions)<Buffer.byteLength(skill.snapshot)*0.55);
  assert.equal(skill.outputMode,'legacy');
});

test('分析运行选择仅读取冻结包，不注入当前文件或当前清单',()=>{
  const snapshot=makeSnapshot(manifest);
  const skill=loadSkill(id,snapshot);
  assert.equal(skill.snapshot,snapshot);
  for(const instructions of [skill.instructions,skill.productionInstructions]){
    assert.ok(instructions.includes('# 冻结工具契约，仅属于此版本'));
    assert.ok(instructions.includes('# 冻结 EWD 契约，仅属于此版本'));
    assert.ok(!instructions.includes('# 冻结历史资料，仅用于追溯'));
    assert.ok(!instructions.includes('# 正式 TaskDoor MCP 调用契约'));
    assert.deepEqual(splitSkillDocuments(instructions).map(file=>file.path),manifest.files);
  }
});

test('旧分析快照没有运行清单时保留原文，不采用当前工作区清单',()=>{
  const snapshot=serializePackage([{path:entry,content:'# 旧分析入口'},{path:history,content:'# 旧历史规则原文'}]);
  const skill=loadSkill(id,snapshot);
  assert.equal(analysisRuntimeSnapshot(id,snapshot),undefined);
  assert.equal(skill.snapshot,snapshot);
  assert.ok(skill.instructions.includes(snapshot));
  assert.ok(skill.productionInstructions.includes(snapshot));
  assert.ok(!skill.instructions.includes(manifestPath));
});

test('分析清单拒绝未知模式、版本、重复清单项和缺少入口',()=>{
  for(const invalid of [
    {...manifest,mode:'preview'},
    {...manifest,version:2},
    {...manifest,files:[]},
    {...manifest,files:[entry,entry]},
    {...manifest,files:[mcp]},
  ])assert.throws(()=>loadSkill(id,makeSnapshot(invalid)),/分析运行文件清单无效/);
});

test('分析清单拒绝缺失文件、越界路径、不允许的引用及歧义冻结包',()=>{
  const missing=`skills/${id}/references/missing.md`;
  assert.throws(()=>loadSkill(id,makeSnapshot({...manifest,files:[entry,missing]})),/缺少冻结文件/);
  const forbidden=[
    '../secret.md',
    '/skills/shared/secret.md',
    'skills/shared/../secret.md',
    'skills/shared//secret.md',
    'skills/shared\\secret.md',
    'skills/agentdoor-member-matcher/references/output-contract.md',
    manifestPath,
  ];
  for(const path of forbidden){
    const extra=path===manifestPath?[]:[{path,content:'不可运行的文件'}];
    assert.throws(()=>loadSkill(id,makeSnapshot({...manifest,files:[entry,path]},extra)),/超出允许范围/);
  }
  assert.throws(()=>loadSkill(id,makeSnapshot(manifest,[{path:mcp,content:'第二份同路径内容'}])),/文件路径重复/);
});
