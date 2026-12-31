import type { createBoardsApi } from '@weldsuite/app-api-client/domains/boards';
import type { BoardSummary, ListBoardsQuery } from '@weldsuite/app-api-client/schemas/boards';
import type { BoardCreateOptions, BoardDirectory, BoardListOptions, BoardMeta } from './board-store';

type BoardsApi = ReturnType<typeof createBoardsApi>;

/** The home page shows recent boards; older ones are found in WeldDrive. */
const LIST_LIMIT = 100;
/** The most the API gives at a time, for reading every board. */
const PAGE_LIMIT = 200;

/** Boards in board-api (each one a WeldDrive file). */
export class ApiBoardDirectory implements BoardDirectory {
  constructor(private readonly api: BoardsApi) {}

  async list(options: BoardListOptions = {}): Promise<BoardMeta[]> {
    const query: ListBoardsQuery = {
      ...(options.projectId ? { projectId: options.projectId } : {}),
      ...(options.templates ? { templates: 'true' as const } : {}),
      ...(options.projects ? { projects: 'true' as const } : {}),
    };
    if (!options.every) return (await this.api.list({ ...query, limit: LIST_LIMIT })).data.map(toMeta);
    // By id: one made or changed while the pages are read moves the others along, onto the next page again.
    const all = new Map<string, BoardMeta>();
    let cursor: string | undefined;
    do {
      const { data, pagination } = await this.api.list({ ...query, limit: PAGE_LIMIT, cursor });
      for (const board of data) all.set(board.id, toMeta(board));
      cursor = pagination.hasMore ? (pagination.cursor ?? undefined) : undefined;
    } while (cursor);
    return [...all.values()];
  }

  async create(name: string, options: BoardCreateOptions = {}): Promise<BoardMeta> {
    const { data } = await this.api.create({
      name,
      ...(options.snapshot ? { snapshot: options.snapshot } : {}),
      ...(options.projectId ? { projectId: options.projectId } : {}),
      ...(options.fromBoardId ? { fromBoardId: options.fromBoardId } : {}),
      ...(options.folderId ? { folderId: options.folderId } : {}),
    });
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

export function toMeta(board: BoardSummary): BoardMeta {
  return {
    id: board.id,
    name: board.name,
    createdAt: Date.parse(board.createdAt),
    updatedAt: Date.parse(board.updatedAt),
    canEdit: board.canEdit,
    projectId: board.projectId,
    templateCategory: board.templateCategory,
    legacy: board.legacy,
    role: board.role,
    fileId: board.fileId,
    folderId: board.folderId,
  };
}
