/**
 * The rules of the Releases screens: how far a release is, when it is late,
 * the list's groups, and the release notes drafted from the finished items.
 * Pure, so they are tested without a screen.
 */

import { isValid, parse } from 'date-fns';
import type { ProjectRelease, ReleaseItem, ReleaseProgress } from '@weldsuite/app-api-client/schemas/flow-agile';
import { isOpenStatus } from './backlog';
import { itemTypeOf } from './item-types';

/** Points done over points; items done over items when nothing is estimated. */
export function releasePercent({ items, done, points, pointsDone }: ReleaseProgress): number {
  if (points > 0) return Math.round((pointsDone / points) * 100);
  if (items > 0) return Math.round((done / items) * 100);
  return 0;
}

const DAY = 'yyyy-MM-dd';

/** A `YYYY-MM-DD` day as midnight here, so it prints as that day everywhere. */
export function dayToDate(day: string | null | undefined): Date | undefined {
  if (!day) return undefined;
  const date = parse(day, DAY, new Date(0));
  return isValid(date) ? date : undefined;
}

/** A planned release whose target day has passed. */
export function isOverdue(release: Pick<ProjectRelease, 'status' | 'targetDate'>, today: Date): boolean {
  const target = dayToDate(release.targetDate);
  if (release.status !== 'planned' || !target) return false;
  return target.getTime() < new Date(today.getFullYear(), today.getMonth(), today.getDate()).getTime();
}

/** Planned releases by target date (undated last), then the released ones, the latest first. */
export function sortReleases(releases: readonly ProjectRelease[]): ProjectRelease[] {
  const byName = (a: ProjectRelease, b: ProjectRelease) => a.name.localeCompare(b.name, undefined, { numeric: true });
  const planned = releases
    .filter((release) => release.status === 'planned')
    .sort((a, b) => (a.targetDate ?? '9999').localeCompare(b.targetDate ?? '9999') || byName(a, b));
  const released = releases
    .filter((release) => release.status === 'released')
    .sort((a, b) => (b.releasedAt ?? '').localeCompare(a.releasedAt ?? '') || -byName(a, b));
  return [...planned, ...released];
}

/** The items that are neither done nor cancelled: what a release leaves behind. */
export function unfinishedItems(items: readonly ReleaseItem[]): ReleaseItem[] {
  return items.filter((item) => isOpenStatus(item.status));
}

/** Titles are plain text; these characters would format them in Markdown. */
function escapeMarkdown(text: string): string {
  return text.replace(/[\\`*_[\]<>]/g, String.raw`\$&`);
}

/**
 * Release notes in Markdown from the finished items: what is new (stories and
 * features), what was fixed (bugs) and the rest, each in item order. Empty
 * without finished items.
 */
export function draftReleaseNotes(
  items: readonly ReleaseItem[],
  headings: { new: string; fixed: string; other: string },
): string {
  const sections = { new: [] as string[], fixed: [] as string[], other: [] as string[] };
  for (const item of items) {
    if (item.status !== 'done') continue;
    const type = itemTypeOf(item.type);
    let section = sections.other;
    if (type === 'story' || type === 'feature') section = sections.new;
    else if (type === 'bug') section = sections.fixed;
    const number = item.number === null ? '' : ` (#${item.number})`;
    section.push(`- ${escapeMarkdown(item.title)}${number}`);
  }
  return (['new', 'fixed', 'other'] as const)
    .filter((key) => sections[key].length > 0)
    .map((key) => `## ${headings[key]}\n\n${sections[key].join('\n')}`)
    .join('\n\n');
}
