import { afterEach, describe, expect, it } from 'vitest';
import { awarenessFrame, encodeAwareness, toArrayBuffer } from '../protocol';
import { TestRoom, TEST_ROOM_OPTIONS, until, type TestClient } from '../test-support/harness';

const open: TestClient[] = [];

afterEach(() => {
  for (const client of open.splice(0)) client.connection.close();
});

const { persistDelayMs, compactEvery } = TEST_ROOM_OPTIONS;

function join(room: TestRoom, ...args: Parameters<TestRoom['join']>): TestClient {
  const client = room.join(...args);
  open.push(client);
  return client;
}

const live = (client: TestClient) => client.connection.status === 'live';

describe('KnowRoom', () => {
  it('has the first editor seed it from the stored page, then relays edits both ways as they happen', async () => {
    const room = new TestRoom();
    const ada = join(room, { userId: 'ada' });
    await until(() => live(ada));
    expect(ada.text()).toBe('Stored page');

    const grace = join(room, { userId: 'grace' });
    await until(() => live(grace));
    expect(grace.text()).toBe('Stored page');

    ada.type(' by Ada');
    await until(() => grace.text() === 'Stored page by Ada');
    grace.type(', with Grace');
    await until(() => ada.text() === 'Stored page by Ada, with Grace');
  });

  it('merges edits two people make at the same moment', async () => {
    const room = new TestRoom();
    const ada = join(room, { userId: 'ada' });
    await until(() => live(ada));
    const grace = join(room, { userId: 'grace' });
    await until(() => live(grace));

    ada.type(' A');
    grace.type(' G');
    await until(() => ada.text() === grace.text() && ada.text().length === 'Stored page A G'.length);
    expect(ada.text()).toContain(' A');
    expect(ada.text()).toContain(' G');
  });

  it("shows readers the page live but drops a reader's own changes", async () => {
    const room = new TestRoom();
    const ada = join(room, { userId: 'ada' });
    await until(() => live(ada));
    const reader = join(room, { userId: 'rita', canEdit: false });
    await until(() => live(reader));
    expect(reader.connection.canEdit).toBe(false);

    reader.type(' hacked');
    ada.type(' edited');
    await until(() => reader.text().includes(' edited'));
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(ada.text()).toBe('Stored page edited');
  });

  it('keeps a reader waiting until someone who may edit seeds the page', async () => {
    const room = new TestRoom();
    const reader = join(room, { userId: 'rita', canEdit: false });
    await until(() => reader.connection.status === 'waiting');

    const ada = join(room, { userId: 'ada' });
    await until(() => live(ada) && live(reader));
    expect(reader.text()).toBe('Stored page');
  });

  it('asks another editor to seed when the first one leaves before seeding', async () => {
    const room = new TestRoom();
    let release!: () => void;
    const stuck = new Promise<void>((resolve) => (release = resolve));
    const slow = join(room, { userId: 'slow' });
    // The first editor never gets its page converted.
    (slow.connection as unknown as { options: { seed: () => Promise<Uint8Array> } }).options.seed = async () => {
      await stuck;
      return new Uint8Array();
    };
    await until(() => slow.connection.status === 'seeding' || slow.connection.status === 'waiting');
    const grace = join(room, { userId: 'grace' });
    await until(() => grace.connection.status === 'waiting');

    slow.connection.close();
    release();
    await until(() => live(grace));
    expect(grace.text()).toBe('Stored page');
  });

  it('tells everyone who else is on the page', async () => {
    const room = new TestRoom();
    const ada = join(room, { userId: 'ada', name: 'Ada Lovelace' });
    await until(() => live(ada));
    const grace = join(room, { userId: 'grace', name: 'Grace Hopper', canEdit: false });
    await until(() => ada.peers.length === 1 && grace.peers.length === 1);
    expect(ada.peers[0]).toMatchObject({ userId: 'grace', name: 'Grace Hopper', canEdit: false });
    expect(grace.peers[0]).toMatchObject({ userId: 'ada', name: 'Ada Lovelace', canEdit: true });

    grace.connection.close();
    await until(() => ada.peers.length === 0);
  });

  it("shows cursors under the admitted person's name, whatever the client claims, and drops them when they leave", async () => {
    const room = new TestRoom();
    const ada = join(room, { userId: 'ada', name: 'Ada Lovelace', color: '#ff0000' });
    await until(() => live(ada));
    const grace = join(room, { userId: 'grace', name: 'Grace Hopper' });
    await until(() => live(grace));

    ada.connection.awareness.setLocalStateField('user', { name: 'Someone Else', color: '#000000' });
    const adaId = ada.connection.doc.clientID;
    await until(() => grace.connection.awareness.getStates().has(adaId));
    expect(grace.connection.awareness.getStates().get(adaId)).toMatchObject({ user: { name: 'Ada Lovelace', color: '#ff0000' } });

    ada.connection.close();
    await until(() => !grace.connection.awareness.getStates().has(adaId));
  });

  it("refuses to show one person's cursor state in another's place", async () => {
    const room = new TestRoom();
    const ada = join(room, { userId: 'ada', name: 'Ada' });
    await until(() => live(ada));
    const grace = join(room, { userId: 'grace', name: 'Grace' });
    await until(() => live(grace));
    ada.connection.awareness.setLocalStateField('user', { name: 'x', color: 'y' });
    const adaId = ada.connection.doc.clientID;
    await until(() => grace.connection.awareness.getStates().has(adaId));

    // Grace's socket claims Ada's awareness id.
    const forged = encodeAwareness([{ clientID: adaId, clock: 99, state: { cursor: 'forged' } }]);
    grace.pair()!.client.send(toArrayBuffer(awarenessFrame(forged)));
    ada.type(' after');
    await until(() => grace.text().endsWith(' after'));
    const third = join(room, { userId: 'linus' });
    await until(() => live(third) && third.connection.awareness.getStates().has(adaId));
    expect(third.connection.awareness.getStates().get(adaId)).not.toMatchObject({ cursor: 'forged' });
  });

  it('sends edits made while disconnected once the connection is back', async () => {
    const room = new TestRoom();
    const ada = join(room, { userId: 'ada' });
    await until(() => live(ada));
    const grace = join(room, { userId: 'grace' });
    await until(() => live(grace));

    ada.pair()!.drop();
    await until(() => ada.connection.status === 'reconnecting');
    ada.type(' offline');
    await until(() => live(ada), 5_000);
    await until(() => grace.text() === 'Stored page offline');
    expect(ada.text()).toBe('Stored page offline');
  });

  it('keeps the document across a reload, folding its batches into one copy', async () => {
    const room = new TestRoom();
    const ada = join(room, { userId: 'ada' });
    await until(() => live(ada));
    for (let i = 0; i < 3; i++) {
      ada.type(`${i}`);
      await new Promise((resolve) => setTimeout(resolve, persistDelayMs + 20));
    }
    expect([...room.storage.data.keys()].filter((key) => key.startsWith('op:')).length).toBeGreaterThanOrEqual(2);
    ada.connection.close();
    await until(() => room.storage.data.has('doc') && ![...room.storage.data.keys()].some((key) => key.startsWith('op:')));

    room.reload();
    room.stored = 'Not used: the room has its document';
    const grace = join(room, { userId: 'grace' });
    await until(() => live(grace));
    expect(grace.text()).toBe('Stored page012');
  });

  it('folds batches into one copy while people keep editing', async () => {
    const room = new TestRoom();
    const ada = join(room, { userId: 'ada' });
    await until(() => live(ada));
    for (let i = 0; i < compactEvery + 1; i++) {
      ada.type('x');
      await new Promise((resolve) => setTimeout(resolve, persistDelayMs + 10));
    }
    await until(() => room.storage.data.has('doc'));
    // The pod restarts with the last keystroke still unwritten: Ada's client
    // sends what the reloaded room lacks when it syncs again.
    room.reload();
    ada.pair()!.drop();
    const grace = join(room, { userId: 'grace' });
    await until(() => live(grace));
    await until(() => grace.text() === `Stored page${'x'.repeat(compactEvery + 1)}`, 5_000);
    expect(room.storage.data.has('doc')).toBe(true);
  });

  it('sends everyone back to the stored page when it was replaced, and seeds from it again', async () => {
    const room = new TestRoom();
    const ada = join(room, { userId: 'ada' });
    await until(() => live(ada));
    ada.type(' draft');
    await until(() => room.storage.data.has('state'));

    room.stored = 'Restored version';
    await room.room.reset();
    await until(() => ada.resets === 1);
    expect(ada.connection.status).toBe('closed');

    const again = join(room, { userId: 'ada' });
    await until(() => live(again));
    expect(again.text()).toBe('Restored version');
  });

  it('makes a client that was offline during a restore start over instead of merging the old page back in', async () => {
    const room = new TestRoom();
    const ada = join(room, { userId: 'ada' });
    await until(() => live(ada));
    const grace = join(room, { userId: 'grace' });
    await until(() => live(grace));

    grace.pair()!.drop();
    await until(() => grace.connection.status === 'reconnecting');
    room.stored = 'Restored version';
    await room.room.reset();
    await until(() => ada.resets === 1);
    const back = join(room, { userId: 'ada' });
    await until(() => live(back));

    await until(() => grace.resets === 1, 5_000);
    expect(back.text()).toBe('Restored version');
  });

  it('has everyone come back with a new ticket when access changed', async () => {
    const room = new TestRoom();
    let canEdit = true;
    const ada = room.join(
      { userId: 'ada' },
      {},
    );
    open.push(ada);
    const admit = room.room.admit.bind(room.room);
    room.room.admit = (admission) => admit({ ...admission, canEdit });
    await until(() => live(ada));
    expect(ada.connection.canEdit).toBe(true);

    canEdit = false;
    await room.room.rejoin();
    await until(() => live(ada) && !ada.connection.canEdit);
  });

  it('refuses a ticket twice, or one it never issued', async () => {
    const room = new TestRoom();
    const ticket = await room.room.admit({ workspaceId: 'ws_1', pageId: 'kpg_1', userId: 'ada', name: 'Ada', picture: null, color: '#000', canEdit: true });
    const secret = ticket.split('.')[1]!;
    const socket = { send: () => undefined, close: () => undefined };
    expect(await room.room.accept(socket, secret)).toBe('ok');
    expect(await room.room.accept({ ...socket }, secret)).toBe('invalid');
    expect(await room.room.accept({ ...socket }, 'not-a-ticket-at-all')).toBe('invalid');
  });

  it('gives up on a page it may not open', async () => {
    const room = new TestRoom();
    const gone = join(room, { userId: 'gone' });
    await until(() => gone.refused === 'gone');
    expect(gone.connection.status).toBe('closed');
  });
});
