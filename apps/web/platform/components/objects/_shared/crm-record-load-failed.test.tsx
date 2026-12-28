import { describe, expect, it, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { ApiError } from '@weldsuite/api-client';
import { I18nProvider } from '@weldsuite/i18n/provider';
import { en } from '@weldsuite/i18n/locales/en';
import { CrmRecordLoadFailed } from './crm-record-load-failed';

const show = (error: unknown, onRetry = vi.fn()) =>
  render(
    <I18nProvider initialLanguage="en">
      <CrmRecordLoadFailed error={error} onRetry={onRetry} />
    </I18nProvider>,
  );
const texts = en.sweep.entities;

describe('CrmRecordLoadFailed', () => {
  it('says a deleted record is gone, with nothing to retry', () => {
    show(new ApiError('Not found', 404));
    expect(screen.getByText(texts.recordNotFound)).toBeInTheDocument();
    expect(screen.queryByRole('button')).toBeNull();
  });

  it('offers another try when it could not be read', async () => {
    const onRetry = vi.fn();
    show(new ApiError('Unavailable', 503), onRetry);
    expect(screen.getByText(texts.recordLoadFailed)).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button'));
    expect(onRetry).toHaveBeenCalledOnce();
  });
});
