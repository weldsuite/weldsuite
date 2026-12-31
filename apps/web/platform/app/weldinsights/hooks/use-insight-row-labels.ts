import { useMemo } from 'react';
import type { KeyedRowLabels } from '@/components/analytics/use-keyed-breakdown';
import { countryOptions } from '@/components/address/countries';
import { useI18n } from '@/lib/i18n/provider';

const NONE: KeyedRowLabels = {};

/**
 * The names of an app's breakdown rows that arrive as a raw key (an adjustment
 * type, a form's source), by dimension: the ones its own Analytics page uses.
 */
export function useInsightRowLabels(app: string): KeyedRowLabels {
  const { t, language } = useI18n();
  return useMemo((): KeyedRowLabels => {
    const { rowLabels, adjustmentTypes } = t.analytics;
    switch (app) {
      case 'weldads':
        return { objective: t.weldads.module.objectives };
      case 'weldcalendar':
        return { event_type: rowLabels.eventType };
      case 'weldcall':
        return { direction: rowLabels.direction };
      case 'weldchat':
        return { channel: rowLabels.channel, channel_type: rowLabels.channelType };
      case 'weldcommerce':
        return {
          source: t.commerce.orders.source,
          country: Object.fromEntries(countryOptions(language).map(({ code, name }) => [code, name])),
        };
      case 'weldforms':
        return { source: t.weldformsResults.results.insights.sources };
      case 'weldhr':
        return { employment_type: t.weldhr.status.employmentType };
      case 'weldmeet':
        return { meeting_type: rowLabels.meetingType };
      case 'weldreach':
        return { label: t.reachEngage.labels };
      case 'weldstash':
        return { type: adjustmentTypes };
      default:
        return NONE;
    }
  }, [app, t, language]);
}
