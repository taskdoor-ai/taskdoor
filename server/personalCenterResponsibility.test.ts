import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { allTeamWorkspaceNodes } from "../src/ai/mock/data/teamWorkspaceScenarios";
import { taskDetailMocks } from "../src/ai/mock/data/taskDetailMocks";
import { activeMembership } from "../src/features/members/lib/team-membership-lifecycle";
import { canReadWorkspaceTask } from "../src/features/tasks/lib/task-access";
import { initialPersonalCenterState, loadPersonalCenterState } from "../src/ai/mock/data/memberProfiles";
import { applyResponsibilityProposal, rebaseResponsibilityUpdateProposal, splitResponsibilityContent } from "../src/ai/mock/lib/responsibilityProposals";

const componentSource = readFileSync(new URL("../src/features/members/components/PersonalCenterPage.tsx", import.meta.url), "utf8");
const dialogSource = readFileSync(new URL("../src/app/workspace/components/PersonalInfoDialog.tsx", import.meta.url), "utf8");
const buttonSource = readFileSync(new URL("../src/shared/ui/button.tsx", import.meta.url), "utf8");
const selectComponentSource = readFileSync(new URL("../src/shared/ui/select.tsx", import.meta.url), "utf8");
const stylesheetSource = readFileSync(new URL("../src/shared/styles/personal-center.css", import.meta.url), "utf8");
const toastStylesheetSource = readFileSync(new URL("../src/shared/styles/toast.css", import.meta.url), "utf8");

test("members table lets team admins edit one active member responsibility at a time", () => {
  assert.match(
    componentSource,
    /className="team-member-list-head"><span>\{m\('user'\)\}<\/span><span>\{m\('responsibility'\)\}<\/span><span>\{m\('role'\)\}<\/span>/,
  );
  assert.match(
    componentSource,
    /const responsibility = resolveTeamMemberResponsibility\(membership, member\);/,
  );
  assert.match(
    componentSource,
    /const \[editingMembershipId, setEditingMembershipId\] = useState<string \| null>\(null\)/,
  );
  assert.match(componentSource, /aria-label=\{m\("editMemberResponsibility", \{ name: member\?\.name \?\? membership\.email \}\)\}/);
  assert.match(componentSource, /<Pencil\b[^>]*aria-hidden="true"/);
  assert.match(componentSource, /className="team-member-responsibility-editor"[\s\S]*?>\{m\('cancel'\)\}<\/Button>[\s\S]*?>\{m\('save'\)\}<\/Button>/);
  assert.match(componentSource, /canManage && membership\.status === "active"/);
  assert.doesNotMatch(componentSource, /team-member-responsibility[^>]*contentEditable/);
});

test("responsibility column has readable desktop and narrow-screen layouts", () => {
  const narrowStyles = stylesheetSource.slice(
    stylesheetSource.indexOf("@media (max-width: 760px)"),
    stylesheetSource.indexOf("@media (max-width: 640px) {"),
  );

  assert.match(
    stylesheetSource,
    /\.team-member-list-head, \.team-member-list li \{[^}]*grid-template-columns:\s*minmax\(220px, \.9fr\)\s+minmax\(240px, 1\.15fr\)\s+minmax\(150px, \.38fr\)/s,
  );
  assert.match(stylesheetSource, /\.team-member-responsibility \{[^}]*display:\s*flex[^}]*min-width:\s*0/s);
  assert.match(stylesheetSource, /\.team-member-responsibility-text \{[^}]*display:\s*-webkit-box[^}]*overflow:\s*hidden[^}]*-webkit-line-clamp:\s*2/s);
  assert.match(
    stylesheetSource,
    /@media \(max-width: 1120px\) \{[\s\S]*?\.team-member-list-head, \.team-member-list li \{[^}]*grid-template-columns:\s*minmax\(160px, \.9fr\)\s+minmax\(0, 1\.15fr\)\s+minmax\(120px, \.38fr\)/s,
  );
  assert.match(
    narrowStyles,
    /\.team-member-list-head \{\s*display:\s*none[^}]*}[\s\S]*?\.team-member-list li \{[^}]*grid-template-columns:\s*minmax\(0, 1fr\)[^}]*}[\s\S]*?\.team-member-responsibility \{[^}]*grid-column:\s*1\s*\/\s*-1/s,
  );
  assert.doesNotMatch(narrowStyles, /-webkit-line-clamp:\s*unset|overflow:\s*visible|display:\s*block/);
});

