import '@tanstack/react-start/server-only';

import { guardWrite } from '@/lib/auth';
import { adminCopy } from '@/lib/i18n';
import { applyLicenceToken } from '@/lib/licence-api';
import { parseLicenceApply, type LicenceStatus } from '@/lib/licence';
import type { ActionResult } from './workspaces';

/**
 * Staff apply an install licence token (ADR OPS-028): `guardWrite()` (no
 * read-only viewers), the input checked here (`parseLicenceApply`), then the
 * Rust server verifies the signature and dates and stores it, and writes the
 * audit entry with the admin's identity. The server's own message comes back
 * on failure: a bad signature, an unknown key, a licence that is not valid yet,
 * or a licence that is set by the environment and cannot be changed here.
 */
export async function applyLicence(token: unknown, reason: unknown): Promise<ActionResult<LicenceStatus>> {
  const guard = await guardWrite();
  if (!guard.ok) return { ok: false, error: guard.error };

  const input = parseLicenceApply({ token, reason });
  if (!input.ok) return { ok: false, error: input.error };

  const result = await applyLicenceToken(guard.identity, input.data);
  if (!result.ok) {
    return { ok: false, error: result.code === 'NOT_CONFIGURED' ? adminCopy().licence.notConfigured : result.error };
  }
  return { ok: true, data: result.data };
}
