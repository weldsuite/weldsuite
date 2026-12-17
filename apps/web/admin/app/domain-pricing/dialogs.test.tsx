import type { ReactNode } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import { CreateTldDialog, MarkupDialog, RenewalDialog } from './dialogs';

// The library dialog renders in a portal, which needs a document. Here an
// open dialog renders in place, so its form can be read.
vi.mock('@weldsuite/ui/components/dialog', () => {
  const Pass = ({ children }: { children?: ReactNode }) => <div>{children}</div>;
  return {
    Dialog: ({ open, children }: { open: boolean; children?: ReactNode }) =>
      open ? <div role="dialog">{children}</div> : null,
    DialogContent: Pass,
    DialogHeader: Pass,
    DialogFooter: Pass,
    DialogTitle: ({ children }: { children?: ReactNode }) => <h2>{children}</h2>,
    DialogDescription: ({ children }: { children?: ReactNode }) => <p>{children}</p>,
  };
});

const noop = () => undefined;

describe('MarkupDialog', () => {
  const markup = (props: Partial<Parameters<typeof MarkupDialog>[0]> = {}) =>
    renderToStaticMarkup(
      <MarkupDialog
        open
        tld={null}
        currency="EUR"
        initialKind="percent"
        initialValue=""
        showScope
        isMutating={false}
        onClose={noop}
        onSave={noop}
        {...props}
      />,
    );

  it('sets a margin on many TLDs, by default only those without one', () => {
    const html = markup();
    expect(html).toContain('<h2>Set margin</h2>');
    expect(html).toMatch(/<form/);
    expect(html).toContain('<legend class="sr-only">Markup</legend>');
    expect(html).toContain('Percent');
    expect(html).toContain('Fixed amount');
    expect(html).toContain('No margin');
    expect(html).toContain('for="markup-value"');
    expect(html).toContain('Margin percent');
    expect(html).toContain('Only TLDs without a margin');
    expect(html).toMatch(/id="markup-only-empty"[^>]*aria-checked="true"|aria-checked="true"[^>]*id="markup-only-empty"/);
  });

  it("edits one TLD's fixed margin, typed as a decimal", () => {
    const html = markup({ tld: 'nl', initialKind: 'amount', initialValue: '2.50', showScope: false });
    expect(html).toContain('<h2>Set margin for .nl</h2>');
    expect(html).toContain('Margin amount (EUR)');
    expect(html).toContain('value="2.50"');
    expect(html).toContain('inputMode="decimal"');
    expect(html).not.toContain('Only TLDs without a margin');
  });

  it('asks for no amount when the margin is removed', () => {
    expect(markup({ initialKind: 'none' })).not.toContain('id="markup-value"');
  });

  it('keeps its buttons disabled while a change runs, and renders nothing when closed', () => {
    expect(markup({ isMutating: true })).toMatch(/<button[^>]*type="submit"[^>]*disabled/);
    expect(markup({ open: false })).toBe('');
  });
});

describe('RenewalDialog', () => {
  const renewal = (props: Partial<Parameters<typeof RenewalDialog>[0]> = {}) =>
    renderToStaticMarkup(
      <RenewalDialog
        open
        tld="com"
        currency="EUR"
        initialValue="10.00"
        markup={{ markupAmount: null, markupPercent: '20' }}
        isMutating={false}
        onClose={noop}
        onSave={noop}
        {...props}
      />,
    );

  it('shows the renewal price and what the customer pays after the margin', () => {
    const html = renewal();
    expect(html).toContain('<h2>Set renewal price for .com</h2>');
    expect(html).toContain('Renewal price (EUR)');
    expect(html).toContain('value="10.00"');
    expect(html).toContain('aria-describedby="renewal-price-preview"');
    expect(html).toContain('Customer pays €12.00 after markup');
  });

  it('shows no preview for an amount it cannot read', () => {
    expect(renewal({ initialValue: 'abc' })).not.toContain('Customer pays');
  });
});

describe('CreateTldDialog', () => {
  it('asks for the TLD as an identifier and the three prices as decimals', () => {
    const html = renderToStaticMarkup(
      <CreateTldDialog open currency="EUR" isMutating={false} onClose={noop} onSave={noop} />,
    );
    expect(html).toContain('<h2>Add TLD pricing</h2>');
    expect(html).toMatch(/id="create-tld"[^>]*autoCorrect="off"|autoCorrect="off"[^>]*id="create-tld"/);
    expect(html).toContain('spellCheck="false"');
    expect(html).toContain('Register price (EUR)');
    expect(html).toContain('Renewal price (EUR)');
    expect(html).toContain('Transfer price (EUR)');
    expect(html.match(/inputMode="decimal"/g)).toHaveLength(3);
    expect(html).toMatch(/<button[^>]*type="button"[^>]*>Cancel/);
    expect(html).toContain('Create');
  });
});
