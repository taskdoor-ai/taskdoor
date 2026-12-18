import catalog from '@/ai/mock/i18n/mock/settings.json';
import type { TeamResponsibilityProfile } from '@/ai/mock/data/memberProfiles';
import type { Locale } from '@/shared/i18n/core';

/** Translate only recognized fixture values; edited descriptions remain verbatim. */
export function settingsMockText(locale: Locale, id: string, value: string): string {
  const copies = (catalog as Record<string, { zh: string; en: string }[]>)[id];
  return locale === 'en' ? copies?.find(copy => copy.zh === value)?.en ?? value : value;
}

/** The same fixture paragraphs should read identically before and after confirmation. */
export function responsibilityMockText(locale: Locale, team: TeamResponsibilityProfile, preview?: string) {
  const { content, revisionId } = team.responsibilityDocument;
  const value = preview ?? content;
  if (locale !== 'en') return value;
  const translations = new Map<string, string>();
  translations.set(content, settingsMockText(locale, revisionId, content));
  for (const claim of team.observedClaims) {
    const proposed = preview !== undefined && (!claim.reviewState || claim.reviewState === 'active');
    const applied = claim.changeHistory?.some(change => change.resultRevisionId === revisionId && change.appliedText === claim.description);
    if (proposed || applied) translations.set(claim.description, settingsMockText(locale, claim.id, claim.description));
  }
  return value.split('\n').map(line => translations.get(line) ?? line).join('\n');
}
