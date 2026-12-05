import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import { LicenceApplyForm } from './apply-form';

vi.mock('@/actions/licence', () => ({ applyLicence: vi.fn() }));
vi.mock('@/lib/navigation', () => ({ useRouter: () => ({ refresh: vi.fn() }) }));

describe('LicenceApplyForm', () => {
  const html = renderToStaticMarkup(<LicenceApplyForm />);

  it('labels both fields and validates them itself', () => {
    expect(html).toContain('Licence token');
    expect(html).toContain('Reason');
    expect(html).toMatch(/<form[^>]*noValidate/i);
    expect(html).toContain('It starts with wsl1.');
  });

  it('keeps the token out of autocomplete and spellcheck', () => {
    expect(html).toMatch(/<textarea[^>]*name="token"[^>]*autoComplete="off"|<textarea[^>]*autoComplete="off"[^>]*name="token"/i);
    expect(html).toContain('spellCheck="false"');
  });

  it('starts without errors and with the submit button disabled', () => {
    expect(html).not.toContain('aria-invalid="true"');
    expect(html).not.toContain('role="alert"');
    expect(html).toMatch(/<button[^>]*type="submit"[^>]*disabled/);
    expect(html).toContain('Apply licence');
  });
});
