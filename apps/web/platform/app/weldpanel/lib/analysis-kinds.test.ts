import { beforeEach, describe, expect, it } from 'vitest';
import type { PanelFilter } from '@weldsuite/app-api-client/schemas/weldpanel-query';
import { MAX_TRENDS_SERIES, draftEvents, isAnalysisPath, stashCarryOver, withCarriedOver } from './analysis-kinds';
import {
  emptyFlowsDraft,
  emptyFunnelDraft,
  emptyImpactDraft,
  emptyLifecycleDraft,
  emptyRetentionDraft,
  emptySignalDraft,
  emptyStickinessDraft,
  emptyTrendsDraft,
} from './builders';

const filters = [{ property: '$browser', operator: 'eq', value: 'Chrome' }] as unknown as PanelFilter[];
const funnel = () => ({
  ...emptyFunnelDraft(),
  filters,
  steps: [
    { event: '$pageview', filters: [] },
    { event: 'signup_started', filters: [] },
    { event: 'signup_completed', filters: [] },
  ],
});

describe('isAnalysisPath', () => {
  it('knows the builders opened from Reports, and nothing else', () => {
    expect(isAnalysisPath('/weldpanel/funnels')).toBe(true);
    expect(isAnalysisPath('/weldpanel/insights')).toBe(true);
    expect(isAnalysisPath('/weldpanel/signal')).toBe(true);
    expect(isAnalysisPath('/weldpanel/performance')).toBe(false);
    expect(isAnalysisPath('/weldpanel')).toBe(false);
    expect(isAnalysisPath('/weldpanel/reports')).toBe(false);
  });
});

describe('draftEvents', () => {
  it('lists the events a draft is about, in order, without blanks or repeats', () => {
    expect(draftEvents(funnel())).toEqual(['$pageview', 'signup_started', 'signup_completed']);
    expect(draftEvents(emptyFunnelDraft())).toEqual(['$pageview']);
    expect(draftEvents({ ...emptyRetentionDraft(), firstEvent: 'signup', returnEvent: 'signup' })).toEqual(['signup']);
    expect(draftEvents({ ...emptySignalDraft(), goal: { event: 'purchase', filters: [] } })).toEqual(['purchase']);
  });
});

describe('switching type', () => {
  const now = 1_000_000;
  beforeEach(() => window.sessionStorage.clear());

  it('takes the events and filters along to the new type', () => {
    stashCarryOver(funnel(), 'trends', now);
    const trends = withCarriedOver(emptyTrendsDraft(), now);
    expect(trends.series.map((s) => s.event)).toEqual(['$pageview', 'signup_started', 'signup_completed']);
    expect(trends.series[0]?.math).toBe('total');
    expect(trends.filters).toEqual(filters);
  });

  it('fills each type from the events in its own way', () => {
    stashCarryOver(funnel(), 'retention', now);
    expect(withCarriedOver(emptyRetentionDraft(), now)).toMatchObject({ firstEvent: '$pageview', returnEvent: 'signup_started' });
    stashCarryOver(funnel(), 'flows', now);
    expect(withCarriedOver(emptyFlowsDraft(), now).anchor.event).toBe('$pageview');
    stashCarryOver(funnel(), 'stickiness', now);
    expect(withCarriedOver(emptyStickinessDraft(), now).event).toBe('$pageview');
    stashCarryOver(funnel(), 'lifecycle', now);
    expect(withCarriedOver(emptyLifecycleDraft(), now).event).toBe('$pageview');
    stashCarryOver(funnel(), 'impact', now);
    expect(withCarriedOver(emptyImpactDraft(), now).metric.event).toBe('$pageview');
    stashCarryOver(funnel(), 'signal', now);
    expect(withCarriedOver(emptySignalDraft(), now).goal.event).toBe('signup_completed');
  });

  it('keeps a long funnel within the series a trend can have', () => {
    const steps = Array.from({ length: 8 }, (_, index) => ({ event: `step_${index + 1}`, filters: [] }));
    stashCarryOver({ ...emptyFunnelDraft(), steps }, 'trends', now);
    const series = withCarriedOver(emptyTrendsDraft(), now).series.map((s) => s.event);
    expect(series).toHaveLength(MAX_TRENDS_SERIES);
    expect(series).toEqual(['step_1', 'step_2', 'step_3', 'step_4', 'step_5']);
  });

  it('gives a funnel built from one event an empty second step', () => {
    stashCarryOver({ ...emptyStickinessDraft(), event: 'purchase' }, 'funnel', now);
    expect(withCarriedOver(emptyFunnelDraft(), now).steps.map((s) => s.event)).toEqual(['purchase', '']);
  });

  it('only fills the type it was meant for, and only right after the switch', () => {
    stashCarryOver(funnel(), 'trends', now);
    expect(withCarriedOver(emptyFlowsDraft(), now)).toEqual(emptyFlowsDraft());
    expect(withCarriedOver(emptyTrendsDraft(), now + 10_000).series.map((s) => s.event)).toEqual(['$pageview']);
  });
});
