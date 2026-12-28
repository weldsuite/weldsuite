import { describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, within } from '@testing-library/react';
import type { ReactNode } from 'react';
import { ApiError } from '@weldsuite/api-client';
import { RecordLoadError } from './record-load-error';

vi.mock('@/lib/router', () => ({ Link: ({ href, children }: { href: string; children: ReactNode }) => <a href={href}>{children}</a> }));

const onRetry = vi.fn();
const show = (error: unknown) =>
  render(<RecordLoadError error={error} notFound="This issue does not exist." backHref="/weldmerge/issues" backLabel="Back to issues" onRetry={onRetry} />);

describe('RecordLoadError', () => {
  it.each([['a 404', new ApiError('nope', 404)], ['an answer without a record', null]])('says a record is gone on %s, with the way back', (_, error) => {
    show(error);
    expect(screen.getByText('This issue does not exist.')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Back to issues' })).toHaveAttribute('href', '/weldmerge/issues');
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
  });

  it.each([['a server error', new ApiError('down', 503)], ['no connection', new TypeError('Failed to fetch')]])('offers another try after %s', (_, error) => {
    show(error);
    expect(screen.queryByText('This issue does not exist.')).not.toBeInTheDocument();
    fireEvent.click(within(screen.getByRole('alert')).getByRole('button'));
    expect(onRetry).toHaveBeenCalled();
    onRetry.mockClear();
  });
});
