import { describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, within } from '@testing-library/react';
import { useForm, type UseFormReturn } from 'react-hook-form';
import type { CustomFieldDefinition } from '@/hooks/queries/use-settings-queries';

// The "Add template" tab is a router link into Settings.
vi.mock('@/lib/router', () => ({
  Link: ({ href, children, ...rest }: { href: string; children?: React.ReactNode }) => <a href={href} {...rest}>{children}</a>,
}));

// A translated label reads as its key, so a test can tell it from an English fallback.
vi.mock('@weldsuite/i18n/client', () => ({
  useTranslations: () => (key: string) => key,
}));

vi.mock('@/lib/i18n/provider', async () => {
  const { en } = await import('@weldsuite/i18n/locales/en');
  return { useI18n: () => ({ t: en, language: 'en' }) };
});

vi.mock('@/hooks/queries/use-weldcrm-customer-statuses', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/hooks/queries/use-weldcrm-customer-statuses')>()),
  useCustomerStatusOptions: () => ({
    options: [
      { value: 'prospect', label: 'Prospect' },
      { value: 'active', label: 'Active' },
      { value: 'vip', label: 'VIP' },
    ],
    isLoading: false,
  }),
}));

// The member picker has its own tests; here it only has to be handed the right props.
vi.mock('@/components/team/member-select', () => ({
  MemberSelect: ({
    id,
    value,
    onChange,
    allowClear,
    placeholder,
  }: {
    id?: string;
    value: string;
    onChange: (value: string) => void;
    allowClear?: boolean;
    placeholder?: string;
  }) => (
    <button type="button" id={id} data-allow-clear={String(allowClear)} onClick={() => onChange('user_2')}>
      {value || placeholder}
    </button>
  ),
}));

import { TemplateFieldsRenderer } from './template-fields-renderer';

type Values = Record<string, unknown>;

/** The form of the last render, to read what a field wrote into it. */
let form: UseFormReturn<Values>;

function Harness({
  entityType,
  slugs,
  defaults = {},
  customFieldBySlug = {},
}: Readonly<{
  entityType: string;
  slugs: string[];
  defaults?: Values;
  customFieldBySlug?: Record<string, CustomFieldDefinition>;
}>) {
  form = useForm<Values>({ defaultValues: defaults });
  return (
    <TemplateFieldsRenderer
      entityType={entityType}
      visibleSlugs={slugs}
      customFieldBySlug={customFieldBySlug}
      form={form}
      templateId=""
      setTemplateId={vi.fn()}
      templates={[]}
    />
  );
}

const customField = (slug: string, name: string, fieldType: string): CustomFieldDefinition => ({
  id: `cf_${slug}`,
  entityType: 'company',
  name,
  slug,
  fieldType,
});

/** The cell of the two-column grid a field sits in. */
const cellOf = (control: HTMLElement) => control.parentElement!;

