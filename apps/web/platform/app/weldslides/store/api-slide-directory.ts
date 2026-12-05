import type { createPresentationsApi } from '@weldsuite/app-api-client/domains/presentations';
import type { PresentationSnapshotLike, PresentationSummary } from '@weldsuite/app-api-client/schemas/presentations';
import type { DeckDirectory, DeckMeta, NewDeckInput } from './slide-store';

type PresentationsApi = ReturnType<typeof createPresentationsApi>;

/** The home page shows recent decks; older ones are found in WeldDrive. */
const LIST_LIMIT = 100;

/** Decks in the slides module (each one a WeldDrive file). */
export class ApiSlideDirectory implements DeckDirectory {
  constructor(private readonly api: PresentationsApi) {}

  async list(): Promise<DeckMeta[]> {
    const { data } = await this.api.list({ limit: LIST_LIMIT });
    return data.map(toMeta);
  }

  async create({ name, snapshot, width, height }: NewDeckInput): Promise<DeckMeta> {
    const { data } = await this.api.create({
      name,
      ...(snapshot ? { snapshot: snapshot as unknown as PresentationSnapshotLike } : {}),
      ...(!snapshot && width && height ? { width, height } : {}),
    });
    return toMeta(data);
  }

  /** A copy of a workspace template deck, as a new deck. */
  async fromTemplate(name: string, templateId: string): Promise<DeckMeta> {
    const { data } = await this.api.create({ name, fromPresentationId: templateId });
    return toMeta(data);
  }

  async rename(id: string, name: string): Promise<void> {
    await this.api.update(id, { name });
  }

  async remove(id: string): Promise<void> {
    await this.api.remove(id);
  }
}

export function toMeta(deck: PresentationSummary): DeckMeta {
  return {
    id: deck.id,
    name: deck.name,
    createdAt: Date.parse(deck.createdAt),
    updatedAt: Date.parse(deck.updatedAt),
    canEdit: deck.canEdit,
    fileId: deck.fileId,
    isTemplate: deck.isTemplate,
    hasThumbnail: deck.hasThumbnail,
    publication: deck.publication,
    role: deck.role,
    createdById: deck.createdById,
    templateCategory: deck.templateCategory,
  };
}
