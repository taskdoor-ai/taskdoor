import type { TeamAppearance } from "@/shared/model/team-appearance";
import { TeamAppearancePicker } from "@/features/members/components/TeamAppearancePicker";
import { canEditTeamInformation, canEditTeamAppearance } from "@/features/members/lib/team-membership-lifecycle";
import { TeamMemberActions, TeamOwnershipSettings } from "@/features/members/components/TeamLifecycle";
import { useI18n } from "@/shared/i18n/I18nProvider";
import { mockTeamName, mockPersonName } from "@/ai/mock/i18n/mockContent";
import { responsibilityMockText, settingsMockText } from "@/ai/mock/i18n/settingsMock";
import { useModuleCopy } from "@/shared/i18n/module-messages";
import { currentWorkspaceUserId } from "@/shared/lib/workspace-session";
import { formatLegacyDateLabel } from "@/shared/lib/date-time";
import { Copy, Mail, Pencil, RefreshCw, Search, UserPlus, X } from "lucide-react";
import { useEffect, useId, useMemo, useRef, useState } from "react";
import { getTeamInviteLink, loadPersonalCenterState, savePersonalCenterState, type PersonalCenterState, type ResponsibilityDocument, type TeamAccessRole, type TeamMembership, type TeamResponsibilityProfile } from "@/ai/mock/data/memberProfiles";
import type { Member } from "@/features/members/components/MemberSelector";
import { PersonAvatar, PersonName } from "@/shared/ui/PersonAvatar";
import { Button } from "@/shared/ui/button";
import { toast } from "@/shared/ui/toast";
import { AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle } from "@/shared/ui/alert-dialog";
import { Input, Textarea } from "@/shared/ui/input";
import { Select as TeamSelect, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/shared/ui/select";
import { TeamLogo } from "@/shared/ui/TeamLogo";
import { useMemberInvitations } from "@/features/members/components/MemberInvitations";
import { prepareResponsibilityUpdate, resolveResponsibilityUpdate, responsibilityReviewMatches, responsibilitySnapshotMatches } from "@/ai/mock/lib/responsibilityProposals";
import { resolveTeamMemberResponsibility, updateTeamMemberResponsibility } from "@/features/members/lib/team-member-responsibility";
import "@/shared/styles/personal-center.css";

type TeamContextProps = {
  activeTeamId: string;
  onActiveTeamChange: (teamId: string) => void;
  state: PersonalCenterState;
};

export function TeamInformationPanel({ activeTeamId, onActiveTeamChange, onStateChange, state }: TeamContextProps & { onStateChange: (state: PersonalCenterState) => void }) {
  const m = useModuleCopy();
  const { locale } = useI18n();
  const selectedTeam = state.teams.find((team) => team.id === activeTeamId) ?? state.teams[0];
  const [nameDraft, setNameDraft] = useState(selectedTeam.name);
  const canManage = canEditTeamInformation(selectedTeam, currentWorkspaceUserId());
  const canEditAppearance = canEditTeamAppearance(selectedTeam, currentWorkspaceUserId());

  useEffect(() => {
    setNameDraft(selectedTeam.name);
  }, [selectedTeam.id, selectedTeam.name]);

  const saveTeamInformation = () => {
    const name = nameDraft.trim();
    if (!name || !canEditTeamInformation(selectedTeam, currentWorkspaceUserId())) return;
    const next = { ...state, teams: state.teams.map((team) => team.id === selectedTeam.id ? { ...team, name } : team) };
    if (!savePersonalCenterState(next)) {
      toast.error(m('couldNotSaveTheTeamNameThe'));
      return;
    }
    onStateChange(next);
    toast.success(m('teamInformationSaved'));
  };

  const saveTeamAppearance = (appearance: TeamAppearance) => {
    if (!canEditTeamAppearance(selectedTeam, currentWorkspaceUserId())) return;
    const next = { ...state, teams: state.teams.map(team => team.id === selectedTeam.id ? { ...team, appearance } : team) };
    if (!savePersonalCenterState(next)) {
      toast.error(m('couldNotSaveTheTeamLogo'));
      return;
    }
    onStateChange(next);
  };

  return <section aria-labelledby="team-information-title" className="personal-team-panel">
    <div className="responsibility-toolbar"><div><h2 id="team-information-title">{m('general')}</h2></div></div>
    <div className="team-general-settings">
      <section aria-labelledby="team-logo-label"><h3 id="team-logo-label">{m('teamLogo')}</h3>{canEditAppearance ? <TeamAppearancePicker key={selectedTeam.id} name={selectedTeam.name} teamId={selectedTeam.id} appearance={selectedTeam.appearance} onChange={saveTeamAppearance} /> : <TeamLogo name={selectedTeam.name} size="xl" teamId={selectedTeam.id} appearance={selectedTeam.appearance} />}</section>
      {canManage ? <>
        <label className="team-name-field"><span>{m('teamName')}</span><Input aria-label={m('teamName')} onChange={event => setNameDraft(event.target.value)} value={mockTeamName(locale, selectedTeam.id, nameDraft)} /></label>
        <div className="team-general-actions"><Button disabled={!nameDraft.trim() || nameDraft.trim() === selectedTeam.name} onClick={saveTeamInformation} type="button">{m('saveTeamInformation')}</Button></div>
      </> : <section aria-labelledby="team-name-label"><h3 id="team-name-label">{m('teamName')}</h3><p className="team-name-readonly">{mockTeamName(locale, selectedTeam.id, selectedTeam.name)}</p></section>}
      <TeamOwnershipSettings />
    </div>
  </section>;
}

const accessRoleLabel: Record<TeamAccessRole, string> = { owner: "拥有者", admin: "管理员", member: "成员" };

export function TeamMembersPanel({ activeTeamId, members, onStateChange, state }: TeamContextProps & { members: Member[]; onStateChange: (state: PersonalCenterState) => void }) {
  const m = useModuleCopy();
  const { locale } = useI18n();
  const invitations = useMemberInvitations();
  const selectedTeam = state.teams.find((team) => team.id === activeTeamId) ?? state.teams[0];
  const [editingMembershipId, setEditingMembershipId] = useState<string | null>(null);
  const [memberStatus, setMemberStatus] = useState<"active" | "disabled">("active");
  const [memberQuery, setMemberQuery] = useState("");
  const searchRef = useRef<HTMLInputElement>(null);
  const statusId = useId();
  const normalizedQuery = memberQuery.trim().toLocaleLowerCase();
  const visibleRows = selectedTeam.memberships.flatMap(membership => {
    if ((membership.status === "disabled") !== (memberStatus === "disabled")) return [];
    const member = members.find(item => item.id === membership.memberId || item.email.toLocaleLowerCase() === membership.email.toLocaleLowerCase());
    const responsibility = resolveTeamMemberResponsibility(membership, member);
    const responsibilityText = m.text(membership.responsibility === undefined ? settingsMockText(locale, membership.memberId ?? "", responsibility) : responsibility);
    const name = membership.status === "active" && member ? mockPersonName(locale, member.id, member.name) : membership.name ?? membership.email;
    const matches = !normalizedQuery || [name, membership.email, responsibilityText].some(value => value.toLocaleLowerCase().includes(normalizedQuery));
    return matches ? [{ membership, member, responsibility, responsibilityText }] : [];
  });
  const [responsibilityDraft, setResponsibilityDraft] = useState("");
  const currentMembership = selectedTeam.memberships.find((membership) => membership.memberId === currentWorkspaceUserId() || membership.email === state.profile.email);
  const canManage = currentMembership?.status === "active" && ["owner", "admin"].includes(currentMembership.role);
  const inviteLink = getTeamInviteLink(selectedTeam);

  useEffect(() => {
    setEditingMembershipId(null);
    setResponsibilityDraft("");
    setMemberStatus("active");
    setMemberQuery("");
  }, [selectedTeam.id]);

  const reinviteMember = (membership: TeamMembership) => {
    if (!invitations?.canInvite || membership.role === "owner" || (membership.role === "admin" && !invitations.canInviteAdmins)) return;
    try {
      invitations.invite(membership.email, membership.role, true);
      if (membership.status === "disabled") {
        setMemberStatus("active");
        window.setTimeout(() => document.getElementById(`${statusId}-active`)?.focus({ preventScroll: true }), 0);
      }
    } catch (caught) {
      toast.error(caught instanceof Error ? caught.message : m('couldNotResendTheInvitation'));
    }
  };

  const focusResponsibilityEdit = (membershipId: string) => {
    window.setTimeout(() => (document.getElementById(`edit-member-responsibility-${membershipId}`) ?? searchRef.current)?.focus({ preventScroll: true }), 0);
  };

  const beginResponsibilityEdit = (membershipId: string, responsibility: string) => {
    if (!canManage) return;
    setEditingMembershipId(membershipId);
    setResponsibilityDraft(responsibility === "未填写责任" || responsibility === "加入后补充责任" ? "" : responsibility);
  };

  const cancelResponsibilityEdit = (membershipId: string) => {
    setEditingMembershipId(null);
    setResponsibilityDraft("");
    focusResponsibilityEdit(membershipId);
  };

  const saveMemberResponsibility = (membershipId: string) => {
    if (!canManage) return;
    const membership = selectedTeam.memberships.find((item) => item.id === membershipId);
    if (!membership || membership.status !== "active") return;
    const result = updateTeamMemberResponsibility(state, selectedTeam.id, membershipId, responsibilityDraft);
    if (result.changed && !savePersonalCenterState(result.state)) {
      toast.error(m('couldNotSaveResponsibilitiesThePreviousContent'));
      return;
    }
    if (result.changed) onStateChange(result.state);
    toast.success(result.changed ? m('responsibilitiesSaved') : m('noChangesToResponsibilities'));
    setEditingMembershipId(null);
    setResponsibilityDraft("");
    focusResponsibilityEdit(membershipId);
  };

  const commitTeam = (team: typeof selectedTeam, successMessage: string) => {
    const next = { ...state, teams: state.teams.map((item) => item.id === team.id ? team : item) };
    if (!savePersonalCenterState(next)) {
      toast.error(m('couldNotSaveMemberInformationThePrevious'));
      return false;
    }
    onStateChange(next);
    toast.success(successMessage);
    return true;
  };

  const copyInviteLink = async () => {
    try {
      await navigator.clipboard.writeText(inviteLink);
      toast.success(m('invitationLinkCopied'));
    } catch {
      toast.error(m('couldNotCopyTheLinkSelectIt'));
    }
  };

  const regenerateInviteLink = () => {
    if (!canManage) return;
    const token = `${selectedTeam.id}-${crypto.randomUUID().replaceAll("-", "").slice(0, 10)}`;
    commitTeam({ ...selectedTeam, inviteToken: token }, m('aNewInvitationLinkWasGeneratedThe'));
  };

  return <section aria-labelledby="team-members-title" className="team-members-panel">
    <div className="responsibility-toolbar"><div><h2 id="team-members-title">{m('members')}</h2></div></div>
    <section className="team-invite-link"><h3>{m('invitationLink')}</h3><div><Input aria-label={m('invitationLink')} readOnly value={inviteLink} /><Button aria-label={m('copyInvitationLink')} onClick={copyInviteLink} size="icon" type="button" variant="ghost"><Copy aria-hidden="true" /></Button></div><p>{m('multiplePeopleCanUseThisLinkYou')}<button disabled={!canManage} onClick={regenerateInviteLink} type="button"><RefreshCw aria-hidden="true" />{m('regenerateLink')}</button>.</p></section>
    <div className="team-members-summary">
      <strong>{m("members")} ({selectedTeam.memberships.length})</strong>
      <Button disabled={!invitations?.canInvite} onClick={event => invitations?.openInvite({ returnFocus: event.currentTarget })} type="button" variant="default"><UserPlus aria-hidden="true" />{m('inviteMembers')}</Button>
    </div>
    <div className="team-member-list-toolbar">
    <div aria-label={m('memberStatus')} className="team-member-status-tabs" role="tablist" onKeyDown={event => {
      if (!["ArrowLeft", "ArrowRight", "Home", "End"].includes(event.key)) return;
      event.preventDefault();
      const next = event.key === "Home" ? "active" : event.key === "End" ? "disabled" : memberStatus === "active" ? "disabled" : "active";
      setMemberStatus(next);
      document.getElementById(`${statusId}-${next}`)?.focus();
    }}>
      {(["active", "disabled"] as const).map(status => <button aria-controls={`${statusId}-panel`} aria-selected={memberStatus === status} id={`${statusId}-${status}`} key={status} onClick={() => setMemberStatus(status)} role="tab" tabIndex={memberStatus === status ? 0 : -1} type="button">{m(status === "active" ? 'activeMembers' : 'disabledMembers')}</button>)}
    </div>
    <div className="team-member-search">
      <Search aria-hidden="true" size={16} />
      <Input aria-label={m('searchTeamMembers')} autoComplete="off" name="taskdoor-team-member-search" onChange={event => setMemberQuery(event.target.value)} onKeyDown={event => { if (event.key === "Escape" && memberQuery) { event.preventDefault(); event.stopPropagation(); setMemberQuery(""); } }} placeholder={m('searchTeamMembersPlaceholder')} ref={searchRef} type="search" value={memberQuery} />
      {memberQuery && <Button aria-label={m('clearMemberSearch')} onClick={() => { setMemberQuery(""); searchRef.current?.focus(); }} size="icon-sm" type="button" variant="ghost"><X aria-hidden="true" size={16} /></Button>}
    </div>
    </div>
    <p className="sr-only" role="status">{normalizedQuery ? m('memberSearchResultCount', { count: visibleRows.length }) : ""}</p>
    <div aria-labelledby={`${statusId}-${memberStatus}`} id={`${statusId}-panel`} role="tabpanel" tabIndex={0}>
    <div className="team-member-table"><div aria-hidden="true" className="team-member-list-head"><span>{m('user')}</span><span>{m('responsibility')}</span><span>{m('role')}</span></div><ul aria-label={m('teamMembers')} className="team-member-list">{visibleRows.map(({ membership, member, responsibility, responsibilityText }) => {
      const isCurrentUser = membership.memberId === currentWorkspaceUserId() || membership.email === state.profile.email;
      const memberLabel = member?.name ?? membership.email;
      const isEditingResponsibility = editingMembershipId === membership.id;
      const pendingEmailOnly = membership.status === "invited" && !membership.name;
      return <li key={membership.id}><div>{membership.status === "active" ? <PersonAvatar name={member?.name ?? membership.email} personId={member?.id ?? membership.memberId} profile={member} size="md" /> : <span className="team-invited-avatar"><Mail aria-hidden="true" /></span>}<span><strong>{membership.status === "active" && member ? <PersonName name={member.name} profile={member} /> : pendingEmailOnly ? membership.email : membership.name || m('noNameSet')}{isCurrentUser && <em>{m('you')}</em>}{membership.status === "invited" && <em className="invited">{m('invited')}</em>}</strong>{!pendingEmailOnly && <small>{membership.email}</small>}</span></div><div className="team-member-responsibility">{isEditingResponsibility ? <div className="team-member-responsibility-editor"><Input aria-label={m("memberResponsibility", { name: memberLabel })} autoFocus onChange={(event) => setResponsibilityDraft(event.target.value)} onKeyDown={(event) => { if (event.key === "Enter") saveMemberResponsibility(membership.id); if (event.key === "Escape") cancelResponsibilityEdit(membership.id); }} value={responsibilityDraft} /><div><Button onClick={() => cancelResponsibilityEdit(membership.id)} size="sm" type="button" variant="ghost">{m('cancel')}</Button><Button onClick={() => saveMemberResponsibility(membership.id)} size="sm" type="button">{m('save')}</Button></div></div> : <><p className="team-member-responsibility-text" title={responsibilityText}>{responsibilityText}</p>{membership.status !== "active" && invitations?.canInvite && (membership.role === "member" || (membership.role === "admin" && invitations.canInviteAdmins)) && <div className="member-invited-actions"><Button size="sm" type="button" variant="ghost" onClick={() => reinviteMember(membership)}>{m('resendInvitation')}</Button></div>}{canManage && membership.status === "active" ? <Button aria-label={m("editMemberResponsibility", { name: member?.name ?? membership.email })} className="team-member-responsibility-edit" id={`edit-member-responsibility-${membership.id}`} onClick={() => beginResponsibilityEdit(membership.id, responsibility)} size="icon-sm" title={m('editResponsibilities')} type="button" variant="ghost"><Pencil aria-hidden="true" /></Button> : null}</>}</div><div className="team-member-role-actions"><span className={`team-member-role-badge ${membership.role}`}>{locale === "en" ? ({ owner: "Owner", admin: "Administrator", member: "Member" })[membership.role] : accessRoleLabel[membership.role]}</span><TeamMemberActions membership={membership} /></div></li>;
    })}</ul>{!visibleRows.length && <p className="team-member-empty" role="status">{m(normalizedQuery ? 'noMatchingTeamMembers' : memberStatus === "disabled" ? 'noDisabledMembers' : 'noActiveMembers')}</p>}</div>
    </div>
  </section>;
}

export function PersonalResponsibilityPanel({ activeTeamId, onActiveTeamChange, onDirtyChange, onRequestContextChange, onStateChange, state }: { activeTeamId: string; onActiveTeamChange: (teamId: string) => void; onDirtyChange: (dirty: boolean) => void; onRequestContextChange: (action: () => void) => void; onStateChange: (state: PersonalCenterState) => void; state: PersonalCenterState }) {
  const m = useModuleCopy();
  const { locale } = useI18n();
  const selectedTeam = useMemo(() => state.teams.find((team) => team.id === activeTeamId) ?? state.teams[0], [activeTeamId, state.teams]);
  const [responsibilityDraft, setResponsibilityDraft] = useState(selectedTeam.responsibilityDocument.content);
  const [draftSnapshot, setDraftSnapshot] = useState({ content: selectedTeam.responsibilityDocument.content, revisionId: selectedTeam.responsibilityDocument.revisionId });
  const responsibilityDirty = responsibilityDraft !== draftSnapshot.content;

  const draftTeam = useRef(selectedTeam.id);
  useEffect(() => {
    if (draftTeam.current === selectedTeam.id && responsibilityDirty) return;
    draftTeam.current = selectedTeam.id;
    setResponsibilityDraft(selectedTeam.responsibilityDocument.content);
    setDraftSnapshot({ content: selectedTeam.responsibilityDocument.content, revisionId: selectedTeam.responsibilityDocument.revisionId });
    onDirtyChange(false);
  }, [onDirtyChange, responsibilityDirty, selectedTeam.id, selectedTeam.responsibilityDocument.content, selectedTeam.responsibilityDocument.revisionId]);

  const commit = (next: PersonalCenterState, message: string) => {
    if (!savePersonalCenterState(next)) {
      toast.error(m('couldNotSaveYourCurrentContentIs'));
      return false;
    }
    onStateChange(next);
    toast.success(message);
    return true;
  };

  const resetResponsibilityDraft = () => {
    setResponsibilityDraft(selectedTeam.responsibilityDocument.content);
    setDraftSnapshot({ content: selectedTeam.responsibilityDocument.content, revisionId: selectedTeam.responsibilityDocument.revisionId });
    onDirtyChange(false);
  };

  const readCurrentState = (snapshot: Pick<ResponsibilityDocument, "content" | "revisionId">) => {
    const latest = loadPersonalCenterState();
    const current = latest.teams.find(team => team.id === selectedTeam.id);
    if (latest.profile.email !== state.profile.email || !current) {
      toast.error(m("couldNotSaveYourCurrentContentIs"));
      return;
    }
    if (!responsibilitySnapshotMatches(current, snapshot)) {
      onStateChange(latest);
      toast.error(m(!responsibilityDirty ? "responsibilityReviewChanged" : "responsibilitiesHaveChangedCancelYourChangesAnd"));
      return;
    }
    return latest;
  };

  const changeAutoUpdate = (enabled: boolean) => {
    const latest = readCurrentState(selectedTeam.responsibilityDocument);
    if (!latest) return;
    const next = { ...latest, teams: latest.teams.map((team) => team.id === selectedTeam.id ? { ...team, responsibilityAutoUpdate: enabled } : team) };
    commit(next, enabled ? m('automaticUpdatesEnabled') : m('automaticUpdatesDisabled'));
  };

  const changeResponsibilityDraft = (value: string) => {
    setResponsibilityDraft(value);
    onDirtyChange(value !== draftSnapshot.content);
  };

  const saveResponsibilityDocument = () => {
    if (!responsibilityDirty) return;
    const latest = readCurrentState(draftSnapshot);
    if (!latest) return;
    const content = responsibilityDraft.trim();
    const revisionId = `RESP-${selectedTeam.id.toUpperCase()}-${Date.now()}`;
    const next = {
      ...latest,
      teams: latest.teams.map((team) => team.id !== selectedTeam.id ? team : {
        ...team,
        responsibilityDocument: {
          content,
          updatedAt: "刚刚",
          updatedBy: latest.profile.name,
          revisionId,
        },
      }),
    };
    if (commit(next, m('responsibilitiesSaved'))) {
      setResponsibilityDraft(content);
      setDraftSnapshot({ content, revisionId });
      onDirtyChange(false);
      window.setTimeout(() => document.getElementById("responsibility-document-editor")?.focus({ preventScroll: true }), 80);
    }
  };

  const cancelResponsibilityEdit = () => {
    resetResponsibilityDraft();
    window.setTimeout(() => document.getElementById("responsibility-document-editor")?.focus({ preventScroll: true }), 80);
  };

  const changeTeam = (teamId: string) => {
    if (teamId === selectedTeam.id) return;
    onRequestContextChange(() => {
      resetResponsibilityDraft();
      onActiveTeamChange(teamId);
    });
  };

  const resolveSuggestion = (decision: "accepted" | "hidden") => {
    if (decision === "accepted" && responsibilityDirty) {
      toast.info(m("saveOrCancelYourResponsibilityChangesFirst"));
      return;
    }
    const latest = readCurrentState(selectedTeam.responsibilityDocument);
    if (!latest) return;
    const current = latest.teams.find(team => team.id === selectedTeam.id);
    if (!current) return;
    const updated = resolveResponsibilityUpdate(current, selectedTeam, decision, latest.profile.name, new Date().toISOString());
    if (!updated) {
      onStateChange(latest);
      toast.info(m("responsibilityReviewChanged"));
      return;
    }
    const next = { ...latest, teams: latest.teams.map(team => team.id === current.id ? updated : team) };
    const message = decision === "hidden" ? m("responsibilitySuggestionIgnored")
      : updated.responsibilityDocument === current.responsibilityDocument ? m("noContentChangesThePendingSuggestionHas")
      : m("responsibilitiesUpdated");
    if (commit(next, message)) {
      window.requestAnimationFrame(() => document.getElementById("responsibility-document-editor")?.focus({ preventScroll: true }));
    }
  };

  return <div className="personal-responsibility-panel">
    <section aria-labelledby="personal-responsibility-title">
      <div className="responsibility-toolbar">
        <div><h2 id="personal-responsibility-title">{m('myResponsibilities')}</h2><p>{m('viewAndMaintainYourResponsibilitiesInThe')}</p></div>
        <div className="responsibility-toolbar-actions">
          <div className="responsibility-team-control">
            <span>{m('currentTeam')}</span>
            <TeamSelect onValueChange={(value) => changeTeam(String(value))} value={selectedTeam.id}>
              <SelectTrigger aria-label={m("switchResponsibilityTeam", { team: mockTeamName(locale, selectedTeam.id, selectedTeam.name) })} className="responsibility-team-select" size="sm">
                <SelectValue>{mockTeamName(locale, selectedTeam.id, selectedTeam.name)}</SelectValue>
              </SelectTrigger>
              <SelectContent align="end">{state.teams.map((team) => <SelectItem className="responsibility-team-option" key={team.id} value={team.id}>{mockTeamName(locale, team.id, team.name)}</SelectItem>)}</SelectContent>
            </TeamSelect>
          </div>
        </div>
      </div>

      <div className="personal-responsibility-workspace">
        <article aria-label={m('responsibilityDescription')} className="responsibility-document">
          <ResponsibilityStatementList key={selectedTeam.id} team={selectedTeam} draft={responsibilityDraft} dirty={responsibilityDirty}
            onAutoUpdateChange={changeAutoUpdate} onCancel={cancelResponsibilityEdit} onChangeDraft={changeResponsibilityDraft}
            onResolve={resolveSuggestion} onSave={saveResponsibilityDocument} />
        </article>
      </div>
    </section>

  </div>;
}

type ResponsibilityEditorProps = {
  team: TeamResponsibilityProfile;
  draft: string;
  dirty: boolean;
  onAutoUpdateChange: (enabled: boolean) => void;
  onCancel: () => void;
  onChangeDraft: (value: string) => void;
  onResolve: (decision: "accepted" | "hidden") => void;
  onSave: () => void;
};

function ResponsibilityStatementList({ team, dirty, draft, onAutoUpdateChange, onCancel, onChangeDraft, onResolve, onSave }: ResponsibilityEditorProps) {
  const { responsibilityDocument: document, responsibilityAutoUpdate: autoUpdate = false } = team;
  const review = useMemo(() => prepareResponsibilityUpdate(team), [team]);
  const hasSuggestions = team.observedClaims.some(item => !item.reviewState || item.reviewState === "active");
  const hasActionableReview = hasSuggestions && (review.status !== "pending" || review.changed);
  const panel = useRef<HTMLDivElement>(null);
  const m = useModuleCopy();
  const { locale } = useI18n();
  const [suggestionsOpen, setSuggestionsOpen] = useState(false);
  const expanded = suggestionsOpen && hasActionableReview;
  useEffect(() => {
    if (expanded) panel.current?.scrollIntoView({ block: "nearest" });
    if (!hasActionableReview) setSuggestionsOpen(false);
  }, [expanded, hasActionableReview]);
  const [analyzing, setAnalyzing] = useState(false);
  const reviewFrame = useRef<number | null>(null);
  // The editor is keyed by team. A result must not follow the user to another team or panel.
  useEffect(() => () => {
    if (reviewFrame.current !== null) window.cancelAnimationFrame(reviewFrame.current);
  }, []);

  const analyzeResponsibilities = () => {
    if (reviewFrame.current !== null) return;
    if (dirty) {
      toast.info(m("saveOrCancelYourResponsibilityChangesFirst"));
      return;
    }
    setAnalyzing(true);
    reviewFrame.current = window.requestAnimationFrame(() => {
      try {
        const current = loadPersonalCenterState().teams.find(item => item.id === team.id);
        if (!current || !responsibilityReviewMatches(current, team)) {
          toast.info(m("responsibilityAnalysisChanged"));
          return;
        }
        if (hasActionableReview) {
          setSuggestionsOpen(true);
          if (expanded) panel.current?.scrollIntoView({ block: "nearest" });
        }
        if (review.status === "pending" && review.changed) {
          toast.success(m("responsibilityAnalysisPending"));
        } else if (review.status === "clear" || (review.status === "pending" && !review.changed)) {
          toast.success(m("responsibilityAnalysisClear"));
        } else {
          toast.info(m(review.status === "stale" ? "responsibilityAnalysisStale" : "responsibilityAnalysisInsufficient"));
        }
      } catch {
        toast.error(m("responsibilityAnalysisFailed"));
      } finally {
        reviewFrame.current = null;
        setAnalyzing(false);
      }
    });
  };

  return <div className="responsibility-document-copy" data-review-open={expanded}>
    <div className="responsibility-document-editor">
      <div className="responsibility-document-editor-head">
        <label htmlFor="responsibility-document-editor">{m('responsibilityDescription')}</label>
        <label className="responsibility-auto-update" htmlFor="responsibility-auto-update" title={m('whenEnabledAiResponsibilitySuggestionsForThe')}>
          <span>{m('automaticUpdates')}</span>
          <input aria-describedby="responsibility-auto-update-description" checked={autoUpdate} className="sr-only" id="responsibility-auto-update" onChange={(event) => onAutoUpdateChange(event.target.checked)} role="switch" type="checkbox" />
          <span aria-hidden="true" data-slot="switch-track" />
        </label>
      </div>
      <p className="sr-only" id="responsibility-auto-update-description">{m('whenEnabledAiResponsibilitySuggestionsForThe')}</p>
      <Textarea aria-label={m('responsibilityDescription')} id="responsibility-document-editor" onChange={(event) => onChangeDraft(event.target.value)} placeholder={m('describeYourResponsibilitiesInTheCurrentTeam')} rows={expanded ? 4 : 8} value={dirty ? draft : responsibilityMockText(locale, team)} variant="responsibility" />
      <div className="responsibility-document-editor-footer">
        <span title={formatLegacyDateLabel(document.updatedAt, locale, { year: "always" })}>{m("lastUpdated", { name: mockPersonName(locale, document.updatedBy, document.updatedBy), time: formatLegacyDateLabel(document.updatedAt, locale) })}</span>
        <div className="responsibility-document-editor-actions">
          <Button disabled={!dirty} onClick={onCancel} size="sm" type="button" variant="ghost">{m('cancel')}</Button>
          <Button disabled={!dirty} onClick={onSave} size="sm" type="button">{m('save')}</Button>
        </div>
      </div>
      <Button aria-busy={analyzing} className="justify-self-start" disabled={analyzing || dirty} onClick={analyzeResponsibilities} title={dirty ? m("saveOrCancelYourResponsibilityChangesFirst") : undefined} size="sm" type="button" variant="inference">
        <RefreshCw aria-hidden="true" className={analyzing ? "animate-spin motion-reduce:animate-none" : undefined} data-icon="inline-start" />
        {analyzing ? m("responsibilityAnalyzing") : m("analyzeResponsibilities")}
      </Button>
      {autoUpdate && (dirty || (hasActionableReview && !expanded)) ? <p className="responsibility-auto-update-status" role="status">{dirty ? m('editingInProgressAutomaticUpdatesResumeAfter') : m('suggestionsThatCouldNotBeAppliedAutomatically')}</p> : null}
    </div>
    {expanded && <div ref={panel} aria-label={m("responsibilityReview")} role="region" className="responsibility-update-panel">
      {review.status === "pending" && review.changed && <div className="responsibility-suggestion-heading">{m("suggestedUpdate")}</div>}
      {review.status === "pending" && review.changed
        ? <div className="responsibility-update-copy">
            {responsibilityMockText(locale, team, review.content).split(/\n\s*\n/).map((paragraph, index) => <p key={index}>{paragraph}</p>)}
          </div>
        : <p className="responsibility-proposal-message" role="status">{m(review.status === "stale" ? "responsibilityAnalysisStale" : "responsibilityAnalysisInsufficient")}</p>}
      <div className="responsibility-proposal-actions">
        <Button onClick={() => onResolve("hidden")} size="sm" type="button" variant="ghost">{m("ignore")}</Button>
        {review.status === "pending" && review.changed && <Button disabled={dirty} onClick={() => onResolve("accepted")} size="sm" type="button"
          title={dirty ? m("saveOrCancelYourResponsibilityChangesFirst") : undefined}>{m("confirmResponsibilityUpdate")}</Button>}
      </div>
    </div>}
  </div>;
}
