import type { AddressInfo } from 'node:net';
import WebSocket from 'ws';
import * as Y from 'yjs';
import { afterEach, describe, expect, it } from 'vitest';
import { KnowConnection, type SocketLike } from '@weldsuite/know-domain/client/know-connection';
import { FRAGMENT } from '@weldsuite/know-domain/protocol';
import { createCollabApp } from '../src/app';
import { MemoryObjectStore } from '../src/runtime/objects';
import type { CollabServer } from '../src/server';

const SECRET = 'collab-secret';
const PAGE = { workspaceId: 'ws_test', pageId: 'kpg_1' };
const NAME = `${PAGE.workspaceId}:${PAGE.pageId}`;

const running: CollabServer[] = [];
const connections: KnowConnection[] = [];

afterEach(async () => {
  for (const connection of connections.splice(0)) connection.close();
  await Promise.all(running.splice(0).map((s) => s.close()));
});

async function start(store: MemoryObjectStore): Promise<string> {
  const app = createCollabApp({ privateStore: store, database: {}, secret: SECRET, sweepMs: 3_600_000 });
  running.push(app);
  await new Promise<void>((resolve) => app.server.listen(0, '127.0.0.1', resolve));
  return `127.0.0.1:${(app.server.address() as AddressInfo).port}`;
}

async function rpc(base: string, method: string, args: unknown[]): Promise<unknown> {
  const res = await fetch(`http://${base}/rpc`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'x-internal-secret': SECRET },
    body: JSON.stringify({ binding: 'KNOW_ROOM', name: NAME, method, args }),
  });
  const body = (await res.json()) as { result?: unknown; error?: string };
  if (res.status !== 200) throw new Error(`${method}: ${res.status} ${body.error}`);
  return body.result;
}

/** A page of one paragraph, as the platform seeds it from the stored blocks. */
function seedOf(text: string): Uint8Array {
  const doc = new Y.Doc();
  const paragraph = new Y.XmlElement('paragraph');
  paragraph.insert(0, [new Y.XmlText(text)]);
  doc.getXmlFragment(FRAGMENT).insert(0, [paragraph]);
  return Y.encodeStateAsUpdate(doc);
}

function textOf(connection: KnowConnection): string {
  const paragraph = connection.fragment.get(0);
  return paragraph instanceof Y.XmlElement ? String(paragraph.get(0) ?? '') : '';
}

function typeInto(connection: KnowConnection, text: string): void {
  const node = (connection.fragment.get(0) as Y.XmlElement).get(0) as Y.XmlText;
  node.insert(node.length, text);
}

async function until(check: () => boolean, ms = 10_000): Promise<void> {
  const deadline = Date.now() + ms;
  while (!check()) {
    if (Date.now() > deadline) throw new Error('timed out waiting');
    await new Promise((resolve) => setTimeout(resolve, 20));
  }
}

function open(base: string, userId: string, stored: () => string, events: { resets?: number[] } = {}): KnowConnection {
  const connection = new KnowConnection({
    // What POST /api/knowledge/pages/{id}/session does: admit the person, hand back the socket's URL.
    openSession: async () => {
      const ticket = (await rpc(base, 'admit', [
        { ...PAGE, userId, name: userId, picture: null, color: '#2563eb', canEdit: true },
      ])) as string;
      return `ws://${base}/api/knowledge/connect?ticket=${ticket}`;
    },
    seed: async () => seedOf(stored()),
    // The Rust server's proxy adds the secret; here the test is the proxy.
    createSocket: (url) => new WebSocket(url, { headers: { 'x-internal-secret': SECRET } }) as unknown as SocketLike,
    events: { onReset: () => events.resets?.push(Date.now()) },
  });
  connections.push(connection);
  connection.start();
  return connection;
}

describe('collab-rooms: KnowRoom on Node', () => {
  it('relays edits live between two people, and keeps the page across a restart', async () => {
    const store = new MemoryObjectStore();
    const base = await start(store);

    const ada = open(base, 'user_ada', () => 'Stored page');
    await until(() => ada.status === 'live');
    const grace = open(base, 'user_grace', () => 'never used: the room has a document');
    await until(() => grace.status === 'live');
    expect(textOf(grace)).toBe('Stored page');

    typeInto(ada, ' by Ada');
    await until(() => textOf(grace) === 'Stored page by Ada');
    typeInto(grace, ', with Grace');
    await until(() => textOf(ada) === 'Stored page by Ada, with Grace');

    // Everyone leaves: the room folds its log into one copy in the bucket.
    ada.close();
    grace.close();
    await until(() => [...store.objects.keys()].some((key) => key.startsWith('collab-rooms/KNOW_ROOM/') && key.endsWith('/doc')));

    // Another pod on the same bucket has the page without anyone seeding it.
    const other = await start(store);
    const linus = open(other, 'user_linus', () => {
      throw new Error('the room should not ask for a seed');
    });
    await until(() => linus.status === 'live');
    expect(textOf(linus)).toBe('Stored page by Ada, with Grace');
  });

  it('sends everyone back to the stored page when the server replaces it', async () => {
    const store = new MemoryObjectStore();
    const base = await start(store);
    let stored = 'Before';
    const resets: number[] = [];
    const ada = open(base, 'user_ada', () => stored, { resets });
    await until(() => ada.status === 'live');
    typeInto(ada, ' and a draft');

    stored = 'Restored version';
    await rpc(base, 'reset', []);
    await until(() => resets.length === 1);

    const again = open(base, 'user_ada', () => stored);
    await until(() => again.status === 'live');
    expect(textOf(again)).toBe('Restored version');
  });

  it('refuses a socket without a ticket the room issued', async () => {
    const store = new MemoryObjectStore();
    const base = await start(store);
    const ticket = (await rpc(base, 'admit', [{ ...PAGE, userId: 'user_ada', name: 'Ada', picture: null, color: '#000', canEdit: true }])) as string;
    const forged = `${ticket.split('.')[0]}.${'x'.repeat(32)}`;
    const status = await new Promise<number>((resolve) => {
      const socket = new WebSocket(`ws://${base}/api/knowledge/connect?ticket=${forged}`, { headers: { 'x-internal-secret': SECRET } });
      socket.once('unexpected-response', (_req, res) => resolve(res.statusCode ?? 0));
      socket.once('open', () => resolve(101));
      socket.once('error', () => undefined);
    });
    expect(status).toBe(401);
  });
});
