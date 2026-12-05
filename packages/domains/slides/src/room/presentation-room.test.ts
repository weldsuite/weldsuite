import { beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { sql } from 'drizzle-orm';
import { createPgliteDb } from '@weldsuite/db/testing/pglite';
import type { TenantDb as Database } from '@weldsuite/db/lib/any-db';
import { encode, type ClientMessage } from '@weldsuite/collab';
import {
  Presentation,
  insertElements,
  notesStoryId,
  parseDeckSpec,
  presentationFromSpec,
  setStoryText,
  textStoryId,
  type CommentNode,
  type Op,
  type PresentationSnapshot,
  type SlidesPresence,
  type SlidesServerMessage,
} from '@weldsuite/slides-engine';
import { FakeBucket, FakeSocket, fakeObjectState } from '../test-support/fakes';
import { clearSlidesTables, createSlidesTables, insertDeck, insertPublication } from '../test-support/schema';
import { getPresentation, snapshotKeyFor } from '../services/presentations';
import { getVersion, insertVersion, versionKeyFor } from '../services/versions';
import { audienceKeyFor, readAudience } from '../services/publications';
import { rowsOf } from '../services/sql';
import { readSnapshot, readThumbnail, thumbnailKeyFor, writeSnapshot } from './snapshot';
import { PresentationRoom, type Admission, type PresentationRoomEnv as Env } from './presentation-room';

let db: Database;
/** The room as a host runs it, on this test's database. */
class TestRoom extends PresentationRoom {
  protected tenantDb() {
    return Promise.resolve(db);
  }
}

const WORKSPACE = 'ws_room_test';
const DECK = 'prs_room';
const KEY = snapshotKeyFor(WORKSPACE, DECK);

let bucket: FakeBucket;
let state: ReturnType<typeof fakeObjectState>;
let env: Env;
/** The deck the checkpoint starts as. */
let start: PresentationSnapshot;

const meta = () => ({ workspaceId: WORKSPACE, presentationId: DECK, snapshotKey: KEY });

function admission(userId: string, canEdit = true, canComment = false): Admission {
  return { ...meta(), userId, name: userId, picture: null, color: '#2563eb', canEdit, canComment };
}

async function join(room: PresentationRoom, userId: string, canEdit = true, canComment = false): Promise<FakeSocket> {
  const ticket = await room.admit(admission(userId, canEdit, canComment));
  const socket = new FakeSocket();
  expect(await room.accept(socket.asSocket(), ticket.split('.')[1]!)).toBe('ok');
  await send(room, socket, { type: 'hello', revision: null });
  return socket;
}

type Message = ClientMessage<Op, SlidesPresence>;
const send = (room: PresentationRoom, socket: FakeSocket, msg: Message) => room.webSocketMessage(socket.asSocket(), encode(msg));
const ofType = <T extends SlidesServerMessage['type']>(socket: FakeSocket, type: T) =>
  socket.messages().filter((m): m is Extract<SlidesServerMessage, { type: T }> => m.type === type);

let ids = 0;
const makeId = () => `n${(++ids).toString(36).padStart(4, '0')}`;

/** The live deck as the room holds it. */
async function live(room: PresentationRoom): Promise<Presentation> {
  return Presentation.fromSnapshot(JSON.parse((await room.snapshot(meta())).json) as PresentationSnapshot);
}

const firstSlide = () => Presentation.fromSnapshot(start).slides()[0]!.id;

function comment(id: string, by: string, slide: string): CommentNode {
  return { id, kind: 'comment', slide, x: 10, y: 10, thread: `t_${id}`, createdBy: by };
}

async function deckRow() {
  const [row] = rowsOf<{ revision: number; snapshot_revision: number; updated_by_id: string | null; thumbnail_key: string | null }>(
    await db.execute(sql`select revision, snapshot_revision, updated_by_id, thumbnail_key from presentations where id = ${DECK}`),
  );
  return row;
}

beforeAll(async () => {
  db = (await createPgliteDb()).db;
  await createSlidesTables(db);
}, 60_000);

beforeEach(async () => {
  await clearSlidesTables(db);
  await db.execute(sql`delete from files where id = 'fil_room'`);
  bucket = new FakeBucket();
  state = fakeObjectState();
  env = { PRIVATE_STORAGE: bucket.asBinding() } as unknown as Env;
  ids = 0;
  start = presentationFromSpec(
    parseDeckSpec({
      slides: [
        { layout: 'title', title: 'Kickoff', subtitle: 'Project Alpha', notes: 'Say hello' },
        { title: 'Goals', bullets: ['Ship it'] },
      ],
    })!,
    { makeId },
  ).toSnapshot();
  await writeSnapshot(bucket.asBinding(), KEY, { revision: 0, presentation: start });
  await insertDeck(db, { id: DECK, fileId: 'fil_room', name: 'Room test', snapshotKey: KEY, userId: 'alice' });
});

describe('PresentationRoom', () => {
  it('admits each ticket once', async () => {
    const room = new TestRoom(state.ctx, env);
    const ticket = await room.admit(admission('alice'));
    const secret = ticket.split('.')[1]!;
    expect(await room.accept(new FakeSocket().asSocket(), secret)).toBe('ok');
    expect(await room.accept(new FakeSocket().asSocket(), secret)).toBe('invalid');
  });

  it('orders edits between people and checkpoints with a thumbnail when everyone leaves', async () => {
    const room = new TestRoom(state.ctx, env);
    const alice = await join(room, 'alice');
    const bob = await join(room, 'bob');
    expect(ofType(alice, 'welcome')[0]).toMatchObject({ revision: 0, canEdit: true });

    const p = Presentation.fromSnapshot(start);
    const slide = firstSlide();
    const added = insertElements(p, slide, [{ type: 'shape', x: 10, y: 10, w: 200, h: 40, textBox: true, text: { text: 'From Alice\n' } }], {}, makeId);
    await send(room, alice, { type: 'submit', batchId: 'a:1', baseRevision: 0, op: added.op });
    expect(ofType(alice, 'ack')).toEqual([{ type: 'ack', batchId: 'a:1', revision: 1 }]);
    expect(ofType(bob, 'op')[0]).toMatchObject({ revision: 1, batchId: 'a:1' });
    expect(state.storage.alarm).not.toBeNull();

    // Bob changes the title, against the first revision.
    const title = (await live(room)).elements(slide).find((e) => e.placeholder?.type === 'ctrTitle')!;
    await send(room, bob, { type: 'submit', batchId: 'b:1', baseRevision: 1, op: setStoryText(await live(room), textStoryId(title.id), 'Kickoff day') });
    expect(ofType(bob, 'ack').at(-1)).toMatchObject({ revision: 2 });

    await room.webSocketClose(alice.asSocket(), 1000, 'bye');
    await room.webSocketClose(bob.asSocket(), 1000, 'bye');
    const stored = await readSnapshot(bucket.asBinding(), KEY);
    expect(stored?.revision).toBe(2);
    const deck = Presentation.fromSnapshot(stored!.presentation);
    expect(deck.nodes.has(added.ids[0]!)).toBe(true);

    expect(await deckRow()).toMatchObject({ revision: 2, snapshot_revision: 2, updated_by_id: 'bob', thumbnail_key: thumbnailKeyFor(KEY) });
    const svg = await readThumbnail(bucket.asBinding(), KEY);
    expect(svg).toContain('<svg');
    expect(svg).toContain('Kickoff day');
    expect(bucket.types.get(thumbnailKeyFor(KEY))).toBe('image/svg+xml');
    expect((await getPresentation(db, DECK))?.name).toBe('Room test');
  });

  it('rebuilds from checkpoint and log after an eviction', async () => {
    const room = new TestRoom(state.ctx, env);
    const alice = await join(room, 'alice');
    const slide = firstSlide();
    await send(room, alice, { type: 'submit', batchId: 'a:1', baseRevision: 0, op: { type: 'set', id: slide, patch: { hidden: true } } });
    const woken = new TestRoom(state.ctx, env);
    expect((await woken.snapshot(meta())).revision).toBe(1);
    expect((await live(woken)).get(slide, 'slide')?.hidden).toBe(true);
  });

  it('lets a viewer only watch and a commenter only add, move and resolve comment pins', async () => {
    const room = new TestRoom(state.ctx, env);
    const viewer = await join(room, 'vera', false);
    const commenter = await join(room, 'carl', false, true);
    const editor = await join(room, 'alice');
    const slide = firstSlide();

    await send(room, viewer, { type: 'submit', batchId: 'v:1', baseRevision: 0, op: { type: 'create', nodes: [comment('c0', 'vera', slide)] } });
    expect(ofType(viewer, 'reject')).toHaveLength(1);

    await send(room, commenter, { type: 'submit', batchId: 'c:1', baseRevision: 0, op: { type: 'create', nodes: [comment('c1', 'carl', slide)] } });
    expect(ofType(commenter, 'ack')).toEqual([{ type: 'ack', batchId: 'c:1', revision: 1 }]);
    // Not in someone else's name, and nothing but pins.
    await send(room, commenter, { type: 'submit', batchId: 'c:2', baseRevision: 1, op: { type: 'create', nodes: [comment('c9', 'alice', slide)] } });
    await send(room, commenter, { type: 'submit', batchId: 'c:3', baseRevision: 1, op: { type: 'set', id: slide, patch: { hidden: true } } });
    expect(ofType(commenter, 'reject').map((r) => [r.batchId, r.reason])).toEqual([
      ['c:2', 'read-only'],
      ['c:3', 'read-only'],
    ]);
    // Their own pin: move it.
    await send(room, commenter, { type: 'submit', batchId: 'c:4', baseRevision: 1, op: { type: 'set', id: 'c1', patch: { x: 50, y: 60 } } });
    expect(ofType(commenter, 'ack').at(-1)).toMatchObject({ batchId: 'c:4', revision: 2 });

    // Someone else's pin: resolving is fine, moving or deleting is not.
    await send(room, editor, { type: 'submit', batchId: 'a:1', baseRevision: 2, op: { type: 'create', nodes: [comment('c2', 'alice', slide)] } });
    await send(room, commenter, { type: 'submit', batchId: 'c:5', baseRevision: 3, op: { type: 'set', id: 'c2', patch: { resolved: true } } });
    expect(ofType(commenter, 'ack').at(-1)).toMatchObject({ batchId: 'c:5', revision: 4 });
    await send(room, commenter, { type: 'submit', batchId: 'c:6', baseRevision: 4, op: { type: 'set', id: 'c2', patch: { x: 99 } } });
    await send(room, commenter, { type: 'submit', batchId: 'c:7', baseRevision: 4, op: { type: 'delete', ids: ['c2'] } });
    expect(ofType(commenter, 'reject').map((r) => r.batchId)).toEqual(['c:2', 'c:3', 'c:6', 'c:7']);
    await send(room, commenter, { type: 'submit', batchId: 'c:8', baseRevision: 4, op: { type: 'delete', ids: ['c1'] } });
    expect(ofType(commenter, 'ack').at(-1)).toMatchObject({ batchId: 'c:8', revision: 5 });
  });

  it('commits server writes, sends them to everyone and reads the deck as text', async () => {
    const room = new TestRoom(state.ctx, env);
    const alice = await join(room, 'alice');
    const p = await live(room);
    const slide = p.slides()[1]!.id;
    const result = await room.applyOps(meta(), setStoryText(p, notesStoryId(slide), 'Mention the deadline'), 'bob');
    expect(result).toEqual({ revision: 1, committed: true });
    expect(ofType(alice, 'op').at(-1)).toMatchObject({ revision: 1, clientId: 'server:bob' });

    // A node that is already there cannot be created again.
    const refused = await room.applyOps(meta(), { type: 'create', nodes: [p.get(slide, 'slide')!] }, 'bob');
    expect(refused).toMatchObject({ revision: 1, committed: false });
    expect(refused.refused).toBeTruthy();
    const text = await room.plainText(meta());
    expect(text).toContain('Kickoff');
    expect(text).toContain('Notes: Mention the deadline');
  });

  it('saves versions and restores one, telling everyone and keeping the deck as it was', async () => {
    const room = new TestRoom(state.ctx, env);
    const alice = await join(room, 'alice');
    const slide = firstSlide();
    await send(room, alice, { type: 'submit', batchId: 'a:1', baseRevision: 0, op: { type: 'set', id: slide, patch: { section: 'Intro' } } });
    const versionKey = versionKeyFor(KEY, 'prsv_1');
    const saved = await room.saveVersion(meta(), versionKey);
    expect(saved.revision).toBe(1);
    await insertVersion(db, { id: 'prsv_1', presentationId: DECK, revision: 1, name: 'v1', snapshotKey: versionKey, size: saved.size, createdById: 'alice' });

    await send(room, alice, { type: 'submit', batchId: 'a:2', baseRevision: 1, op: { type: 'set', id: slide, patch: { section: null } } });
    const outcome = await room.restoreVersion({ presentation: meta(), versionId: 'prsv_1', versionKey, autoVersionId: 'prsv_auto', userId: 'alice' });
    expect(outcome).toEqual({ ok: true, revision: 3 });
    expect(ofType(alice, 'restored')).toMatchObject([{ revision: 3, versionId: 'prsv_1', userId: 'alice' }]);
    expect((await live(room)).get(slide, 'slide')?.section).toBe('Intro');
    const auto = await getVersion(db, DECK, 'prsv_auto');
    expect(auto).toMatchObject({ presentationId: DECK, revision: 2, name: null, createdById: 'alice', snapshotKey: versionKeyFor(KEY, 'prsv_auto') });
    const autoStored = await readSnapshot(bucket.asBinding(), auto!.snapshotKey);
    expect(Presentation.fromSnapshot(autoStored!.presentation).get(slide, 'slide')?.section).toBeUndefined();
    expect(await deckRow()).toMatchObject({ revision: 3, updated_by_id: 'alice' });
    expect(await room.restoreVersion({ presentation: meta(), versionId: 'x', versionKey: 'missing', autoVersionId: 'y', userId: 'alice' })).toEqual({
      ok: false,
      reason: 'missing_version',
    });
  });

  it('rewrites the audience snapshot after checkpoints only when the publication follows the deck', async () => {
    const room = new TestRoom(state.ctx, env);
    const alice = await join(room, 'alice');
    const audienceKey = audienceKeyFor(KEY);
    expect(audienceKey).toBe(`workspaces/${WORKSPACE}/presentations/${DECK}/published/audience.json`);

    // Not published: nothing to refresh, nothing written.
    expect(await room.refreshPublication(meta())).toBeNull();
    const slides = (await live(room)).slides();
    await send(room, alice, { type: 'submit', batchId: 'a:1', baseRevision: 0, op: { type: 'set', id: slides[1]!.id, patch: { hidden: true } } });
    await room.alarm();
    expect(bucket.objects.has(audienceKey)).toBe(false);

    // Published as it is now: the publish route refreshes it; later checkpoints leave it.
    await insertPublication(db, { id: 'pub_1', presentationId: DECK, updateAutomatically: false });
    expect(await room.refreshPublication(meta())).toEqual({ revision: 1 });
    const published = await readAudience(bucket.asBinding(), audienceKey);
    expect(published?.revision).toBe(1);
    // Hidden slides and speaker notes stay out.
    const seen = Presentation.fromSnapshot(published!.presentation);
    expect(seen.slides().map((s) => s.id)).toEqual([slides[0]!.id]);
    expect(JSON.stringify(published)).not.toContain('Say hello');
    expect(published?.media).toEqual([]);
    expect(bucket.types.get(audienceKey)).toBe('application/json');

    await send(room, alice, { type: 'submit', batchId: 'a:2', baseRevision: 1, op: { type: 'set', id: slides[1]!.id, patch: { hidden: null } } });
    await room.alarm();
    expect((await readAudience(bucket.asBinding(), audienceKey))?.revision).toBe(1);

    // Following the deck, at the publication's own key: each checkpoint republishes.
    await db.execute(sql`update presentation_publications set update_automatically = true, snapshot_key = 'custom/audience.json' where id = 'pub_1'`);
    await send(room, alice, { type: 'submit', batchId: 'a:3', baseRevision: 2, op: { type: 'set', id: slides[0]!.id, patch: { section: 'Start' } } });
    await room.alarm();
    const followed = await readAudience(bucket.asBinding(), 'custom/audience.json');
    expect(followed?.revision).toBe(3);
    expect(Presentation.fromSnapshot(followed!.presentation).slides()).toHaveLength(2);
  });
});
