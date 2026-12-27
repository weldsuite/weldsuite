# Collaborative rooms on Kubernetes (WeldDocs, WeldSheets, WeldBoard, WeldKnow)

On Global every open document, spreadsheet or board is one Durable Object
(`DocRoom`, `SheetRoom` and `BoardRoom`, run by docs-api, sheets-api and
board-api): it orders the edits (`RoomCore` from
`@weldsuite/collab` on the engine's OT adapter), holds the sockets, logs every
committed op in its own storage before the ack leaves, checkpoints the whole
document to R2 (every 200 ops, 30 s after an edit, when the last person
leaves), records the checkpoint on the tenant row and announces `doc:updated` /
`sheet:updated`. SheetRoom also runs connected-table refreshes on its alarm and
the agent tools' reads and writes; BoardRoom draws a thumbnail next to each
checkpoint and takes server writes (the task cards). The engines
(`@weldsuite/docs-engine`, `@weldsuite/sheets-engine`,
`@weldsuite/board-engine`) are shared with the browser.

The Kubernetes editions run those classes in Node, beside the Rust server. No
engine is rewritten. The classes, the services they call and the engine work
live in the modules' domain packages, `packages/domains/docs`,
`packages/domains/sheets` and `packages/domains/board`, which the workers and
collab-rooms both import. A room is abstract over its tenant database
(`tenantDb`): each worker subclasses it to open Neon through worker-kit, and
collab-rooms to open CloudNativePG (`src/app.ts`). Nothing collab-rooms
bundles may import `@weldsuite/worker-kit`, which goes with the workers
(ADR OPS-025); its build refuses it.

## Shape

```
browser ──/api/{docs,sheets,boards}/*──▶ weldsuite serve (Rust: modules/docs, modules/sheets, modules/board)
   │                                          │  POST /rpc {binding, name, method, args}
   │                                          ▼  (owner pod by room id)
   └──wss /api/{docs,sheets,boards,knowledge}/connect──▶ Rust proxy ──▶ collab-rooms-N (Node: DocRoom, SheetRoom, BoardRoom, KnowRoom)
                                                          │ S3 (private bucket), tenant Postgres,
                                                          └─ entity events → POST /internal/collab/events
```

- **`apps/tools/collab-rooms`** (image: `rust/Dockerfile --target collab-rooms`)
  bundles `DocRoom`, `SheetRoom` and `BoardRoom` from the domain packages with a Durable Object
  runtime for Node (`src/runtime/`): `ctx.storage` is kept in memory and
  written through to S3, one object per key under
  `collab-rooms/<binding>/<room id>/`, with the output gate (a socket send
  waits for the writes issued before it) and per-socket input order;
  sockets are `ws` with attachments; alarms are timers, retried on failure;
  `PRIVATE_STORAGE` / `STORAGE` are the S3 buckets; the tenant database is
  postgres.js (`src/runtime/tenant-db.ts`), its URL opened from the master
  with the same keys as Rust;
  `ENTITY_EVENTS.send` posts the hub message to Rust, which publishes it on
  its bus. Rooms stay in memory while a socket is open and are dropped
  after a checkpoint once idle (Durable Object hibernation, without the
  hibernation).
- **Protocol** (all with `x-internal-secret: COLLAB_ROOMS_SECRET`):
  `POST /rpc { binding, name, method, args }` → `200 { result }` / `500
  { error }`, the conformance ledger bridge's wire format, `Uint8Array`
  values as `{ "$bytes": base64 }`. Bindings: `DOC_ROOM`, `SHEET_ROOM` (a
  method of the room named `name`, as `ns.get(ns.idFromName(name))`), and
  `DOC_ENGINE`, `SHEET_ENGINE`: engine work the REST routes need (a new
  document's snapshot, imports, exports), the functions in each domain package's
  `src/engine-ops.ts`. Sockets: `GET /api/docs/connect?ticket=…`,
  `/api/sheets/connect`, as on Global.
- **Room ids and sharding**: a room's id is `sha256("<binding>:<name>")` in
  hex, the prefix of its tickets (`<id>.<secret>`), as `idFromName` is on
  Global. The chart runs a StatefulSet; Rust gets the pod URLs
  (`COLLAB_ROOMS_URLS`) and sends a room's RPCs and its sockets to the pod
  that wins rendezvous hashing on the room id, so a ticket is redeemed on the
  pod that issued it and one room lives on one pod. Engine calls go to any
  pod.
- **Persistence**: checkpoints, versions and exports at Global's keys
  (`workspaces/<org>/docs/<id>/…`). Op log entries are written create-only
  (`If-None-Match: *`): while the pod set changes, a room that a second pod
  also holds fails its next commit and reloads from S3, instead of forking the
  document. Tickets live in memory only (a minute, single use).
- **Rust**: serves every REST route (`modules/docs`, `modules/sheets`), the
  room calls through the `CollabRooms` port (`weldsuite_ports::collab`; HTTP
  adapter `adapters-oss/src/collab.rs`; in conformance the test's own
  `fakeRoomNamespace` and engine through `ledger-bridge.ts`), proxies the
  two socket paths outside the session pipeline (the ticket is the
  credential), and answers `POST /internal/collab/events`.

Without `COLLAB_ROOMS_URLS` (the chart's `collabRooms.enabled: false`)
every route that needs a room or an engine (create, import, convert,
session, live snapshot, export, version save, export and restore,
connected tables) answers 503 `Live editing is not configured`; the records
can still be listed, renamed, moved and trashed. `/config.json` then lists
`collab-rooms` in `unavailableFeatures` (`bins/weldsuite/src/edition.rs`),
and the platform hides WeldDocs, WeldSheets and WeldBoard (`MODULE_FEATURES` in
`apps/web/platform/lib/edition.ts`: their apps, WeldDrive's "open in", the
WeldFlow project's sheets and whiteboards tabs).

Tests: `apps/tools/collab-rooms/test` (two editors on the engines' own
`CollabClient`, a second service catching up from the op log, the
checkpoint); `apps/tools/collab-rooms/scripts/e2e.ts` (the Rust server,
this service and an S3 stand-in on real databases, or `--pglite`); the
kind smoke test opens a room socket through the server.

## WeldKnow: a Yjs room

WeldKnow's pages are BlockNote documents, so their room is not an OT room:
`KnowRoom` (`packages/domains/know/src/room/know-room.ts`, ADR KNOW-005)
relays Yjs updates and awareness (cursors) between the people on a page,
the y-websocket wire format plus a few JSON control messages
(`src/protocol.ts`). It was written for this service and never opens the
tenant database:

- `POST /api/knowledge/pages/:id/session` (Rust, `modules/know/src/live.rs`)
  admits the caller (`KNOW_ROOM`, room name `<workspaces.id>:<page id>`) with
  their name, colour and whether they may edit (the update permission, the
  editor role in the teamspace, the page not locked, the workspace not
  read-only), and answers the ticket for `/api/knowledge/connect`.
- An empty room asks the first editor to seed it: the client turns the
  stored `contentJson` into the Yjs document (BlockNote's `blocksToYDoc`)
  and sends it. A seeded room has an epoch; a client holding a document from
  another epoch starts over instead of merging it in.
- The room batches updates (200 ms) into create-only `op:` keys and folds
  them into `doc` every 100 batches and when the last person leaves.
- The stored page stays `knowledge_pages.content_json`: the client that made
  a change saves it over REST (`PUT /pages/:id/content`) once typing pauses,
  at the latest every 10 s. A version restore and a content change through
  `/v1` call the room's `reset` (everyone starts over from the stored page);
  a lock change calls `rejoin` (everyone comes back with a new ticket).
- Without the service, the platform edits pages over REST alone, as before.

## Status

- WeldKnow: live (`modules/know`, `KNOW_ROOM`).
- WeldDocs: ported (`modules/docs`, suite `docs`).
- WeldSheets: ported (`modules/sheets`, suite `sheets`). The REST routes
  are Rust; the rooms are `SheetRoom` and the engine work its
  routes do without a room is `SHEET_ENGINE`
  (`packages/domains/sheets/src/engine-ops.ts`): `newSheet` (an empty
  workbook, or a copy of another sheet's live JSON without its connected
  tables), `importFile`, `convertLegacy`, `exportWorkbook`,
  `listDataTable` (a connected table's listing, the package's
  `buildRefresh` with the workspace's database; scheduled refreshes run on
  the room's alarm) and `listDataRecords` (the same table listed for the
  person looking at it, `listForViewer`, for live blocks in WeldKnow pages). In conformance `review.test.ts` drives real rooms:
  its namespace forks (`fork(env)`: each room rebuilt from a copy of its
  storage over the TypeScript run's isolated buckets), and the rooms' and
  the engine's database is `conformanceTenantDb`. Not ported:
  `/internal/agent/*` (the `SheetsInternal` entrypoint for agent-api,
  chat-api and app-api), which waits for those workers' ports.

Global is untouched: the workers keep their Durable Objects.
