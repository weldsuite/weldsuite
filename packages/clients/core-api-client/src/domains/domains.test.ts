import { expect, it, vi } from 'vitest';
import type { ClientApi } from '../types';
import { createDomainsApi } from './domains';

it('reads the certificates of a domain', async () => {
  const get = vi.fn().mockResolvedValue({ data: [] });
  const domains = createDomainsApi({ get } as unknown as ClientApi);

  await expect(domains.certificates('dom_1')).resolves.toEqual({ data: [] });
  expect(get).toHaveBeenCalledWith('/domains/dom_1/certificates');
});
