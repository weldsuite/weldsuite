/**
 * WeldPhotos domain client: `/api/photos` (rust/modules/photos).
 *
 * The original goes up through the storage API (folder `photos`) before
 * `create`; the small pictures follow with `putPicture`.
 */

import type { ClientApi, DataResponse, ListResponse } from '../types';
import { buildQueryString } from '../types';
import type {
  CreateAlbumInput,
  CreatePhotoInput,
  KnownPhoto,
  ListPhotosQuery,
  Photo,
  PhotoAlbum,
  PhotoFilter,
  PhotoMonth,
  PhotoPictureSize,
  UpdateAlbumInput,
  UpdatePhotoInput,
} from '../schemas/photos';

const base = '/photos';
const albums = `${base}/albums`;

/** The photos a request changed: those of `ids` the caller may change. */
type Changed = DataResponse<{ ids: string[] }>;

export function createPhotosApi(api: ClientApi) {
  const one = (id: string) => `${base}/${encodeURIComponent(id)}`;
  const album = (id: string) => `${albums}/${encodeURIComponent(id)}`;
  return {
    list(query: ListPhotosQuery = {}): Promise<Pick<ListResponse<Photo>, 'data'> & { pagination: { hasMore: boolean; cursor: string | null } }> {
      return api.get(`${base}${buildQueryString({ ...query })}`);
    },
    months(filter: PhotoFilter = {}): Promise<DataResponse<PhotoMonth[]>> {
      return api.get(`${base}/months${buildQueryString({ ...filter })}`);
    },
    get(id: string): Promise<DataResponse<Photo>> {
      return api.get(one(id));
    },
    known(fingerprints: string[]): Promise<DataResponse<KnownPhoto[]>> {
      return api.post(`${base}/known`, { fingerprints });
    },
    create(input: CreatePhotoInput): Promise<DataResponse<Photo>> {
      return api.post(base, input);
    },
    putPicture(id: string, size: PhotoPictureSize, picture: Blob): Promise<DataResponse<{ url: string }>> {
      return api.postBinary(`${one(id)}/picture/${size}`, picture, picture.type);
    },
    update(id: string, input: UpdatePhotoInput): Promise<DataResponse<Photo>> {
      return api.patch(one(id), input);
    },
    favorite(ids: string[], favorite: boolean): Promise<Changed> {
      return api.post(`${base}/favorite`, { ids, favorite });
    },
    trash(ids: string[]): Promise<Changed> {
      return api.post(`${base}/trash`, { ids });
    },
    restore(ids: string[]): Promise<Changed> {
      return api.post(`${base}/restore`, { ids });
    },
    /** Deletes photos in the trash for good. */
    purge(ids: string[]): Promise<Changed> {
      return api.post(`${base}/purge`, { ids });
    },
    albums(): Promise<DataResponse<PhotoAlbum[]>> {
      return api.get(albums);
    },
    album(id: string): Promise<DataResponse<PhotoAlbum>> {
      return api.get(album(id));
    },
    createAlbum(input: CreateAlbumInput): Promise<DataResponse<PhotoAlbum>> {
      return api.post(albums, input);
    },
    updateAlbum(id: string, input: UpdateAlbumInput): Promise<DataResponse<PhotoAlbum>> {
      return api.patch(album(id), input);
    },
    /** Deletes the album, not the photos in it. */
    removeAlbum(id: string): Promise<void> {
      return api.delete(album(id));
    },
    addToAlbum(id: string, ids: string[]): Promise<Changed> {
      return api.post(`${album(id)}/add`, { ids });
    },
    removeFromAlbum(id: string, ids: string[]): Promise<Changed> {
      return api.post(`${album(id)}/remove`, { ids });
    },
  };
}
