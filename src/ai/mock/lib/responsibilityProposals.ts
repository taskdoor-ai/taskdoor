import type { PersonalCenterState, ResponsibilityClaim, ResponsibilityDocument, TeamResponsibilityProfile } from "@/ai/mock/data/memberProfiles";

export const splitResponsibilityContent = (value: string) => value
  .split(/\n\s*\n/)
  .map((paragraph) => paragraph.trim())
  .filter(Boolean);

export type ResponsibilityProposalResult =
  | { status: "applied"; content: string; resultIndex: number; previousText?: string }
  | { status: "duplicate"; content: string; resultIndex: number; previousText?: string }
  | { status: "conflict" | "invalid"; content: string; message: string };

export function rebaseResponsibilityUpdateProposal(document: ResponsibilityDocument, claim: ResponsibilityClaim): ResponsibilityClaim {
  const proposal = claim.proposal;
  if (proposal?.operation !== "update" || proposal.baseRevisionId === document.revisionId) return claim;
  const paragraphs = splitResponsibilityContent(document.content);
  if (paragraphs[proposal.target.paragraphIndex] !== proposal.target.expectedText) return claim;
  return { ...claim, proposal: { ...proposal, baseRevisionId: document.revisionId } };
}

/** Local equivalent of the profile version check on a save or suggestion decision. */
export function responsibilitySnapshotMatches(
  team: ReviewSource | undefined,
  snapshot: Pick<ResponsibilityDocument, "content" | "revisionId">,
  suggestion?: ResponsibilityClaim,
): boolean {
  if (!team || team.responsibilityDocument.revisionId !== snapshot.revisionId
    || team.responsibilityDocument.content !== snapshot.content) return false;
  if (!suggestion) return true;
  const current = team.observedClaims.find(item => item.id === suggestion.id);
  if (!current || (current.reviewState && current.reviewState !== "active")) return false;
  // The editor can rebase a proposal when its target paragraph is still unchanged.
  const proposal = rebaseResponsibilityUpdateProposal(team.responsibilityDocument, current).proposal;
  return current.updatedAt === suggestion.updatedAt && current.description === suggestion.description
    && current.changeSetId === suggestion.changeSetId
    && proposal?.operation === suggestion.proposal?.operation
    && proposal?.baseRevisionId === suggestion.proposal?.baseRevisionId
    && (proposal?.operation !== "update" || (suggestion.proposal?.operation === "update"
      && proposal.target.paragraphIndex === suggestion.proposal.target.paragraphIndex
      && proposal.target.expectedText === suggestion.proposal.target.expectedText));
}

export function applyResponsibilityProposal(document: ResponsibilityDocument, claim: ResponsibilityClaim, draftValue: string): ResponsibilityProposalResult {
  const appliedText = draftValue.trim();
  if (!appliedText) return { status: "invalid", content: document.content, message: "责任内容不能为空" };
  if (/[\r\n]/.test(appliedText)) return { status: "invalid", content: document.content, message: "一条责任不能包含换行，请整理成一条后再提交" };

  const paragraphs = splitResponsibilityContent(document.content);
  const proposal = claim.proposal;
  if (!proposal) return { status: "invalid", content: document.content, message: "待确认责任缺少操作类型，请忽略并等待重新生成" };
  if (proposal.operation === "add") {
    const existingIndex = paragraphs.indexOf(appliedText);
    if (existingIndex >= 0) return { status: "duplicate", content: document.content, resultIndex: existingIndex };
    return {
      status: "applied",
      content: paragraphs.length ? document.content + "\n\n" + appliedText : appliedText,
      resultIndex: paragraphs.length,
    };
  }

  if (document.revisionId !== proposal.baseRevisionId) {
    return { status: "conflict", content: document.content, message: "责任内容已变化，请重新核对后再更新" };
  }
  const { expectedText, paragraphIndex } = proposal.target;
  if (paragraphs[paragraphIndex] !== expectedText) {
    return { status: "conflict", content: document.content, message: "原责任已变化，无法安全更新" };
  }
  if (appliedText === expectedText) {
    return { status: "duplicate", content: document.content, previousText: expectedText, resultIndex: paragraphIndex };
  }
  // Keep the user's other paragraphs and whitespace exactly as entered.
  const parts = document.content.split(/(\n\s*\n)/);
  let index = 0;
  const target = parts.findIndex(part => part.trim() !== "" && index++ === paragraphIndex);
  parts[target] = parts[target].replace(expectedText, () => appliedText);
  return {
    status: "applied",
    content: parts.join(""),
    previousText: expectedText,
    resultIndex: paragraphIndex,
  };
}

