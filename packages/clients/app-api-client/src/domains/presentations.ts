/**
 * App-API WeldSlides domain client: `/api/presentations/*` (rust/modules/slides).
 *
 * Deck records, the room's live snapshot, versions, publishing, shows and AI.
 * Content goes over the deck's room socket, opened with the ticket
 * `session()` returns.
 */

import type { ClientApi, DataResponse, ListResponse } from '../types';
import { buildQueryString } from '../types';
import type {
  BrandKit,
  BrandKitInput,
  CreatePresentationInput,
  CreatePresentationVersionInput,
  GeneratePresentationInput,
  ListPresentationVersionsQuery,
  ListPresentationsQuery,
  PresentationAiInput,
  PresentationAiResult,
  PresentationRestoreResult,
  PresentationSession,
  PresentationSnapshotLike,
  PresentationSnapshotResponse,
  PresentationSummary,
  PresentationVersion,
  Publication,
  PublishedDeckResponse,
  PutPublicationInput,
  Show,
  ShowResults,
  StartShowInput,
  UpdatePresentationInput,
  UpdatePresentationVersionInput,
  UpdateShowInput,
} from '../schemas/presentations';

const base = '/presentations';

export function createPresentationsApi(api: ClientApi) {
  return {
    list(params: ListPresentationsQuery = {}): Promise<ListResponse<PresentationSummary>> {
      return api.get(`${base}${buildQueryString(params)}`);
    },
    get(id: string): Promise<DataResponse<PresentationSummary>> {
      return api.get(`${base}/${id}`);
    },
    /** Creates a deck: one title slide, an imported snapshot, or a copy of a template. */
    create(input: CreatePresentationInput = {}): Promise<DataResponse<PresentationSummary>> {
      return api.post(base, input);
    },
    update(id: string, input: UpdatePresentationInput): Promise<DataResponse<PresentationSummary>> {
      return api.patch(`${base}/${id}`, input);
    },
    /** Moves the deck to the WeldDrive trash. */
    remove(id: string): Promise<void> {
      return api.delete(`${base}/${id}`);
    },
    session(id: string): Promise<DataResponse<PresentationSession>> {
      return api.post(`${base}/${id}/session`, {});
    },
    /** The deck as the room holds it now. */
    snapshot<Snapshot = PresentationSnapshotLike>(id: string): Promise<DataResponse<PresentationSnapshotResponse<Snapshot>>> {
      return api.get(`${base}/${id}/snapshot`);
    },
    /** Path of the first slide's SVG thumbnail, for an authenticated fetch. */
    thumbnailPath(id: string): string {
      return `${base}/${id}/thumbnail`;
    },

    // ---- Version history ----

    versions(id: string, params: ListPresentationVersionsQuery = {}): Promise<ListResponse<PresentationVersion>> {
      return api.get(`${base}/${id}/versions${buildQueryString(params)}`);
    },
    createVersion(id: string, input: CreatePresentationVersionInput): Promise<DataResponse<PresentationVersion>> {
      return api.post(`${base}/${id}/versions`, input);
    },
    renameVersion(id: string, versionId: string, input: UpdatePresentationVersionInput): Promise<DataResponse<PresentationVersion>> {
      return api.patch(`${base}/${id}/versions/${versionId}`, input);
    },
    versionSnapshot<Snapshot = PresentationSnapshotLike>(id: string, versionId: string): Promise<DataResponse<PresentationSnapshotResponse<Snapshot>>> {
      return api.get(`${base}/${id}/versions/${versionId}/snapshot`);
    },
    restoreVersion(id: string, versionId: string): Promise<DataResponse<PresentationRestoreResult>> {
      return api.post(`${base}/${id}/versions/${versionId}/restore`, {});
    },

    // ---- Publishing ----

    publication(id: string): Promise<DataResponse<Publication | null>> {
      return api.get(`${base}/${id}/publication`);
    },
    publish(id: string, input: PutPublicationInput): Promise<DataResponse<Publication>> {
      return api.put(`${base}/${id}/publication`, input);
    },
    unpublish(id: string): Promise<void> {
      return api.delete(`${base}/${id}/publication`);
    },
    /** The published deck, for any member while the deck is published, without Drive access to it. */
    publicationDeck<Snapshot = PresentationSnapshotLike>(id: string): Promise<DataResponse<PublishedDeckResponse<Snapshot>>> {
      return api.get(`${base}/${id}/publication/deck`);
    },
    /** Path of a file the published deck shows, for an authenticated fetch. */
    publicationMediaPath(id: string, fileId: string): string {
      return `${base}/${id}/publication/media/${encodeURIComponent(fileId)}`;
    },

    // ---- Shows ----

    startShow(id: string, input: StartShowInput): Promise<DataResponse<Show>> {
      return api.post(`${base}/${id}/shows`, input);
    },
    shows(id: string): Promise<ListResponse<Show>> {
      return api.get(`${base}/${id}/shows`);
    },
    show(showId: string): Promise<DataResponse<Show>> {
      return api.get(`${base}/shows/${showId}`);
    },
    updateShow(showId: string, input: UpdateShowInput): Promise<DataResponse<Show>> {
      return api.patch(`${base}/shows/${showId}`, input);
    },
    showResults(showId: string): Promise<DataResponse<ShowResults>> {
      return api.get(`${base}/shows/${showId}/responses`);
    },

    // ---- AI ----

    generate(input: GeneratePresentationInput): Promise<DataResponse<PresentationSummary>> {
      return api.post(`${base}/generate`, input);
    },
    ai(id: string, input: PresentationAiInput): Promise<DataResponse<PresentationAiResult>> {
      return api.post(`${base}/${id}/ai`, input);
    },
  };
}

/** `/api/brand-kit` (core-platform): the workspace brand kit decks use as a theme. */
export function createBrandKitApi(api: ClientApi) {
  return {
    get(): Promise<DataResponse<BrandKit | null>> {
      return api.get('/brand-kit');
    },
    put(input: BrandKitInput): Promise<DataResponse<BrandKit>> {
      return api.put('/brand-kit', input);
    },
    remove(): Promise<void> {
      return api.delete('/brand-kit');
    },
  };
}
