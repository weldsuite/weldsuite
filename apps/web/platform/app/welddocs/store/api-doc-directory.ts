import type { createDocsApi } from '@weldsuite/app-api-client/domains/docs';
import type { DocSummary } from '@weldsuite/app-api-client/schemas/docs';
import type { DocDirectory, DocMeta, NewDoc } from './doc-store';

type DocsApi = ReturnType<typeof createDocsApi>;

/** The home page shows recent documents; older ones are found in WeldDrive. */
const LIST_LIMIT = 100;
/** The most one request gives, for a page that needs every document. */
const PAGE_LIMIT = 200;

/** Documents in docs-api (each one a WeldDrive file). */
export class ApiDocDirectory implements DocDirectory {
  constructor(private readonly api: DocsApi) {}

  async list({ every = false }: { every?: boolean } = {}): Promise<DocMeta[]> {
    // By id: a document made while the pages load moves the last one of a page to the next.
    const docs = new Map<string, DocMeta>();
    let cursor: string | undefined;
    do {
      const { data, pagination } = await this.api.list({ limit: every ? PAGE_LIMIT : LIST_LIMIT, cursor });
      for (const doc of data) docs.set(doc.id, toMeta(doc));
      cursor = every && pagination.hasMore ? (pagination.cursor ?? undefined) : undefined;
    } while (cursor);
    return [...docs.values()];
  }

  async create(doc: NewDoc): Promise<DocMeta> {
    const { data } = await this.api.create(doc);
    return toMeta(data);
  }

  async rename(id: string, name: string): Promise<void> {
    await this.api.update(id, { name });
  }

  async move(id: string, folderId: string | null): Promise<void> {
    await this.api.update(id, { folderId });
  }

  async remove(id: string): Promise<void> {
    await this.api.remove(id);
  }
}

export function toMeta(doc: DocSummary): DocMeta {
  return {
    id: doc.id,
    name: doc.name,
    createdAt: Date.parse(doc.createdAt),
    updatedAt: Date.parse(doc.updatedAt),
    canEdit: doc.canEdit,
    role: doc.role,
    fileId: doc.fileId,
    folderId: doc.folderId,
  };
}
