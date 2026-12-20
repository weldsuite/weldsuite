/**
 * The report types you build from Reports (New report) and switch between in a
 * builder: their order and icons, whether a path is one of their builders, and
 * what a switch takes along. Overview and Performance are live pages of their
 * own, and metric trees their own objects, so they are not among them.
 */

import { Activity, Filter, GitBranch, Magnet, Repeat, Rocket, Target, TrendingUp, type LucideIcon } from 'lucide-react';
import type { PanelFilter } from '@weldsuite/app-api-client/schemas/weldpanel-query';
import type { FlowsDraft, FunnelDraft, ImpactDraft, LifecycleDraft, RetentionDraft, SignalDraft, StickinessDraft, TrendsDraft } from './builders';
import { REPORT_BUILDER_PATHS } from './links';

export const ANALYSIS_KINDS = ['trends', 'funnel', 'retention', 'flows', 'stickiness', 'lifecycle', 'impact', 'signal'] as const;
export type AnalysisKind = (typeof ANALYSIS_KINDS)[number];

export const ANALYSIS_ICONS: Readonly<Record<AnalysisKind, LucideIcon>> = {
  trends: TrendingUp,
  funnel: Filter,
  retention: Repeat,
  flows: GitBranch,
  stickiness: Magnet,
  lifecycle: Activity,
  impact: Rocket,
  signal: Target,
};

/** A trends spec takes at most five series (`series` in `panelTrendsSpecSchema`). */
export const MAX_TRENDS_SERIES = 5;

export type AnalysisDraft = TrendsDraft | FunnelDraft | RetentionDraft | FlowsDraft | StickinessDraft | LifecycleDraft | ImpactDraft | SignalDraft;

/** Whether `pathname` is a report builder (it then belongs to Reports in the sidebar). */
export function isAnalysisPath(pathname: string): boolean {
  return ANALYSIS_KINDS.some((kind) => pathname === REPORT_BUILDER_PATHS[kind]);
}

/** The events a draft is about, in order, without empty slots. */
export function draftEvents(draft: AnalysisDraft): string[] {
  let events: string[];
  switch (draft.kind) {
    case 'trends':
      events = draft.series.map((s) => s.event);
      break;
    case 'funnel':
      events = draft.steps.map((s) => s.event);
      break;
    case 'retention':
      events = [draft.firstEvent, draft.returnEvent ?? ''];
      break;
    case 'flows':
      events = [draft.anchor.event];
      break;
    case 'impact':
      events = [draft.metric.event];
      break;
    case 'signal':
      events = [draft.goal.event];
      break;
    default:
      events = [draft.event];
  }
  return events.filter((event, index) => event !== '' && events.indexOf(event) === index);
}

// ---------------------------------------------------------------------------
// Carrying a draft over to another type: the events and the filters go along.
// Kept for a few seconds in sessionStorage, read (not cleared) by the new
// builder's first render, which React may run twice in development.
// ---------------------------------------------------------------------------

const CARRY_KEY = 'weldpanel:carry-over';
const CARRY_TTL_MS = 5000;

interface CarryOver {
  to: AnalysisKind;
  events: string[];
  filters: PanelFilter[];
  at: number;
}

export function stashCarryOver(from: AnalysisDraft, to: AnalysisKind, now: number = Date.now()): void {
  const carry: CarryOver = { to, events: draftEvents(from), filters: from.filters ?? [], at: now };
  try {
    window.sessionStorage.setItem(CARRY_KEY, JSON.stringify(carry));
  } catch {
    // The new builder starts empty.
  }
}

function carriedOver(kind: AnalysisKind, now: number): CarryOver | null {
  try {
    const raw = window.sessionStorage.getItem(CARRY_KEY);
    if (!raw) return null;
    const carry = JSON.parse(raw) as CarryOver;
    return carry.to === kind && now - carry.at < CARRY_TTL_MS ? carry : null;
  } catch {
    return null;
  }
}

/** `draft` with the events and filters of the builder just switched from, if any. */
export function withCarriedOver<D extends AnalysisDraft>(draft: D, now: number = Date.now()): D {
  const carry = carriedOver(draft.kind, now);
  if (!carry || carry.events.length === 0) return carry ? { ...draft, filters: carry.filters } : draft;
  const { events, filters } = carry;
  const [first] = events;
  const last = events[events.length - 1];
  const next: AnalysisDraft = (() => {
    switch (draft.kind) {
      case 'trends':
        // A funnel has up to ten steps; the first five become the series.
        return { ...draft, filters, series: events.slice(0, MAX_TRENDS_SERIES).map((event) => ({ ...draft.series[0], event, filters: [] })) };
      case 'funnel': {
        const steps = events.map((event) => ({ event, filters: [] }));
        return { ...draft, filters, steps: steps.length > 1 ? steps : [...steps, { event: '', filters: [] }] };
      }
      case 'retention':
        return { ...draft, filters, firstEvent: first, ...(events[1] ? { returnEvent: events[1] } : {}) };
      case 'flows':
        return { ...draft, filters, anchor: { ...draft.anchor, event: first } };
      case 'impact':
        return { ...draft, filters, metric: { ...draft.metric, event: first } };
      case 'signal':
        // A funnel's last step is its goal.
        return { ...draft, filters, goal: { ...draft.goal, event: last } };
      default:
        return { ...draft, filters, event: first };
    }
  })();
  return next as D;
}
