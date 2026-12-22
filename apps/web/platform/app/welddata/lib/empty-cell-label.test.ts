import { describe, it, expect } from 'vitest';
import type { WelddataCell, WelddataColumn } from '@weldsuite/app-api-client/schemas/welddata';
import { emptyCellLabelKey } from './empty-cell-label';

const column = (config: WelddataColumn['config']) => ({ config }) as WelddataColumn;
const cell = (data: Record<string, unknown>) => ({ data }) as unknown as WelddataCell;
const phone = column({ type: 'phone_finder', source: 'website' });

describe('emptyCellLabelKey', () => {
  it('says why a phone finder cell is empty', () => {
    expect(emptyCellLabelKey(phone, cell({ reason: 'not_on_website' }))).toBe('welddata.enrich.phoneNoNumber');
    expect(emptyCellLabelKey(phone, cell({ reason: 'no_domain' }))).toBe('welddata.enrich.phoneNoDomain');
    expect(emptyCellLabelKey(phone, undefined)).toBe('welddata.enrich.phoneNoNumber');
  });

  it('names the missing web search where it was asked for', () => {
    const asked = column({ type: 'phone_finder', source: 'website', webSearchFallback: true });
    expect(emptyCellLabelKey(asked, undefined)).toBe('welddata.enrich.phoneNoNumberNoSearch');
    expect(emptyCellLabelKey(phone, cell({ unavailable: true }))).toBe('welddata.enrich.phoneNoNumberNoSearch');
  });

  it('keeps the plain label for other columns', () => {
    expect(emptyCellLabelKey(column({ type: 'email_finder', provider: 'findymail' }), undefined)).toBe(
      'welddata.enrich.nothingFound',
    );
  });
});
