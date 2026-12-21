# Call worker wire fixtures

These JSON files are the contract between the WeldCall server
(`rust/modules/call`) and the call worker (`rust/bins/call-worker`, outside the
main Cargo workspace, so the two cannot share types). Both sides parse every
file here in their tests: change a shape here and the other side's tests fail.

Design: `weldsuite-documentation` TASK-400 (worker protocol). All JSON is
camelCase. Authentication both ways: `Authorization: Bearer <CALL_WORKER_SECRET>`.

## Replicas: `workerId` and `workerUrl`

The chart runs two or more worker replicas behind one Service. Every replica
knows its own address (`CALL_WORKER_ADVERTISE_URL`, else `http://$POD_IP:port`)
and stamps `workerId` and `workerUrl` on the `PUT` answer, on every event and
on `resume`. The server sends the first `PUT` through the Service and every
later command for that room (`play`, `gather`, `stop`, `DELETE`) straight to
`workerUrl`: another replica does not hold the room and answers 404.

`workerId` is per process, not per pod: `{CALL_WORKER_ID or hostname}-{boot}`,
with an 8-digit hex `boot` made at start. `seq` restarts at 1 in a new
process, and the server drops an event it has seen under the same
`(workerId, room, seq)` for an hour, so a container restarted under the same
pod name must not reuse its id. The server only uses it as that dedupe key
and in logs.

A replica that is shutting down answers `/readyz` with 503 at once (the Service
stops sending it new `PUT`s), then leaves its rooms, each reporting
`left{shutdown}`; the server places those rooms on another replica.

## Server to worker

| File | Request |
|---|---|
| `join.json` | `PUT /v1/rooms/{room}` (idempotent) |
| `join-response.json` | its answer (200 whether new or already joined; carries `workerId` and `workerUrl`) |
| `play-tone-ringback.json`, `play-tone-beep.json`, `play-audio.json` | `POST /v1/rooms/{room}/play` |
| `gather.json`, `gather-silent.json` | `POST /v1/rooms/{room}/gather` (`prompt` may be `null`) |
| `stop.json` | `POST /v1/rooms/{room}/stop` (body empty or `{}`) |
| `rooms-response.json` | `GET /v1/rooms` |

`DELETE /v1/rooms/{room}` has no body. `PUT` answers 200 at once (`joining`; `joined` follows as an event); play, gather, stop and delete answer 204, or 404 when the worker is not in the room, 503 on `PUT` while shutting down. A `play` or `gather` replaces whatever
the room is doing (an unfinished `gather` ends without a `gather_done`).

Gather semantics: the prompt plays and can be interrupted by a digit. Each try
ends in a valid answer (`maxDigits` digits, all in `validDigits`), an invalid
digit, or silence for `timeoutMs` after the prompt ends. A failed try replays
the prompt while tries remain; after the last, `gather_done` carries the last
reason with `digits: null`. Tones: `ringback` is 425 Hz, 1 s on and 4 s off
(like `desk_phone_audio.rs`); `beep` is 1 kHz for 400 ms. Audio is fetched from
`source.url` (16 kHz mono 16-bit WAV) with the same bearer.

## Worker to server

`POST {CALL_SERVER_URL}/internal/call-worker/events`, retried three times on
5xx or connection errors. Every event carries `workerId` and `workerUrl`. `seq` counts up per room from 1 (a repeat of the
same `seq` is a retry: treat the event as idempotent on `(room, seq)`).

| File | Event |
|---|---|
| `event-joined.json` | connected, track published, subscribed to the caller |
| `event-play-ended.json` | a non-looping `play` finished (carries its `commandId`) |
| `event-gather-done-valid.json`, `-timeout.json`, `-invalid.json` | a `gather` finished |
| `event-left.json` | the worker is no longer in the room; `reason` is one of `disconnected`, `sip_left`, `member_joined`, `requested`, `shutdown` |
| `event-error.json` | a command failed (`commandId` when it belongs to one); the room stays joined |

`POST {CALL_SERVER_URL}/internal/call-worker/resume` (`resume.json`,
`resume-with-rooms.json`) is sent once at startup, repeated until the server
answers 2xx. It carries `workerId`, `workerUrl` and `rooms`.