test("my responsibility follows personal information in the personal settings navigation", () => {
  const navSource = dialogSource.slice(dialogSource.indexOf("<nav>"), dialogSource.indexOf("</nav>") + "</nav>".length);
  const personalSettingsStart = navSource.indexOf("<span>{m('personalSettings')}</span>");
  const teamSettingsStart = navSource.indexOf("<span>{m('teamManagement')}</span>");
  const personalSettingsSource = navSource.slice(personalSettingsStart, teamSettingsStart);
  const teamSettingsSource = navSource.slice(teamSettingsStart);

  assert.ok(personalSettingsStart >= 0, "设置导航应保留个人设置分组");
  assert.ok(teamSettingsStart > personalSettingsStart, "团队设置应位于个人设置之后");
  assert.ok(
    personalSettingsSource.indexOf('changeModule("profile")') < personalSettingsSource.indexOf('changeModule("responsibility")'),
    "我的职责应紧随个人信息，归入个人设置",
  );
  assert.match(personalSettingsSource, />\{m\('profile'\)\}<\/span>[\s\S]*?>\{m\('myResponsibilities'\)\}<\/span>/);
  assert.doesNotMatch(teamSettingsSource, /changeModule\("responsibility"\)|>\{m\('myResponsibilities'\)\}<\/span>/);
});

test("responsibility view is a single wide document editor with team switching in its toolbar", () => {
  const panelSource = componentSource.slice(
    componentSource.indexOf("export function PersonalResponsibilityPanel"),
    componentSource.indexOf("function ResponsibilityStatementList"),
  );
  const dialogPanelCall = dialogSource.slice(
    dialogSource.indexOf('<PersonalResponsibilityPanel'),
    dialogSource.indexOf('/>', dialogSource.indexOf('<PersonalResponsibilityPanel')) + 2,
  );
  const workspaceRule = stylesheetSource.match(/\.personal-responsibility-workspace \{[^}]*}/s)?.[0] ?? "";
  const statementListRule = stylesheetSource.match(/\.responsibility-document-copy > ul \{[^}]*}/s)?.[0] ?? "";

  assert.doesNotMatch(componentSource, /function ResponsibilitySuggestions|responsibility-suggestions/);
  assert.doesNotMatch(panelSource, /<aside/);
  assert.match(panelSource, /onActiveTeamChange:\s*\(teamId:\s*string\)\s*=>\s*void/);
  assert.match(dialogPanelCall, /onActiveTeamChange=\{onActiveTeamChange\}/);
  assert.match(dialogPanelCall, /onRequestContextChange=\{requestResponsibilityAction\}/);
  assert.match(panelSource, /className="responsibility-toolbar"[\s\S]*?<TeamSelect\b/);
  assert.match(
    panelSource,
    /const changeTeam = \(teamId: string\)[\s\S]*?onRequestContextChange\(\(\) => \{[\s\S]*?resetResponsibilityDraft\(\)[\s\S]*?onActiveTeamChange\(teamId\)/,
  );
  assert.match(panelSource, /<TeamSelect\b[\s\S]*?onValueChange=\{\(value\) => changeTeam\(String\(value\)\)\}[\s\S]*?value=\{selectedTeam\.id\}/);
  assert.match(panelSource, /<SelectTrigger\b[^>]*aria-label=\{m\("switchResponsibilityTeam", \{ team: mockTeamName\(locale, selectedTeam\.id, selectedTeam\.name\) \}\)\}/);
  assert.doesNotMatch(workspaceRule, /max-width:\s*var\(--ad-reading-max\)/);
  assert.doesNotMatch(workspaceRule, /grid-template-columns/);
  assert.doesNotMatch(statementListRule, /max-width:\s*var\(--ad-reading-max\)/);
});

