import type { ReactNode } from 'react';
import { expect, it } from 'vitest';
import { renderHook } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { hostKeys } from '@/hooks/queries/use-host-queries';
import { previewCertificates, previewDomain } from './fixtures';
import { useSeedPreviewHostData } from './use-seed-preview-host-data';

it('gives the preview domain its certificates without a request', () => {
  const client = new QueryClient();
  renderHook(() => useSeedPreviewHostData([]), {
    wrapper: ({ children }: { children: ReactNode }) => (
      <QueryClientProvider client={client}>{children}</QueryClientProvider>
    ),
  });
  expect(client.getQueryData(hostKeys.domainCertificates(previewDomain.id))).toEqual(previewCertificates);
});
