/**
 * App-API workspace export domain client: `/api/workspace-exports`.
 *
 * Owner-only (anyone else gets 403 `FORBIDDEN`). Starting an export and asking
 * for a download link are sensitive: the shared client answers a step-up 403
 * (`REVERIFICATION_REQUIRED` / `MFA_REQUIRED`) by asking the user to confirm and
 * sending the request again. See `../schemas/workspace-exports.ts`.
 */

import type { ClientApi, DataResponse } from '../types';
import type { WorkspaceExport, WorkspaceExportDownload } from '../schemas/workspace-exports';

export function createWorkspaceExportsApi(api: ClientApi) {
  return {
    /** Newest first, at most 20. */
    list(): Promise<DataResponse<WorkspaceExport[]>> {
      return api.get<DataResponse<WorkspaceExport[]>>('/workspace-exports');
    },

    /** Start an export (status `pending`). 409 `CONFLICT` while one is pending or running. */
    create(): Promise<DataResponse<WorkspaceExport>> {
      return api.post<DataResponse<WorkspaceExport>>('/workspace-exports', {});
    },

    /**
     * A link to stream the ZIP, valid about 15 minutes. `path` is relative to
     * the API origin. 409 when the export is not ready, 410 when it expired.
     */
    download(id: string): Promise<DataResponse<WorkspaceExportDownload>> {
      return api.post<DataResponse<WorkspaceExportDownload>>(`/workspace-exports/${encodeURIComponent(id)}/download`, {});
    },

    remove(id: string): Promise<void> {
      return api.delete<void>(`/workspace-exports/${encodeURIComponent(id)}`);
    },
  };
}
