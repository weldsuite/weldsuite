import Foundation

/// An event waiting to be sent, and whether it was collected with consent: it leaves under that consent.
final class QueuedEvent {
    /// The event's JSON, as it goes into the body.
    let text: String
    let consent: Bool
    /// Its size in the body, UTF-8 bytes.
    let bytes: Int

    init(_ event: PanelObject, consent: Bool) {
        text = event.text
        self.consent = consent
        bytes = text.utf8.count
    }
}

/// A profile or group operation waiting to be sent (a class, so equal operations stay apart).
final class QueuedOp {
    let text: String
    let bytes: Int

    init(_ op: PanelObject) {
        text = op.text
        bytes = text.utf8.count
    }
}

/// The next body to POST, and what it takes off the queues once it is sent or refused.
struct BatchPlan {
    /// Nil when the leading events were all too large to ever send.
    let body: String?
    /// The events this plan uses up: those in `body`, plus any too large to ever send.
    let events: [QueuedEvent]
    let people: [QueuedOp]
    let groups: [QueuedOp]
}

/// `,"people":[` + `]` (or `groups`): the bytes the first operation of a kind adds besides itself.
private let opsKeyBytes = 12

/// The next batch from the front of the queue, as the React Native SDK builds
/// it: events collected under the same consent as the first one, at most
/// `maxEventsPerBatch` events, `maxPeopleOpsPerBatch` profile and
/// `maxGroupOpsPerBatch` group operations and `maxBatchBytes` bytes of JSON.
/// Profile operations only go with consent; group operations go either way.
/// Operations travel with an event, in order. Nil when the queue is empty.
func nextBatch(
    token: String,
    events: [QueuedEvent],
    people: [QueuedOp],
    groups: [QueuedOp],
    sentAt: String
) -> BatchPlan? {
    guard let first = events.first else { return nil }
    let consent = first.consent
    var head = PanelObject([
        ("token", .string(token)),
        ("sent_at", .string(sentAt)),
        ("lib", .string(PanelWire.lib)),
        ("lib_version", .string(PanelWire.libVersion)),
        ("consent", .bool(consent)),
    ])
    let headText = head.text
    head["events"] = .array([])
    let base = head.text.utf8.count
    var used: [QueuedEvent] = []
    var taken: [QueuedEvent] = []
    var takenPeople: [QueuedOp] = []
    var takenGroups: [QueuedOp] = []
    var size = base

    for queued in events {
        if queued.consent != consent || taken.count >= PanelWire.maxEventsPerBatch { break }
        if base + queued.bytes > PanelWire.maxBatchBytes {
            // Never fits in any batch: used up, and dropped.
            used.append(queued)
            continue
        }
        let extra = (taken.isEmpty ? 0 : 1) + queued.bytes
        if size + extra > PanelWire.maxBatchBytes { break }
        size += extra
        taken.append(queued)
        used.append(queued)
        if taken.count == 1 {
            if consent {
                (takenPeople, size) = takeOps(people, max: PanelWire.maxPeopleOpsPerBatch, start: size)
            }
            (takenGroups, size) = takeOps(groups, max: PanelWire.maxGroupOpsPerBatch, start: size)
        }
    }

    if taken.isEmpty { return BatchPlan(body: nil, events: used, people: [], groups: []) }
    // The head without its closing brace, then the lists.
    var body = String(headText.dropLast())
    body += ",\"events\":[" + taken.map(\.text).joined(separator: ",") + "]"
    if !takenPeople.isEmpty { body += ",\"people\":[" + takenPeople.map(\.text).joined(separator: ",") + "]" }
    if !takenGroups.isEmpty { body += ",\"groups\":[" + takenGroups.map(\.text).joined(separator: ",") + "]" }
    body += "}"
    return BatchPlan(body: body, events: used, people: takenPeople, groups: takenGroups)
}

/// The leading operations that fit, and the batch's size with them.
private func takeOps(_ ops: [QueuedOp], max: Int, start: Int) -> ([QueuedOp], Int) {
    var taken: [QueuedOp] = []
    var size = start
    for op in ops {
        if taken.count >= max { break }
        let extra = op.bytes + (taken.isEmpty ? opsKeyBytes : 1)
        if size + extra > PanelWire.maxBatchBytes { break }
        size += extra
        taken.append(op)
    }
    return (taken, size)
}
