import '@tanstack/react-start/server-only';

import { requireAdmin } from '@/lib/auth';
import { loadLicenceStatus } from '@/lib/licence-api';

/** The install's licence for the page: live from the server, never throwing. */
export async function loadLicencePage() {
  const identity = await requireAdmin();
  const licence = await loadLicenceStatus(identity);
  return { canWrite: identity.role !== 'viewer', licence };
}

export type LicencePageData = Awaited<ReturnType<typeof loadLicencePage>>;
