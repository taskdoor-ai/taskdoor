import assert from "node:assert/strict";
import test from "node:test";
import { initialPersonalCenterState } from "../src/ai/mock/data/memberProfiles";
import { responsibilityMockText } from "../src/ai/mock/i18n/settingsMock";
import * as proposals from "../src/ai/mock/lib/responsibilityProposals";

const team = () => structuredClone(initialPersonalCenterState.teams[0]);
test("手动核对显示当前待办，不自动采纳或改写正文和保存时间", () => {
  const current = team();
  const before = structuredClone(current);
  assert.equal(proposals.prepareResponsibilityUpdate(current).status, "pending");
  assert.deepEqual(current, before);
});
test("已处理过的建议不重复出现，缺少可核对资料不冒充分析完成", () => {
  const current = team();
  current.observedClaims[0].reviewState = "accepted";
  current.observedClaims[1].reviewState = "hidden";
  assert.deepEqual(proposals.prepareResponsibilityUpdate(current), { status: "clear" });
  current.observedClaims = [];
  assert.deepEqual(proposals.prepareResponsibilityUpdate(current), { status: "insufficient" });
  const missing = team();
  missing.observedClaims[0].evidence = [];
  assert.deepEqual(proposals.prepareResponsibilityUpdate(missing), { status: "insufficient" });
});
test("目标段落已改提示过期，未改段落能安全匹配新修订", () => {
  const current = team();
  current.responsibilityDocument.revisionId = "changed";
  assert.equal(proposals.prepareResponsibilityUpdate(current).status, "pending");
  current.responsibilityDocument.content = "新的职责";
  assert.equal(proposals.prepareResponsibilityUpdate(current).status, "stale");
});

test("保存职责时拦截团队不存在、版本变更及同版本正文变更", () => {
  const current = team();
  const original = structuredClone(current.responsibilityDocument);
  assert.equal(proposals.responsibilitySnapshotMatches(current, original), true);
  assert.equal(proposals.responsibilitySnapshotMatches(undefined, original), false);
  current.responsibilityDocument.revisionId += "-new";
  assert.equal(proposals.responsibilitySnapshotMatches(current, original), false);
  current.responsibilityDocument = { ...original, content: "其他页面的改动" };
  assert.equal(proposals.responsibilitySnapshotMatches(current, original), false);
});

test("职责建议只接受当前待处理的原建议，拒绝重复处理及同编号已改写的建议", () => {
  const current = team();
  const { responsibilityDocument: document, observedClaims: [claim] } = current;
  const original = structuredClone(claim);
  const matches = () => proposals.responsibilitySnapshotMatches(current, document, original);
  assert.equal(matches(), true);
  claim.description += "（已修改）";
  assert.equal(matches(), false);
  claim.description = original.description;
  claim.reviewState = "hidden";
  assert.equal(matches(), false);
  current.observedClaims = [];
  assert.equal(matches(), false);
});

test("段落未改变时可处理已对齐新版正文的建议，目标改变后拒绝旧操作", () => {
  const current = team();
  const claim = current.observedClaims.find(item => item.proposal?.operation === "update");
  assert.ok(claim?.proposal?.operation === "update");
  current.responsibilityDocument.revisionId += "-new";
  const rebased = structuredClone(proposals.rebaseResponsibilityUpdateProposal(current.responsibilityDocument, claim));
  assert.equal(proposals.responsibilitySnapshotMatches(current, current.responsibilityDocument, rebased), true);
  claim.proposal.target.paragraphIndex += 1;
  assert.equal(proposals.responsibilitySnapshotMatches(current, current.responsibilityDocument, rebased), false);
});

const decide = (current: ReturnType<typeof team>, preview = current, action: "accepted" | "hidden" = "accepted") =>
  proposals.resolveResponsibilityUpdate(current, preview, action, "周岚", "2026-12-17T12:00:00Z");