type ReviewSource = Pick<TeamResponsibilityProfile, "responsibilityDocument" | "observedClaims">;
const pending = (claim: ResponsibilityClaim) => !claim.reviewState || claim.reviewState === "active";

export function responsibilityReviewMatches(current: ReviewSource, preview: ReviewSource) {
  if (!responsibilitySnapshotMatches(current, preview.responsibilityDocument)) return false;
  if (current === preview) return true;
  const actual = current.observedClaims.filter(pending);
  const expected = preview.observedClaims.filter(pending);
  return actual.length === expected.length && expected.every((claim, index) =>
    actual[index].id === claim.id
    && responsibilitySnapshotMatches(current, preview.responsibilityDocument, rebaseResponsibilityUpdateProposal(preview.responsibilityDocument, claim))
    && JSON.stringify(actual[index].evidence) === JSON.stringify(claim.evidence));
}

type ResponsibilityUpdate =
  | { status: "pending"; content: string; changed: boolean }
  | { status: "clear" | "stale" | "insufficient" };

/** Build a single document from the saved text. A conflict must not expose a partial draft. */
export function prepareResponsibilityUpdate({ observedClaims, responsibilityDocument }: ReviewSource): ResponsibilityUpdate {
  const claims = observedClaims.filter(pending);
  if (!claims.length) return { status: observedClaims.some(item => item.evidence?.length) ? "clear" : "insufficient" };
  const targets = new Set<number>();
  let content = responsibilityDocument.content;
  // Replace original paragraphs first, then append additions, deduplicating against the result.
  const replacements = claims.filter(claim => claim.proposal?.operation !== "add");
  const additions = claims.filter(claim => claim.proposal?.operation === "add");
  for (const claim of [...replacements, ...additions]) {
    if (!claim.evidence?.length) return { status: "insufficient" };
    const suggestion = rebaseResponsibilityUpdateProposal(responsibilityDocument, claim);
    if (suggestion.proposal?.operation === "update") {
      const { paragraphIndex } = suggestion.proposal.target;
      if (targets.has(paragraphIndex)) return { status: "stale" };
      targets.add(paragraphIndex);
    }
    const result = applyResponsibilityProposal({ ...responsibilityDocument, content }, suggestion, suggestion.description);
    if (result.status === "conflict") return { status: "stale" };
    if (result.status === "invalid") return { status: "insufficient" };
    content = result.content;
  }
  return { status: "pending", content, changed: content !== responsibilityDocument.content };
}

export function resolveResponsibilityUpdate(
  current: TeamResponsibilityProfile, preview: TeamResponsibilityProfile,
  decision: "accepted" | "hidden", actor: string, now: string,
): TeamResponsibilityProfile | null {
  if (current.id !== preview.id || !current.observedClaims.some(pending) || !responsibilityReviewMatches(current, preview)) return null;
  const original = current.responsibilityDocument;
  let document = original;
  if (decision === "accepted") {
    const update = prepareResponsibilityUpdate(current);
    if (update.status !== "pending") return null;
    if (update.content !== original.content) {
      document = { content: update.content, updatedAt: now, updatedBy: actor, revisionId: `RESP-${current.id}-${now}` };
    }
  }
  const observedClaims = current.observedClaims.map((claim): ResponsibilityClaim => {
    if (!pending(claim)) return claim;
    const previousText = claim.proposal?.operation === "update" ? claim.proposal.target.expectedText : undefined;
    return {
      ...claim, reviewState: decision, updatedAt: now,
      changeHistory: [...(claim.changeHistory ?? []), {
        id: `CS-${current.id}-${now}-${claim.id}`, actor, action: decision, at: now,
        ...(decision === "accepted" ? {
          appliedText: claim.description.trim(), resultRevisionId: document.revisionId,
          ...(previousText ? { previousText } : {}),
        } : {}),
      }],
    };
  });
  return { ...current, responsibilityDocument: document, observedClaims };
}

export function applyAutomaticResponsibilityUpdates(
  state: PersonalCenterState,
  { pausedTeamId, now = new Date().toISOString() }: { pausedTeamId?: string; now?: string } = {},
): PersonalCenterState {
  let changed = false;
  const teams = state.teams.map((team) => {
    if (team.responsibilityAutoUpdate !== true || team.id === pausedTeamId) return team;
    const first = team.observedClaims.find(pending);
    if (!first) return team;
    const actor = `${first.aiActor ?? "TaskDoor"}（自动更新）`;
    const next = resolveResponsibilityUpdate(team, team, "accepted", actor, now);
    if (!next) return team;
    changed = true;
    return next;
  });
  return changed ? { ...state, teams } : state;
}
