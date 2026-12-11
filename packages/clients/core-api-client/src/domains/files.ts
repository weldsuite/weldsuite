/**
 * Files API factory (app-api).
 */

import { buildQueryString } from '../types';
import type { ClientApi, DataResponse } from '../types';
import type {
  ListFilesQuery,
  CreateFileInput,
  UpdateDriveFileInput,
  MoveFileInput,
  DriveFile,
  FilesListResponse,
} from '../schemas/files';
import type { DriveItemSharing, ShareDriveItemInput } from '../schemas/drive-shares';
import type { DrivePublicLink, DrivePublicLinkState, SaveDrivePublicLinkInput } from '../schemas/drive-links';

export function createFilesApi(api: ClientApi) {
  return {
    /** `folderId: ''` lists only the files outside any folder (the top of My Drive). */
    list(params: ListFilesQuery = {}): Promise<FilesListResponse> {
      let qs = buildQueryString(params as Record<string, unknown>);
      // buildQueryString drops empty values; an empty folderId means "top level".
      if (params.folderId === '') qs += qs ? '&folderId=' : '?folderId=';
      return api.get<FilesListResponse>(`/files${qs}`);
    },
    get(id: string): Promise<DataResponse<DriveFile>> {
      return api.get<DataResponse<DriveFile>>(`/files/${id}`);
    },
    create(input: CreateFileInput): Promise<DataResponse<DriveFile>> {
      return api.post<DataResponse<DriveFile>>('/files', input);
    },
    update(id: string, input: UpdateDriveFileInput): Promise<DataResponse<DriveFile>> {
      return api.patch<DataResponse<DriveFile>>(`/files/${id}`, input);
    },
    delete(id: string): Promise<DataResponse<{ deleted: boolean }>> {
      return api.delete<DataResponse<{ deleted: boolean }>>(`/files/${id}`);
    },
    star(id: string): Promise<DataResponse<{ isStarred: boolean }>> {
      return api.post<DataResponse<{ isStarred: boolean }>>(`/files/${id}/star`);
    },
    move(id: string, input: MoveFileInput): Promise<DataResponse<{ moved: boolean; folderId: string | null }>> {
      return api.post<DataResponse<{ moved: boolean; folderId: string | null }>>(
        `/files/${id}/move`,
        input,
      );
    },
    /** Who the file is open to: its owner, general access and the people it is shared with. */
    sharing(id: string): Promise<DataResponse<DriveItemSharing>> {
      return api.get<DataResponse<DriveItemSharing>>(`/files/${id}/shares`);
    },
    /** Share the file with a teammate, or change the role they have. */
    share(id: string, userId: string, input: ShareDriveItemInput): Promise<DataResponse<DriveItemSharing>> {
      return api.put<DataResponse<DriveItemSharing>>(`/files/${id}/shares/${encodeURIComponent(userId)}`, input);
    },
    /** Stop sharing the file with a teammate (or, for yourself, leave it). */
    unshare(id: string, userId: string): Promise<DataResponse<DriveItemSharing | null>> {
      return api.delete<DataResponse<DriveItemSharing | null>>(`/files/${id}/shares/${encodeURIComponent(userId)}`);
    },
    /** The file's public link (or null), and whether the workspace allows one. Owners and editors only. */
    publicLink(id: string): Promise<DataResponse<DrivePublicLinkState>> {
      return api.get<DataResponse<DrivePublicLinkState>>(`/files/${id}/public-link`);
    },
    /** Create the file's public link, or change its password, expiry or download switch. */
    savePublicLink(id: string, input: SaveDrivePublicLinkInput): Promise<DataResponse<DrivePublicLink>> {
      return api.put<DataResponse<DrivePublicLink>>(`/files/${id}/public-link`, input);
    },
    /** Turn the file's public link off: it stops working at once. */
    deletePublicLink(id: string): Promise<void> {
      return api.delete<void>(`/files/${id}/public-link`);
    },
  };
}
