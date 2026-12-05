import type { AddressInfo } from 'node:net';
import { gunzipSync } from 'node:zlib';
import { afterEach, describe, expect, it } from 'vitest';
import {
  insertElements,
  outline,
  setStoryText,
  slidesAdapter,
  textStoryId,
  type CommentNode,
  type Op,
  type OutlineSlide,
  type Presentation,
  type PresentationSnapshot,
} from '@weldsuite/slides-engine';
import { createCollabApp } from '../src/app';
import { MemoryObjectStore } from '../src/runtime/objects';
import type { CollabServer } from '../src/server';
import { connect, type TestClient } from './client';

const WS = 'ws_test';
const DECK = 'prs_1';
const FOLDER = `workspaces/${WS}/presentations/${DECK}/`;
const KEY = `${FOLDER}presentation.json.gz`;
const NAME = `${WS}:${DECK}`;
const SECRET = 'collab-secret';
const META = { workspaceId: WS, presentationId: DECK, snapshotKey: KEY };

type SlideClient = TestClient<Presentation, Op>;
const running: CollabServer[] = [];
const clients: SlideClient[] = [];

afterEach(async () => {
  await Promise.all(clients.splice(0).map((c) => c.close()));
  await Promise.all(running.splice(0).map((s) => s.close()));
});

async function start(store: MemoryObjectStore): Promise<string> {
  const app = createCollabApp({ privateStore: store, database: {}, secret: SECRET, sweepMs: 3_600_000 });
  running.push(app);
  await new Promise<void>((resolve) => app.server.listen(0, '127.0.0.1', resolve));
  return `127.0.0.1:${(app.server.address() as AddressInfo).port}`;
}

async function rpc(base: string, binding: string, name: string, method: string, args: unknown[]): Promise<unknown> {
  const res = await fetch(`http://${base}/rpc`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'x-internal-secret': SECRET },
    body: JSON.stringify({ binding, name, method, args }),
  });
  const body = (await res.json()) as { result?: unknown; error?: string };
  if (res.status !== 200) throw new Error(`${method}: ${res.status} ${body.error}`);
  return body.result;
}

/** What POST /api/presentations writes before any room opens: the engine's first checkpoint. */
async function createDeck(base: string, store: MemoryObjectStore): Promise<void> {
  const made = (await rpc(base, 'SLIDE_ENGINE', '', 'newPresentation', [null, { width: 960, height: 540 }])) as { ok: boolean; checkpoint: { $bytes: string } };
  expect(made.ok).toBe(true);
  await store.put(KEY, new Uint8Array(Buffer.from(made.checkpoint.$bytes, 'base64')), { contentType: 'application/gzip' });
}

async function join(base: string, userId: string, canEdit = true, canComment = false): Promise<SlideClient> {
  const ticket = (await rpc(base, 'SLIDE_ROOM', NAME, 'admit', [{ ...META, userId, name: userId, picture: null, color: '#2563eb', canEdit, canComment }])) as string;
  const client = await connect<Presentation, Op>(`ws://${base}/api/presentations/connect?ticket=${ticket}`, slidesAdapter() as never, {
    'x-internal-secret': SECRET,
  });
  clients.push(client);
  return client;
}

const deck = (c: SlideClient): Presentation => c.client.state!;
const has = (c: SlideClient, id: string) => !!c.client.state?.node(id);
const settled = (c: SlideClient) => !c.client.hasPending;
const storedRevision = (store: MemoryObjectStore) => {
  const object = store.objects.get(KEY);
  return object ? (JSON.parse(gunzipSync(object.bytes).toString()) as { revision: number }).revision : -1;
};

