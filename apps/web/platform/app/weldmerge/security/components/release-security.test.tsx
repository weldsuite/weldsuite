import { beforeEach, describe, expect, it, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import { en } from '@weldsuite/i18n/locales/en';
import type { MergeReleaseDetailDto } from '@weldsuite/app-api-client/schemas/weldmerge-across';
import type { MergeFinding } from '@weldsuite/app-api-client/schemas/weldmerge-security';
import { ReleaseSecurity } from './release-security';

const state = vi.hoisted(() => ({ flag: true, canRead: true }));

vi.mock('@/lib/i18n/provider', async () => {
  const { en: english } = await import('@weldsuite/i18n/locales/en');
  return { useI18n: () => ({ t: english, language: 'en' }) };
});
vi.mock('@/lib/router', () => ({
  Link: ({ href, children, ...rest }: { href: string; children: React.ReactNode }) => (
    <a href={href} {...rest}>
      {children}
    </a>
  ),
}));
vi.mock('@weldsuite/permissions/react', () => ({ useCan: () => state.canRead }));
vi.mock('@/hooks/queries/use-feature-flags-queries', () => ({ useFeatureFlag: () => state.flag }));

const tr = en.weldmerge.security.release;

/** The release only reads `security`. */
const release = (security: MergeReleaseDetailDto['security']) => ({ security }) as MergeReleaseDetailDto;

const finding = (overrides: Partial<MergeFinding>) =>
  ({
    id: 'mfi_1',
    repositoryId: 'mrp_1',
    severity: 'critical',
    title: 'Prototype pollution in lodash',
    packageName: 'lodash',
    installedVersion: '4.17.20',
    filePath: null,
    startLine: null,
    endLine: null,
    ...overrides,
  }) as MergeFinding;

beforeEach(() => {
  state.flag = true;
  state.canRead = true;
});

describe('ReleaseSecurity', () => {
  it('renders nothing while the feature is off', () => {
    state.flag = false;
    const { container } = render(<ReleaseSecurity release={release({ critical: 0, high: 0, findings: [] })} />);
    expect(container.firstChild).toBeNull();
  });

  it('renders nothing without merge_security:read', () => {
    state.canRead = false;
    const { container } = render(<ReleaseSecurity release={release({ critical: 0, high: 0, findings: [] })} />);
    expect(container.firstChild).toBeNull();
  });

  it('renders nothing for a repository that is not scanned', () => {
    const { container } = render(<ReleaseSecurity release={release(null)} />);
    expect(container.firstChild).toBeNull();
  });

  it('says a release without critical or high findings is clean and links to all findings', () => {
    render(<ReleaseSecurity release={release({ critical: 0, high: 0, findings: [] })} />);
    expect(screen.getByText(tr.clean)).toBeTruthy();
    expect(screen.getByText(tr.viewAll).closest('a')?.getAttribute('href')).toBe('/weldmerge/security/findings');
    expect(screen.getByText(tr.shippingNote)).toBeTruthy();
  });

  it('lists the findings with their subject and scopes the link to the repository', () => {
    render(
      <ReleaseSecurity
        release={release({
          critical: 1,
          high: 1,
          findings: [
            finding({}),
            finding({
              id: 'mfi_2',
              severity: 'high',
              title: 'Hard-coded token',
              packageName: null,
              installedVersion: null,
              filePath: 'src/auth.ts',
              startLine: 12,
            }),
            finding({ id: 'mfi_3', severity: 'high', title: 'No subject', packageName: null, installedVersion: null }),
          ],
        })}
      />,
    );
    expect(screen.getByText(tr.summary.replace('{critical}', '1').replace('{high}', '1'))).toBeTruthy();
    expect(screen.getByText('Prototype pollution in lodash').closest('a')?.getAttribute('href')).toBe(
      '/weldmerge/security/findings/mfi_1',
    );
    expect(screen.getByText('lodash@4.17.20')).toBeTruthy();
    expect(screen.getByText('src/auth.ts:12')).toBeTruthy();
    expect(screen.getByText('No subject')).toBeTruthy();
    expect(screen.getByText(tr.viewAll).closest('a')?.getAttribute('href')).toBe(
      '/weldmerge/security/findings?repositoryId=mrp_1',
    );
  });
});
