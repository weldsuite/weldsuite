import '@tanstack/react-start/server-only';

import { requireAdmin } from '@/lib/auth';
import { listAdWorkspaces } from '@/lib/ad-results-data';

/** Everything the Ad results page shows. */
export async function loadAdResultsPage() {
  await requireAdmin();
  return { workspaces: await listAdWorkspaces() };
}

export type AdResultsPageData = Awaited<ReturnType<typeof loadAdResultsPage>>;