test("更新和新增合为一份预览，保留原文中未改的段落，整份确认只写一个版本", () => {
  const current = team();
  current.responsibilityDocument.content += "\n\n保留原有分工。";
  const before = structuredClone(current);
  const [update, add] = current.observedClaims;
  const content = [update.description, "保留原有分工。", add.description].join("\n\n");
  const preview = proposals.prepareResponsibilityUpdate(current);
  assert.ok(preview.status === "pending");
  assert.equal(preview.content, content);
  const next = decide(current, before);
  assert.ok(next);
  assert.deepEqual(current, before);
  assert.equal(next.responsibilityDocument.content, preview.content);
  assert.notEqual(next.responsibilityDocument.revisionId, before.responsibilityDocument.revisionId);
  for (const claim of next.observedClaims) {
    assert.equal(claim.reviewState, "accepted");
    assert.equal(claim.changeHistory?.at(-1)?.resultRevisionId, next.responsibilityDocument.revisionId);
  }
  assert.equal(decide(next, before), null);
  assert.equal(decide(next), null);
});

test("忽略整份建议不改正文、版本和保存时间", () => {
  const current = team();
  const next = decide(current, structuredClone(current), "hidden");
  assert.ok(next);
  assert.deepEqual(next.responsibilityDocument, team().responsibilityDocument);
  assert.deepEqual(next.observedClaims.map(item => item.reviewState), ["hidden", "hidden"]);
  assert.equal(proposals.prepareResponsibilityUpdate(next).status, "clear");
});

test("缺少依据或同一段收到两种修改时，不可部分采纳", () => {
  const missing = team(), conflict = team();
  missing.observedClaims[1].evidence = [];
  conflict.observedClaims.push({ ...conflict.observedClaims[0], id: "other", description: "另一种分工。" });
  assert.equal(proposals.prepareResponsibilityUpdate(missing).status, "insufficient");
  assert.equal(proposals.prepareResponsibilityUpdate(conflict).status, "stale");
  for (const current of [missing, conflict]) assert.equal(decide(current), null);
});

test("预览后正文或建议集合变化，不采纳也不忽略旧快照", () => {
  const changed = team(), rewritten = team(), removed = team(), added = team();
  changed.responsibilityDocument.content += "\n\n其他页面补充。";
  rewritten.observedClaims[1].description += "新要求。";
  removed.observedClaims.pop();
  added.observedClaims.push({ ...added.observedClaims[1], id: "later", description: "新职责。" });
  for (const current of [changed, rewritten, removed, added]) {
    assert.equal(decide(current, team()), null);
    assert.equal(decide(current, team(), "hidden"), null);
  }
});

test("保留原文的缩进、空行及未改段落，去重追加内容", () => {
  const current = team();
  const [update, add] = current.observedClaims;
  current.responsibilityDocument.content += "\n\n\n  原有段落\n  第二行";
  current.observedClaims.push({ ...add, id: "copy" });
  assert.equal(decide(current)?.responsibilityDocument.content, update.description + "\n\n\n  原有段落\n  第二行\n\n" + add.description);
});

test("中英文预览与整份保存后一致，手写内容按原文展示", () => {
  const current = team();
  current.responsibilityDocument.content += "\n\n自定义段落。";
  const preview = proposals.prepareResponsibilityUpdate(current);
  const next = decide(current);
  assert.ok(preview.status === "pending" && next);
  for (const locale of ["zh-CN", "en"] as const) {
    const expected = responsibilityMockText(locale, current, preview.content);
    assert.equal(responsibilityMockText(locale, next), expected);
    assert.ok(expected.includes("自定义段落。"));
    assert.match(expected, locale === "en" ? /^Own creator commerce/ : /^负责达人带货/);
  }
  next.responsibilityDocument.revisionId = "manual";
  assert.equal(responsibilityMockText("en", next), next.responsibilityDocument.content);
});