describe('TemplateFieldsRenderer', () => {
  it("names a field in the user's language, or by its English name where it has no translation", () => {
    render(<Harness entityType="company" slugs={['name', 'phone', 'status']} />);

    // English names of the catalog; a required field is starred.
    expect(screen.getByLabelText('sweep.entities.fieldName *')).toHaveAttribute('maxlength', '255');
    expect(screen.getByLabelText('sweep.entities.fieldPhone')).toHaveAttribute('type', 'tel');
    // Translated: the label is read from its key.
    expect(screen.getByLabelText('sweep.entities.fieldStatus')).toBeInTheDocument();
  });

  it('leaves out a field the object does not have', () => {
    render(<Harness entityType="company" slugs={['name', 'noSuchField']} />);
    expect(screen.getAllByRole('textbox')).toHaveLength(1);
  });

  it('keeps a wide field on a row of its own and pairs the others', () => {
    render(<Harness entityType="company" slugs={['name', 'phone', 'status']} />);

    expect(cellOf(screen.getByLabelText('sweep.entities.fieldName *'))).toHaveClass('@md:col-span-2');
    expect(cellOf(screen.getByLabelText('sweep.entities.fieldPhone'))).not.toHaveClass('@md:col-span-2');
    expect(cellOf(screen.getByLabelText('sweep.entities.fieldStatus'))).not.toHaveClass('@md:col-span-2');
  });

  describe('a field that picks from a list', () => {
    it('shows the chosen value by its name and picks another from the list', () => {
      render(<Harness entityType="company" slugs={['status']} defaults={{ status: 'prospect' }} />);
      const trigger = screen.getByLabelText('sweep.entities.fieldStatus');
      expect(trigger).toHaveTextContent('Prospect');

      fireEvent.click(trigger);
      // The built-in statuses and the workspace's own.
      expect(screen.getAllByRole('option').map((o) => o.textContent)).toEqual([
        'Prospect',
        'Active',
        'VIP',
        'sweep.entities.clear',
      ]);
      fireEvent.click(screen.getByRole('option', { name: 'VIP' }));

      expect(form.getValues('status')).toBe('vip');
      expect(trigger).toHaveTextContent('VIP');
      // Picking closes the list.
      expect(screen.queryByRole('option')).not.toBeInTheDocument();
    });

    it('clears the value, back to the placeholder', () => {
      render(<Harness entityType="company" slugs={['status']} defaults={{ status: 'active' }} />);
      const trigger = screen.getByLabelText('sweep.entities.fieldStatus');

      fireEvent.click(trigger);
      fireEvent.click(screen.getByRole('option', { name: 'sweep.entities.clear' }));

      expect(form.getValues('status')).toBe('');
      expect(trigger).toHaveTextContent('sweep.entities.setFieldPlaceholder');
    });

    it('offers no "Clear" while nothing is chosen', () => {
      render(<Harness entityType="company" slugs={['lifecycleStage']} defaults={{ lifecycleStage: '' }} />);
      const trigger = screen.getByLabelText('sweep.entities.fieldLifecycle');
      expect(trigger).toHaveTextContent('sweep.entities.setFieldPlaceholder');

      fireEvent.click(trigger);
      expect(screen.getAllByRole('option').length).toBeGreaterThan(1);
      expect(screen.queryByRole('option', { name: 'sweep.entities.clear' })).not.toBeInTheDocument();
    });

    it('still shows a value that is no longer one of the choices', () => {
      render(<Harness entityType="company" slugs={['status']} defaults={{ status: 'removed-status' }} />);
      expect(screen.getByLabelText('sweep.entities.fieldStatus')).toHaveTextContent('removed-status');
    });

    it("lists a person's languages by name and stores the code", () => {
      render(<Harness entityType="person" slugs={['preferredLanguage']} defaults={{ preferredLanguage: '' }} />);

      fireEvent.click(screen.getByLabelText('sweep.entities.fieldLanguage'));
      fireEvent.click(screen.getByRole('option', { name: 'Dutch' }));

      expect(form.getValues('preferredLanguage')).toBe('nl');
    });
  });

  describe('a field that picks a member', () => {
    it('lets the manager be emptied, but not the owner', () => {
      render(
        <Harness
          entityType="company"
          slugs={['ownerId', 'accountManagerId']}
          defaults={{ ownerId: 'user_1', accountManagerId: '' }}
        />,
      );

      const owner = screen.getByLabelText('sweep.entities.fieldOwner');
      const manager = screen.getByLabelText('sweep.entities.fieldManager');
      expect(owner).toHaveTextContent('user_1');
      // A new record always has an owner: whoever creates it.
      expect(owner).toHaveAttribute('data-allow-clear', 'false');
      expect(manager).toHaveAttribute('data-allow-clear', 'true');
      expect(manager).toHaveTextContent('sweep.entities.setFieldPlaceholder');
    });

    it("stores the picked member's id", () => {
      render(<Harness entityType="person" slugs={['accountManagerId']} defaults={{ accountManagerId: '' }} />);

      fireEvent.click(screen.getByLabelText('sweep.entities.fieldManager'));

      expect(form.getValues('accountManagerId')).toBe('user_2');
    });
  });

  describe('custom fields', () => {
    const customFieldBySlug = {
      tier: customField('tier', 'Tier', 'text'),
      notes: customField('notes', 'Notes', 'textarea'),
      contract: customField('contract', 'Contract', 'file'),
    };

    it('renders them under their own name, a long one on a row of its own', () => {
      render(<Harness entityType="company" slugs={['name', 'cf:tier', 'cf:notes']} customFieldBySlug={customFieldBySlug} />);

      expect(cellOf(screen.getByLabelText('Tier'))).not.toHaveClass('@md:col-span-2');
      expect(cellOf(screen.getByLabelText('Notes'))).toHaveClass('@md:col-span-2');
    });

    it('leaves out a type a create form cannot enter, and a field that no longer exists', () => {
      render(
        <Harness entityType="company" slugs={['name', 'cf:contract', 'cf:gone']} customFieldBySlug={customFieldBySlug} />,
      );

      expect(screen.queryByText('Contract')).not.toBeInTheDocument();
      expect(screen.getAllByRole('textbox')).toHaveLength(1);
    });
  });

  it('offers a tab into Settings to add the first template', () => {
    render(<Harness entityType="person" slugs={['firstName']} />);
    const link = within(screen.getByRole('tablist')).getByRole('link');
    expect(link).toHaveAttribute('href', '/settings/object-templates?type=person');
  });
});
