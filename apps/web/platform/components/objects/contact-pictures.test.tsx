/**
 * A contact's picture is the one stored with the contact, and nothing else:
 * no lookup by email address at Gravatar or a service like it, which would
 * send the address outside the EU (ADR OPS-026). A contact without a picture
 * shows its initial. no-contact-lookups.boundary.test.ts keeps those hosts out
 * of the code; these tests check what the CRM's people views render.
 */
import { describe, expect, it, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import { I18nProvider } from '@weldsuite/i18n/provider';
import type { Person } from '@weldsuite/core-api-client/schemas/people';

vi.mock('@/components/objects/editable-entity-avatar', () => ({
  EditableEntityAvatar: ({ src, initial }: { src?: string; initial: string }) => (
    <span data-testid="avatar" data-src={src ?? ''}>
      {initial}
    </span>
  ),
}));
vi.mock('@/components/objects/_shared/linked-record-row', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/components/objects/_shared/linked-record-row')>()),
  LinkedRecordRow: ({ name, avatarUrl }: { name: string; avatarUrl?: string | null }) => (
    <div data-testid="row" data-src={avatarUrl ?? ''}>
      {name}
    </div>
  ),
}));
vi.mock('@/hooks/queries/use-person-companies-queries', () => ({
  useUnlinkPersonFromCompany: () => ({ mutate: vi.fn(), isPending: false }),
}));
vi.mock('@/components/objects/company/link-person-popover', () => ({
  LinkPersonPopover: () => null,
}));

import { personGridConfig } from '@/app/weldcrm/people/config/person-grid-config';
import { PersonAvatar } from '@/components/objects/person/person-panel';
import { CompanyPeopleTab } from '@/components/objects/company/company-panel';

const ADA_PICTURE = 'https://files.example.test/ada.png';

const person = (over: Partial<Person> = {}): Person =>
  ({
    id: 'per_1',
    firstName: 'Ada',
    lastName: 'Lovelace',
    displayName: 'Ada Lovelace',
    email: 'ada@example.test',
    avatarUrl: null,
    ...over,
  }) as Person;

describe('contact pictures', () => {
  it('the people grid uses the stored picture and has none otherwise', () => {
    const avatar = personGridConfig.getEntityAvatar;
    expect(avatar?.(person({ avatarUrl: ADA_PICTURE }))).toBe(ADA_PICTURE);
    expect(avatar?.(person({ avatarUrl: null }))).toBeUndefined();
    expect(avatar?.(person({ avatarUrl: '' }))).toBeUndefined();
  });

  it('the person panel shows the stored picture, else the initial', () => {
    const { rerender } = render(<PersonAvatar person={person({ avatarUrl: ADA_PICTURE })} onUpload={vi.fn()} />);
    expect(screen.getByTestId('avatar').dataset.src).toBe(ADA_PICTURE);

    rerender(<PersonAvatar person={person({ avatarUrl: '' })} onUpload={vi.fn()} />);
    expect(screen.getByTestId('avatar').dataset.src).toBe('');
    expect(screen.getByTestId('avatar').textContent).toBe('A');
  });

  it("a company's people show their stored picture and no other", () => {
    render(
      <I18nProvider initialLanguage="en">
        <CompanyPeopleTab
          companyId="cmp_1"
          onOpenPerson={vi.fn()}
          employments={[
            {
              id: 'cpe_1',
              personId: 'per_1',
              person: { displayName: 'Ada Lovelace', email: 'ada@example.test', avatarUrl: ADA_PICTURE },
            },
            {
              id: 'cpe_2',
              personId: 'per_2',
              person: { displayName: 'Grace Hopper', email: 'grace@example.test', avatarUrl: null },
            },
          ]}
        />
      </I18nProvider>,
    );
    const rows = screen.getAllByTestId('row');
    expect(rows.map((row) => [row.textContent, row.dataset.src])).toEqual([
      ['Ada Lovelace', ADA_PICTURE],
      ['Grace Hopper', ''],
    ]);
  });
});
