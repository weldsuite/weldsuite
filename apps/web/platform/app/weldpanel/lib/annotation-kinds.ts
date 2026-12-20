/**
 * What kind of milestone an annotation is (a release, a campaign, a pricing
 * change, a fix, an incident, or just a note), read from the words of its
 * label, so a chart can draw its marker with the kind's icon and colour.
 *
 * Annotations store no kind: this is a guess, made the same for old and new
 * notes. The words come from the hand-kept languages (English, Dutch, Spanish
 * and French) whatever the member's language, since a note is written once and
 * read by everyone. A label that matches nothing is a note.
 */

import type { PanelAnnotationDto } from '@weldsuite/app-api-client/schemas/weldpanel-collab';

export const ANNOTATION_KINDS = ['release', 'campaign', 'pricing', 'fix', 'incident', 'note'] as const;
export type AnnotationKind = (typeof ANNOTATION_KINDS)[number];

/**
 * Words for each kind, as regular-expression fragments: one ending in `*`
 * matches the start of a word (`launch*`: launch, launched, launches), the
 * others the whole word (`new`, not `newsletter`).
 */
const WORDS: readonly (readonly [AnnotationKind, readonly string[]])[] = [
  // In this order: the first kind whose words appear wins ("Fixed the outage" is an incident).
  ['incident', ['outage*', 'downtime', 'incident*', 'broken', 'paused', 'crash*', 'storing*', 'uitval', 'kapot', 'gepauzeerd', 'caída*', 'interrupci*', 'panne*', 'interruption*']],
  ['fix', ['fix*', 'bug*', 'hotfix*', 'patch*', 'opgelost', 'hersteld', 'corregid*', 'arreglad*', 'corrig*', 'correctif*', 'bogue*']],
  [
    'pricing',
    ['pric*', 'discount*', 'trial*', 'plan', 'plans', 'coupon*', 'prijs*', 'prijzen', 'korting*', 'proefperiode*', 'abonnement*', 'precio*', 'descuento*', 'prueba*', 'prix', 'tarif*', 'remise*', 'essai*', 'promo*'],
  ],
  ['campaign', ['campaign*', 'newsletter*', 'e-?mail*', 'mailing*', 'digest*', 'ads?', 'webinar*', 'campagne*', 'nieuwsbrief*', 'campaña*', 'bolet[ií]n*', 'anuncio*', 'annonce*']],
  [
    'release',
    ['launch*', 'releas*', 'ship*', 'introduc*', 'new', 'deploy*', 'version*', 'lanceer*', 'lancering*', 'gelanceerd', 'nieuw*', 'uitgebracht', 'lanza*', 'nuev[oa]s?', 'versi[oó]n*', 'lanc[eé]*', 'nouve(?:au|lle|aux|lles)', 'sortie*'],
  ],
];

/** Not after a letter or digit, so a word matches only at its start; Unicode-aware, unlike `\b`. */
const START = '(?<![\\p{L}\\p{N}])';
/** Not followed by a letter or digit: the word ends here. */
const END = '(?![\\p{L}\\p{N}])';

const PATTERNS: readonly (readonly [AnnotationKind, RegExp])[] = WORDS.map(([kind, words]) => {
  const alternatives = words.map((word) => (word.endsWith('*') ? word.slice(0, -1) : `${word}${END}`));
  return [kind, new RegExp(`${START}(?:${alternatives.join('|')})`, 'iu')] as const;
});

/** The kind of one annotation, from its label. */
export function annotationKind(annotation: Pick<PanelAnnotationDto, 'label'>): AnnotationKind {
  return PATTERNS.find(([, pattern]) => pattern.test(annotation.label))?.[0] ?? 'note';
}

/** The kinds a date's marker shows first when it has several notes: what most needs a look. */
const MARK_PRIORITY: readonly AnnotationKind[] = ['incident', 'fix', 'release', 'pricing', 'campaign', 'note'];

/** The kind a date's marker shows: its notes' kind, or the most pressing one when they differ. */
export function markKind(annotations: readonly Pick<PanelAnnotationDto, 'label'>[]): AnnotationKind {
  const kinds = new Set(annotations.map(annotationKind));
  return MARK_PRIORITY.find((kind) => kinds.has(kind)) ?? 'note';
}
