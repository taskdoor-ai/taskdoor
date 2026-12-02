export function orderDiscussionMentionPeople({
  memberIds,
  ownerId,
  participantIds,
}: {
  memberIds: readonly string[];
  ownerId?: string | null;
  participantIds?: readonly string[];
}): string[] {
  const validMembers = Array.from(new Set(memberIds.filter(Boolean)));
  const validSet = new Set(validMembers);
  const prioritized: string[] = [];
  const seen = new Set<string>();

  const pushIfValid = (id?: string | null) => {
    if (!id || !validSet.has(id) || seen.has(id)) return;
    seen.add(id);
    prioritized.push(id);
  };

  pushIfValid(ownerId);
  for (const id of participantIds ?? []) pushIfValid(id);
  for (const id of validMembers) pushIfValid(id);

  return prioritized;
}