test("team switch shows names without team logos", () => {
  const panelSource = componentSource.slice(
    componentSource.indexOf("export function PersonalResponsibilityPanel"),
    componentSource.indexOf("function ResponsibilityStatementList"),
  );
  const selectStart = panelSource.indexOf("<TeamSelect", panelSource.indexOf('className="responsibility-team-control"'));
  const selectEnd = panelSource.indexOf("</TeamSelect>", selectStart) + "</TeamSelect>".length;
  const selectSource = panelSource.slice(selectStart, selectEnd);

  assert.match(
    selectSource,
    /<SelectTrigger\b[^>]*className="responsibility-team-select"[^>]*>[\s\S]*?<SelectValue>\{mockTeamName\(locale, selectedTeam\.id, selectedTeam\.name\)\}<\/SelectValue>[\s\S]*?<\/SelectTrigger>/,
    "触发器应保留完整团队名",
  );
  assert.doesNotMatch(selectSource, /<TeamLogo\b/, "团队切换器不应展示 Logo");
  assert.doesNotMatch(selectSource, /<SelectContent\b[^>]*alignItemWithTrigger=\{false\}/, "应保留 Base UI 默认的选中项与触发器对齐能力");
  assert.match(
    selectComponentSource,
    /data-slot="select-content"[\s\S]{0,700}?w-\(--anchor-width\)/,
    "Select 弹层应保持与触发器相同的锚点宽度",
  );
  assert.match(
    selectSource,
    /state\.teams\.map\([\s\S]*?<SelectItem\b[^>]*className="responsibility-team-option"[^>]*value=\{team\.id\}[^>]*>\{mockTeamName\(locale, team\.id, team\.name\)\}<\/SelectItem>/,
    "每个 SelectItem 应只显示完整团队名",
  );
  assert.match(selectComponentSource, /<SelectPrimitive\.ItemIndicator[\s\S]*?<CheckIcon\b/, "当前团队项应由 Base UI 显示勾选标记");
  assert.doesNotMatch(stylesheetSource, /\.responsibility-team-option \.team-logo-|\.responsibility-team-select > \.team-logo-sm/);
});

test("responsibility is edited as one large text document instead of separate rows", () => {
  const panelSource = componentSource.slice(
    componentSource.indexOf("export function PersonalResponsibilityPanel"),
    componentSource.indexOf("function ResponsibilityStatementList"),
  );
  const statementSource = componentSource.slice(
    componentSource.indexOf("function ResponsibilityStatementList"),
  );

  assert.match(panelSource, /const \[responsibilityDraft, setResponsibilityDraft\] = useState\(selectedTeam\.responsibilityDocument\.content\)/);
  assert.match(panelSource, /const saveResponsibilityDocument = \(\)[\s\S]*?const content = responsibilityDraft\.trim\(\)[\s\S]*?responsibilityDocument: \{[\s\S]*?content,/);
  assert.match(
    statementSource,
    /<Textarea\b[\s\S]*?aria-label=\{m\('responsibilityDescription'\)\}[\s\S]*?id="responsibility-document-editor"[\s\S]*?rows=\{expanded \? 4 : 8\}[\s\S]*?value=\{dirty \? draft : responsibilityMockText\(locale, team\)\}[\s\S]*?\/>/,
    "应以一个大文本框承载整份责任正文",
  );
  assert.match(statementSource, /className="responsibility-document-editor-actions"[\s\S]*?disabled=\{!dirty\}[\s\S]*?>\{m\('cancel'\)\}<\/Button>[\s\S]*?disabled=\{!dirty\}[\s\S]*?>\{m\('save'\)\}<\/Button>/);
  assert.match(statementSource, /<Textarea[\s\S]*?<div className="responsibility-document-editor-footer">[\s\S]*?m\("lastUpdated"[\s\S]*?document\.updatedBy[\s\S]*?document\.updatedAt[\s\S]*?responsibility-document-editor-actions/);
  assert.doesNotMatch(panelSource, /<footer>本机原型，最近由/);
  assert.match(panelSource, /toast\.success\(message\)/, "责任保存使用全局操作提示");
  assert.match(toastStylesheetSource, /\.ad-toast-viewport \{[^}]*top:\s*max\(var\(--ad-space-6, 24px\)[^}]*left:\s*50%[^}]*transform:\s*translateX\(-50%\)/s, "操作结果 Toast 应统一显示在顶部居中");
  assert.doesNotMatch(stylesheetSource, /\.personal-center-toast/, "页面不再维护独立的浮动提示");
  assert.doesNotMatch(statementSource, /responsibility-statement-row|编辑责任：|添加一条责任|<Pencil\b/);
  assert.doesNotMatch(panelSource, /editingParagraphIndex|editingParagraphDraft|deleteParagraphIndex/);
});

test("我的职责只保留自动更新和分析职责变化，不再提供独立的 AI 建议入口", () => {
  const editor = componentSource.slice(componentSource.indexOf("function ResponsibilityStatementList"));
  const head = editor.slice(editor.indexOf('className="responsibility-document-editor-head"'), editor.indexOf("<Textarea"));
  const messages = readFileSync(new URL("../src/shared/i18n/module-messages.ts", import.meta.url), "utf8");
  assert.match(head, /role="switch"/);
  assert.doesNotMatch(head, /<Button|Sparkles/);
  assert.doesNotMatch(editor, /responsibility-ai-suggestions-trigger|hideAiSuggestions|viewAiSuggestions|["']aiSuggestions["']/);
  assert.doesNotMatch(stylesheetSource, /responsibility-update-trigger/);
  assert.doesNotMatch(messages, /["'](?:hideAiSuggestions|viewAiSuggestions|aiSuggestions)["']|“AI 建议”|under AI suggestions/);
  assert.match(editor, /onClick=\{analyzeResponsibilities\}[\s\S]*?m\("analyzeResponsibilities"\)/);
});

test("分析后用顶部提示引导查看完整的职责更新，直接展示预览", () => {
  const editor = componentSource.slice(componentSource.indexOf("function ResponsibilityStatementList"));
  assert.match(editor, /prepareResponsibilityUpdate\(team\)/);
  assert.match(editor, /setSuggestionsOpen\(true\)[\s\S]*?toast\.success\(m\("responsibilityAnalysisPending"\)/);
  assert.match(editor, /expanded && <div[\s\S]*?role="region" className="responsibility-update-panel"/);
  assert.match(editor, /m\("suggestedUpdate"\)[\s\S]*?responsibilityMockText\(locale, team, review\.content\)/);
  assert.match(editor, /aria-busy=\{analyzing\}[\s\S]*?disabled=\{analyzing \|\| dirty\}[\s\S]*?variant="inference"/);
  assert.match(buttonSource, /inference:\s*"[^"]*bg-\[var\(--ad-inference-soft\)\][^"]*!text-\[color:var\(--ad-inference\)\][^"]*"/);
  assert.match(stylesheetSource, /\.responsibility-update-panel \{[^}]*border: 1px dashed var\(--ad-border-strong\)[^}]*background: var\(--ad-surface\);/);
  assert.match(stylesheetSource, /\.responsibility-update-copy \{[^}]*white-space:\s*pre-wrap/);
});

test("职责建议只展示全文、忽略与确认更新，不提供依据入口、列表或任务跳转", () => {
  const editor = componentSource.slice(componentSource.indexOf("function ResponsibilityStatementList"));
  const panel = editor.slice(editor.indexOf('className="responsibility-update-panel"'));
  assert.match(panel, /responsibility-update-copy[\s\S]*?review\.content/);
  assert.equal(panel.match(/<Button\b/g)?.length, 2);
  assert.match(panel, /m\("ignore"\)[\s\S]*?m\("confirmResponsibilityUpdate"\)/);
  assert.doesNotMatch(editor, /[Ee]vidence|<a\b|<details\b/);
  assert.doesNotMatch(dialogSource, /getEvidenceHref/);
  assert.doesNotMatch(stylesheetSource, /responsibility-(?:proposal-)?evidence/);
  assert.match(dialogSource, /<AuditLogPanel\b[^>]*onOpenTask=\{onOpenEvidence\}/);
});

test("各团队的分析来源属于对应团队且演示成员有读取权限", () => {
  for (const team of initialPersonalCenterState.teams) {
    for (const item of team.observedClaims.flatMap(claim => claim.evidence ?? [])) {
      if (!item.taskId) continue;
      const task = allTeamWorkspaceNodes.find(node => node.id === item.taskId && node.teamId === team.id);
      assert.ok(task?.kind === "task", item.label);
      const actor = initialPersonalCenterState.profile.name;
      const participantIds = task.participantIds ?? taskDetailMocks[task.id as keyof typeof taskDetailMocks]?.participants;
      assert.ok(canReadWorkspaceTask({ ownerId: task.ownerId, participantIds }, actor, !!activeMembership(team, actor)), item.label);
    }
  }
});

test("creator analysis still refers to the original source tasks", () => {
  const team = initialPersonalCenterState.teams.find((item) => item.id === "creator-commerce");
  assert.ok(team);
  const updateClaim = team.observedClaims.find((claim) => claim.proposal?.operation === "update");
  assert.ok(updateClaim);
  assert.deepEqual(
    updateClaim.evidence?.map((evidence) => evidence.taskId),
    ["fragrance-creator-wrapup", "fragrance-growth"],
  );
});

test("responsibility evidence keeps the update time without the local synthetic task explanation", () => {
  const evidence = initialPersonalCenterState.teams.flatMap((team) => team.observedClaims.flatMap((claim) => claim.evidence ?? []));
  assert.equal(evidence.some((item) => item.meta.includes("本地合成任务")), false);
  assert.equal(evidence.find((item) => item.id === "factory-pvt-gate")?.meta, "今天");
});

test("loading saved responsibility evidence removes the legacy local synthetic task explanation", () => {
  const saved = JSON.parse(JSON.stringify(initialPersonalCenterState)) as typeof initialPersonalCenterState;
  const evidence = saved.teams
    .flatMap((team) => team.observedClaims)
    .flatMap((claim) => claim.evidence ?? [])
    .find((item) => item.id === "factory-pvt-gate");
  assert.ok(evidence);
  evidence.meta = "本地合成任务 · 今天";
  const previousLocalStorage = Object.getOwnPropertyDescriptor(globalThis, "localStorage");
  Object.defineProperty(globalThis, "localStorage", {
    configurable: true,
    value: {
      getItem: (key: string) => key === "agentdoor-personal-center-v6" ? JSON.stringify(saved) : null,
    },
  });
  try {
    const loaded = loadPersonalCenterState();
    const loadedEvidence = loaded.teams
      .flatMap((team) => team.observedClaims)
      .flatMap((claim) => claim.evidence ?? [])
      .find((item) => item.id === "factory-pvt-gate");
    assert.equal(loadedEvidence?.meta, "今天");
  } finally {
    if (previousLocalStorage) Object.defineProperty(globalThis, "localStorage", previousLocalStorage);
    else Reflect.deleteProperty(globalThis, "localStorage");
  }
});

test("修改和新增共用一组整份确认及忽略操作，编辑期间禁止确认", () => {
  const editor = componentSource.slice(componentSource.indexOf("function ResponsibilityStatementList"));
  assert.equal(editor.match(/onResolve\("accepted"\)/g)?.length, 1);
  assert.equal(editor.match(/onResolve\("hidden"\)/g)?.length, 1);
  assert.equal(editor.match(/<Textarea\b/g)?.length, 1);
  assert.match(editor, /review\.status === "pending" && review\.changed && <Button disabled=\{dirty\} onClick=\{\(\) => onResolve\("accepted"\)\}[\s\S]*?m\("confirmResponsibilityUpdate"\)/);
  assert.match(componentSource, /decision === "accepted" && responsibilityDirty[\s\S]*?resolveResponsibilityUpdate\(current, selectedTeam, decision,/);
  assert.doesNotMatch(editor, /<Plus\b|ResponsibilityAddRow|responsibility-add-row|onResolve\(claim,/);
});

test("add and update proposals apply distinct document operations", () => {
  const team = initialPersonalCenterState.teams.find((item) => item.id === "creator-commerce");
  assert.ok(team);
  const updateClaim = team.observedClaims.find((claim) => claim.proposal?.operation === "update");
  const addClaim = team.observedClaims.find((claim) => claim.proposal?.operation === "add");
  assert.ok(updateClaim);
  assert.ok(addClaim);

  const updated = applyResponsibilityProposal(team.responsibilityDocument, updateClaim, "更新后的责任");
  assert.equal(updated.status, "applied");
  assert.deepEqual(splitResponsibilityContent(updated.content), ["更新后的责任"]);
  assert.equal("previousText" in updated ? updated.previousText : undefined, "达人带货目标、预算、跨角色协调与最终结果");

  const added = applyResponsibilityProposal(team.responsibilityDocument, addClaim, "新增的责任");
  assert.equal(added.status, "applied");
  assert.deepEqual(splitResponsibilityContent(added.content), ["达人带货目标、预算、跨角色协调与最终结果", "新增的责任"]);
});

test("one-click proposal actions are idempotent", () => {
  const team = initialPersonalCenterState.teams.find((item) => item.id === "creator-commerce");
  assert.ok(team);
  const updateClaim = team.observedClaims.find((claim) => claim.proposal?.operation === "update");
  const addClaim = team.observedClaims.find((claim) => claim.proposal?.operation === "add");
  assert.ok(updateClaim);
  assert.ok(addClaim);
  assert.equal(updateClaim.proposal?.operation, "update");
  const updateProposal = updateClaim.proposal;

  const unchangedUpdate = applyResponsibilityProposal(
    team.responsibilityDocument,
    updateClaim,
    updateProposal.target.expectedText,
  );
  assert.equal(unchangedUpdate.status, "duplicate");
  assert.equal(unchangedUpdate.content, team.responsibilityDocument.content);

  const duplicateAdd = applyResponsibilityProposal(
    team.responsibilityDocument,
    addClaim,
    team.responsibilityDocument.content,
  );
  assert.equal(duplicateAdd.status, "duplicate");
  assert.equal(duplicateAdd.content, team.responsibilityDocument.content);
});

test("an outdated update proposal cannot overwrite the responsibility document", () => {
  const team = initialPersonalCenterState.teams.find((item) => item.id === "creator-commerce");
  assert.ok(team);
  const updateClaim = team.observedClaims.find((claim) => claim.proposal?.operation === "update");
  assert.ok(updateClaim);
  const staleDocument = { ...team.responsibilityDocument, revisionId: "RESP-CREATOR-NEW" };
  const result = applyResponsibilityProposal(staleDocument, updateClaim, "不应写入");
  assert.equal(result.status, "conflict");
  assert.equal(result.content, team.responsibilityDocument.content);
});

test("an update proposal can safely rebase when its exact target is unchanged", () => {
  const team = initialPersonalCenterState.teams.find((item) => item.id === "creator-commerce");
  assert.ok(team);
  const updateClaim = team.observedClaims.find((claim) => claim.proposal?.operation === "update");
  assert.ok(updateClaim);
  const newerDocument = { ...team.responsibilityDocument, revisionId: "RESP-CREATOR-NEW" };
  const rebasedClaim = rebaseResponsibilityUpdateProposal(newerDocument, updateClaim);
  assert.equal(rebasedClaim.proposal?.operation === "update" ? rebasedClaim.proposal.baseRevisionId : undefined, newerDocument.revisionId);
  assert.equal(applyResponsibilityProposal(newerDocument, rebasedClaim, "安全更新后的责任").status, "applied");

  const changedDocument = { ...newerDocument, content: "原责任已经变化" };
  const unchangedClaim = rebaseResponsibilityUpdateProposal(changedDocument, updateClaim);
  assert.equal(applyResponsibilityProposal(changedDocument, unchangedClaim, "不应写入").status, "conflict");
});

test("legacy v5 claims keep their append semantics instead of being guessed as updates", () => {
  const legacy = JSON.parse(JSON.stringify(initialPersonalCenterState)) as typeof initialPersonalCenterState;
  const legacyClaim = legacy.teams[0].observedClaims[0];
  legacyClaim.description = "平台证据显示，你持续承担相关目标与预算确认。";
  delete legacyClaim.proposal;
  const previousLocalStorage = Object.getOwnPropertyDescriptor(globalThis, "localStorage");
  Object.defineProperty(globalThis, "localStorage", {
    configurable: true,
    value: {
      getItem: (key: string) => key === "agentdoor-personal-center-v5" ? JSON.stringify(legacy) : null,
    },
  });
  try {
    const migrated = loadPersonalCenterState();
    const migratedClaim = migrated.teams[0].observedClaims.find((claim) => claim.id === legacyClaim.id);
    assert.equal(migratedClaim?.description, legacyClaim.description);
    assert.equal(migratedClaim?.proposal?.operation, "add");
  } finally {
    if (previousLocalStorage) Object.defineProperty(globalThis, "localStorage", previousLocalStorage);
    else Reflect.deleteProperty(globalThis, "localStorage");
  }
});

test("malformed and multi-line proposals cannot silently change the document", () => {
  const team = initialPersonalCenterState.teams[0];
  const addClaim = team.observedClaims.find((claim) => claim.proposal?.operation === "add");
  assert.ok(addClaim);
  const malformedClaim = { ...addClaim, proposal: undefined };
  assert.equal(applyResponsibilityProposal(team.responsibilityDocument, malformedClaim, "不应添加").status, "invalid");
  assert.equal(applyResponsibilityProposal(team.responsibilityDocument, addClaim, "第一条\n第二条").status, "invalid");
});
