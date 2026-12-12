package org.weldsuite.core.panel

import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive

/** An event waiting to be sent, and whether it was collected with consent: it leaves under that consent. */
internal class QueuedEvent(val json: JsonObject, val consent: Boolean) {
    /** Its size in the request body, UTF-8 bytes. */
    val bytes: Int = utf8Length(json.toString())
}

/** A profile or group operation waiting to be sent (a class of its own, so equal operations stay apart). */
internal class QueuedOp(val json: JsonObject) {
    val bytes: Int = utf8Length(json.toString())
}

/** The next body to POST, and what it takes off the queues once it is sent or refused. */
internal class BatchPlan(
    /** Null when the leading events were all too large to ever send. */
    val body: JsonObject?,
    /** The events this plan uses up: those in [body], plus any too large to ever send. */
    val events: List<QueuedEvent>,
    val people: List<QueuedOp>,
    val groups: List<QueuedOp>,
)

/** `,"people":[` + `]` (or `groups`): the bytes the first operation of a kind adds besides itself. */
private const val OPS_KEY_BYTES = 12

/**
 * The next batch from the front of the queue, as the React Native SDK builds
 * it: events collected under the same consent as the first one, at most
 * [PanelWire.MAX_EVENTS_PER_BATCH] events, [PanelWire.MAX_PEOPLE_OPS_PER_BATCH]
 * profile and [PanelWire.MAX_GROUP_OPS_PER_BATCH] group operations and
 * [PanelWire.MAX_BATCH_BYTES] bytes of JSON. Profile operations only go with
 * consent; group operations go either way. Operations travel with an event,
 * in order. Null when the queue is empty.
 */
internal fun nextBatch(
    token: String,
    events: List<QueuedEvent>,
    people: List<QueuedOp>,
    groups: List<QueuedOp>,
    sentAt: String,
): BatchPlan? {
    if (events.isEmpty()) return null
    val consent = events.first().consent
    val head = linkedMapOf<String, JsonElement>(
        "token" to JsonPrimitive(token),
        "sent_at" to JsonPrimitive(sentAt),
        "lib" to JsonPrimitive(PanelWire.LIB),
        "lib_version" to JsonPrimitive(PanelWire.LIB_VERSION),
        "consent" to JsonPrimitive(consent),
    )
    val base = utf8Length(JsonObject(head + ("events" to JsonArray(emptyList()))).toString())
    val used = mutableListOf<QueuedEvent>()
    val taken = mutableListOf<QueuedEvent>()
    var takenPeople = emptyList<QueuedOp>()
    var takenGroups = emptyList<QueuedOp>()
    var size = base

    for (queued in events) {
        if (queued.consent != consent || taken.size >= PanelWire.MAX_EVENTS_PER_BATCH) break
        if (base + queued.bytes > PanelWire.MAX_BATCH_BYTES) {
            // Never fits in any batch: used up, and dropped.
            used += queued
            continue
        }
        val extra = (if (taken.isEmpty()) 0 else 1) + queued.bytes
        if (size + extra > PanelWire.MAX_BATCH_BYTES) break
        size += extra
        taken += queued
        used += queued
        if (taken.size == 1) {
            if (consent) {
                val (ops, total) = takeOps(people, PanelWire.MAX_PEOPLE_OPS_PER_BATCH, size)
                takenPeople = ops
                size = total
            }
            val (ops, total) = takeOps(groups, PanelWire.MAX_GROUP_OPS_PER_BATCH, size)
            takenGroups = ops
            size = total
        }
    }

    if (taken.isEmpty()) return BatchPlan(null, used, emptyList(), emptyList())
    val body = LinkedHashMap(head)
    body["events"] = JsonArray(taken.map { it.json })
    if (takenPeople.isNotEmpty()) body["people"] = JsonArray(takenPeople.map { it.json })
    if (takenGroups.isNotEmpty()) body["groups"] = JsonArray(takenGroups.map { it.json })
    return BatchPlan(JsonObject(body), used, takenPeople, takenGroups)
}

/** The leading operations that fit, and the batch's size with them. */
private fun takeOps(ops: List<QueuedOp>, max: Int, start: Int): Pair<List<QueuedOp>, Int> {
    val taken = mutableListOf<QueuedOp>()
    var size = start
    for (op in ops) {
        if (taken.size >= max) break
        val extra = op.bytes + if (taken.isEmpty()) OPS_KEY_BYTES else 1
        if (size + extra > PanelWire.MAX_BATCH_BYTES) break
        size += extra
        taken += op
    }
    return taken to size
}

/** UTF-8 length of a string, without encoding it. */
internal fun utf8Length(text: String): Int {
    var n = 0
    var i = 0
    while (i < text.length) {
        val c = text[i]
        when {
            c.code < 0x80 -> n += 1
            c.code < 0x800 -> n += 2
            Character.isHighSurrogate(c) && i + 1 < text.length && Character.isLowSurrogate(text[i + 1]) -> {
                n += 4
                i++
            }
            else -> n += 3
        }
        i++
    }
    return n
}
