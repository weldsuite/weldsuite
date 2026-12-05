import type { PresentationSnapshot } from '@weldsuite/slides-engine';

export interface DeckMeta {
  id: string;
  name: string;
  createdAt: number;
  updatedAt: number;
  /** The caller may rename, delete and edit it. */
  canEdit: boolean;
  /** The deck's WeldDrive file (absent in the browser-only preview). */
  fileId?: string;
  isTemplate?: boolean;
  hasThumbnail?: boolean;
  publication?: 'workspace' | 'public' | null;
  role?: 'owner' | 'editor' | 'viewer';
  createdById?: string | null;
  templateCategory?: string | null;
}

export interface NewDeckInput {
  name: string;
  snapshot?: PresentationSnapshot;
  width?: number;
  height?: number;
}

/** Where the list of decks comes from (the browser in the preview, the slides module in a workspace). */
export interface DeckDirectory {
  list(): Promise<DeckMeta[]>;
  create(input: NewDeckInput): Promise<DeckMeta>;
  rename(id: string, name: string): Promise<void>;
  remove(id: string): Promise<void>;
}

const META = 'meta';
const SNAPSHOTS = 'snapshots';

/** IndexedDB, one database per workspace: decks with their content. */
export class LocalSlideStore implements DeckDirectory {
  private db: Promise<IDBDatabase> | null = null;

  constructor(private readonly workspaceId: string) {}

  private open(): Promise<IDBDatabase> {
    this.db ??= new Promise((resolve, reject) => {
      const req = indexedDB.open(`weldslides:${this.workspaceId}`, 1);
      req.onupgradeneeded = () => {
        req.result.createObjectStore(META, { keyPath: 'id' });
        req.result.createObjectStore(SNAPSHOTS);
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error ?? new Error('IndexedDB unavailable'));
    });
    return this.db;
  }

  async list(): Promise<DeckMeta[]> {
    const db = await this.open();
    const all = await new Promise<DeckMeta[]>((resolve, reject) => {
      const tx = db.transaction([META], 'readonly');
      const req = tx.objectStore(META).getAll() as IDBRequest<DeckMeta[]>;
      tx.oncomplete = () => resolve(req.result);
      rejectOnFailure(tx, reject);
    });
    return all.map((meta) => ({ ...meta, canEdit: true })).sort((a, b) => b.updatedAt - a.updatedAt);
  }

  async create({ name, snapshot }: NewDeckInput): Promise<DeckMeta> {
    const now = Date.now();
    const meta: DeckMeta = { id: newLocalId(), name, createdAt: now, updatedAt: now, canEdit: true };
    const db = await this.open();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction([META, SNAPSHOTS], 'readwrite');
      tx.objectStore(META).put(meta);
      if (snapshot) tx.objectStore(SNAPSHOTS).put(snapshot, meta.id);
      tx.oncomplete = () => resolve();
      rejectOnFailure(tx, reject);
    });
    return meta;
  }

  async load(id: string): Promise<{ meta: DeckMeta; snapshot: PresentationSnapshot | null } | null> {
    const db = await this.open();
    return new Promise((resolve, reject) => {
      const tx = db.transaction([META, SNAPSHOTS], 'readonly');
      const metaReq = tx.objectStore(META).get(id) as IDBRequest<DeckMeta | undefined>;
      const snapReq = tx.objectStore(SNAPSHOTS).get(id) as IDBRequest<PresentationSnapshot | undefined>;
      tx.oncomplete = () => resolve(metaReq.result ? { meta: { ...metaReq.result, canEdit: true }, snapshot: snapReq.result ?? null } : null);
      rejectOnFailure(tx, reject);
    });
  }

  async save(id: string, snapshot: PresentationSnapshot): Promise<void> {
    await this.update(id, (meta) => ({ ...meta, updatedAt: Date.now() }), snapshot);
  }

  async rename(id: string, name: string): Promise<void> {
    await this.update(id, (meta) => ({ ...meta, name, updatedAt: Date.now() }));
  }

  private async update(id: string, change: (meta: DeckMeta) => DeckMeta, snapshot?: PresentationSnapshot): Promise<void> {
    const db = await this.open();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction([META, SNAPSHOTS], 'readwrite');
      const metas = tx.objectStore(META);
      const get = metas.get(id) as IDBRequest<DeckMeta | undefined>;
      get.onsuccess = () => {
        if (get.result) metas.put(change(get.result));
      };
      if (snapshot) tx.objectStore(SNAPSHOTS).put(snapshot, id);
      tx.oncomplete = () => resolve();
      rejectOnFailure(tx, reject);
    });
  }

  async remove(id: string): Promise<void> {
    const db = await this.open();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction([META, SNAPSHOTS], 'readwrite');
      tx.objectStore(META).delete(id);
      tx.objectStore(SNAPSHOTS).delete(id);
      tx.oncomplete = () => resolve();
      rejectOnFailure(tx, reject);
    });
  }
}

/** Rejects when the transaction fails: an error event, or an abort (a failed commit, quota exceeded). */
function rejectOnFailure(tx: IDBTransaction, reject: (reason: Error) => void): void {
  tx.onerror = () => reject(tx.error ?? new Error('IndexedDB transaction failed'));
  tx.onabort = () => reject(tx.error ?? new Error('IndexedDB transaction aborted'));
}

function newLocalId(): string {
  const bytes = new Uint8Array(10);
  crypto.getRandomValues(bytes);
  return Array.from(bytes, (b) => b.toString(36).padStart(2, '0')).join('').slice(0, 16);
}