describe('collab-rooms: PresentationRoom on Node', () => {
  it('lets two people edit one deck, takes server writes and checkpoints with a thumbnail', async () => {
    const store = new MemoryObjectStore();
    const base = await start(store);
    await createDeck(base, store);

    const alice = await join(base, 'user_alice');
    const bob = await join(base, 'user_bob');
    const slide = deck(alice).slides()[0]!.id;
    expect(deck(alice).props).toMatchObject({ width: 960, height: 540 });

    const added = insertElements(deck(alice), slide, [{ type: 'shape', x: 40, y: 40, w: 300, h: 50, textBox: true, text: { text: 'From Alice\n' } }]);
    const boxId = added.ids[0]!;
    alice.client.apply(added.op);
    await alice.until(() => settled(alice));
    await bob.until(() => has(bob, boxId));

    const title = deck(bob)
      .elements(slide)
      .find((e) => e.placeholder?.type === 'ctrTitle')!;
    bob.client.apply(setStoryText(deck(bob), textStoryId(title.id), 'Launch plan'));
    await alice.until(() => settled(bob) && alice.client.revision === 2);
    expect(outline(deck(alice))[0]!.title).toBe('Launch plan');

    // Every committed op is in the room's storage before its ack left.
    expect((await store.list(`collab-rooms/SLIDE_ROOM/`)).filter((k) => k.includes('op%3A'))).toHaveLength(2);

    // A server write (AI, an agent, a deck spec): built on the live snapshot, sent to everyone.
    const live = (await rpc(base, 'SLIDE_ROOM', NAME, 'snapshot', [META])) as { revision: number; json: string };
    expect(live.revision).toBe(2);
    const spec = JSON.stringify({ slides: [{ title: 'Next steps', bullets: ['Ship it'] }] });
    const placed = (await rpc(base, 'SLIDE_ENGINE', '', 'specOps', [live.json, spec, null])) as { ok: boolean; op: Op; slides: string[] };
    expect(placed.ok).toBe(true);
    const written = (await rpc(base, 'SLIDE_ROOM', NAME, 'applyOps', [META, placed.op, 'user_alice'])) as { committed: boolean; revision: number };
    expect(written).toMatchObject({ committed: true, revision: 3 });
    await bob.until(() => has(bob, placed.slides[0]!));

    // What the REST routes read: the snapshot, its SVG, outline and text.
    const after = (await rpc(base, 'SLIDE_ROOM', NAME, 'snapshot', [META])) as { revision: number; json: string };
    expect((JSON.parse(after.json) as PresentationSnapshot).nodes.filter((n) => n.kind === 'slide')).toHaveLength(2);
    const drawn = (await rpc(base, 'SLIDE_ENGINE', '', 'render', [after.json, 0, 480])) as { svg: string };
    expect(drawn.svg).toContain('Launch plan');
    const lines = (await rpc(base, 'SLIDE_ENGINE', '', 'outline', [after.json])) as OutlineSlide[];
    expect(lines.map((s) => s.title)).toEqual(['Launch plan', 'Next steps']);
    expect(await rpc(base, 'SLIDE_ROOM', NAME, 'plainText', [META])).toContain('Ship it');

    // When the last person leaves, the room checkpoints to the deck's key, with a thumbnail next to it.
    await alice.close();
    await bob.close();
    await alice.until(() => storedRevision(store) === 3 && store.objects.has(`${FOLDER}thumbnail.svg`));
    expect(new TextDecoder().decode(store.objects.get(`${FOLDER}thumbnail.svg`)!.bytes)).toContain('Launch plan');
  });

  it("refuses a viewer's edits, lets a commenter pin only, and refuses a spent ticket", async () => {
    const store = new MemoryObjectStore();
    const base = await start(store);
    await createDeck(base, store);

    const viewer = await join(base, 'user_viewer', false);
    const slide = deck(viewer).slides()[0]!.id;
    viewer.client.apply({ type: 'set', id: slide, patch: { hidden: true } });
    await viewer.until(() => settled(viewer));
    expect(deck(viewer).get(slide, 'slide')?.hidden).toBeFalsy();

    const commenter = await join(base, 'user_carl', false, true);
    const pin: CommentNode = { id: 'pin_1', kind: 'comment', slide, x: 10, y: 10, thread: 'thr_1', createdBy: 'user_carl' };
    commenter.client.apply({ type: 'create', nodes: [pin] });
    await commenter.until(() => settled(commenter));
    expect(has(commenter, 'pin_1')).toBe(true);
    commenter.client.apply({ type: 'set', id: slide, patch: { hidden: true } });
    await commenter.until(() => settled(commenter));
    expect(deck(commenter).get(slide, 'slide')?.hidden).toBeFalsy();
    await viewer.until(() => has(viewer, 'pin_1'));

    const ticket = (await rpc(base, 'SLIDE_ROOM', NAME, 'admit', [{ ...META, userId: 'u', name: 'u', picture: null, color: '#000', canEdit: true, canComment: false }])) as string;
    const url = `ws://${base}/api/presentations/connect?ticket=${ticket}`;
    const first = await connect<Presentation, Op>(url, slidesAdapter() as never, { 'x-internal-secret': SECRET });
    clients.push(first);
    await expect(connect<Presentation, Op>(url, slidesAdapter() as never, { 'x-internal-secret': SECRET })).rejects.toThrow('401');
  });

  it('makes decks from a spec and copies them through the engine', async () => {
    const store = new MemoryObjectStore();
    const base = await start(store);
    const made = (await rpc(base, 'SLIDE_ENGINE', '', 'fromSpec', [JSON.stringify({ title: 'Q3', slides: [{ layout: 'title', title: 'Q3' }, { title: 'Wins' }] }), null])) as {
      ok: boolean;
      slides: number;
      title: string;
      checkpoint: { $bytes: string };
    };
    expect(made).toMatchObject({ ok: true, slides: 2, title: 'Q3' });
    const stored = JSON.parse(gunzipSync(Buffer.from(made.checkpoint.$bytes, 'base64')).toString()) as { revision: number; presentation: PresentationSnapshot };
    expect(stored.revision).toBe(0);
    const copied = (await rpc(base, 'SLIDE_ENGINE', '', 'copyPresentation', [JSON.stringify(stored.presentation)])) as { ok: boolean };
    expect(copied.ok).toBe(true);
    expect(await rpc(base, 'SLIDE_ENGINE', '', 'newPresentation', ['{"nope":1}', null])).toEqual({ ok: false, reason: 'invalid_snapshot' });
  });
});
