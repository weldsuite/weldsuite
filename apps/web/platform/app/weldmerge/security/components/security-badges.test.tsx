import { describe, expect, it, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import { en } from '@weldsuite/i18n/locales/en';
import {
  ConclusionBadge,
  FindingStatusBadge,
  KnownExploitedBadge,
  MergeSeverityBadge,
  ScanStatusBadge,
} from './security-badges';

vi.mock('@/lib/i18n/provider', async () => {
  const { en: english } = await import('@weldsuite/i18n/locales/en');
  return { useI18n: () => ({ t: english, language: 'en' }) };
});

const ts = en.weldmerge.security;

describe('security badges', () => {
  it('writes out every severity', () => {
    for (const severity of ['critical', 'high', 'medium', 'low', 'unknown'] as const) {
      const { unmount } = render(<MergeSeverityBadge severity={severity} />);
      expect(screen.getByText(ts.severity[severity])).toBeTruthy();
      unmount();
    }
  });

  it('marks a known exploited finding', () => {
    render(<KnownExploitedBadge className="extra" />);
    expect(screen.getByText(ts.findings.knownExploitedBadge)).toBeTruthy();
  });

  it('writes out every scan status', () => {
    for (const status of ['queued', 'running', 'succeeded', 'partial', 'failed', 'skipped', 'canceled'] as const) {
      const { unmount } = render(<ScanStatusBadge status={status} />);
      expect(screen.getByText(ts.scanStatus[status])).toBeTruthy();
      unmount();
    }
  });

  it('writes out every check conclusion', () => {
    for (const conclusion of ['success', 'failure', 'neutral'] as const) {
      const { unmount } = render(<ConclusionBadge conclusion={conclusion} />);
      expect(screen.getByText(ts.conclusion[conclusion])).toBeTruthy();
      unmount();
    }
  });

  it('writes out every finding status', () => {
    for (const status of ['open', 'fixed', 'dismissed'] as const) {
      const { unmount } = render(<FindingStatusBadge status={status} />);
      expect(screen.getByText(ts.status[status])).toBeTruthy();
      unmount();
    }
  });
});
