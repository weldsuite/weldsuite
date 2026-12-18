import '@tanstack/react-start/server-only';

import { requireAdmin } from '@/lib/auth';

/** Everything the dashboard shows. */
export async function loadDashboardPage() {
  const admin = await requireAdmin();

  return {
    greetingName: admin.name?.split(' ')[0] || admin.email.split('@')[0],
  };
}

export type DashboardPageData = NonNullable<Awaited<ReturnType<typeof loadDashboardPage>>>;
