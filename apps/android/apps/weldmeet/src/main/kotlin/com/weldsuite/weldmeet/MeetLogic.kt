package com.weldsuite.weldmeet

import java.net.URI
import java.net.URLDecoder
import java.net.URLEncoder
import java.time.Instant
import java.time.LocalDate
import java.time.ZoneId
import java.time.ZonedDateTime
import java.time.temporal.ChronoUnit
import java.util.Locale

/** The day groups of the Upcoming tab, in the order they show. */
enum class UpcomingGroup { LIVE, TODAY, TOMORROW, LATER, NO_DATE }

/** WeldMeet's rules that need no screen: pure, so they are unit-tested (the iOS app has the same in `MeetLogic.swift`). */
object MeetLogic {
    const val PAGE_SIZE = 25

    /** How often the room reloads its chat and waiting room. */
    const val ROOM_POLL_MILLIS = 4_000L

    /** How often a person waiting for the host asks again. */
    const val WAITING_POLL_MILLIS = 5_000L

    /** A failed call the waiting room rides out (no network, a server error) rather than ending the wait over. */
    fun isPassing(status: Int?): Boolean = status == null || status >= 500

    private val SCHEME = Regex("^[a-z][a-z\\d+.-]*://", RegexOption.IGNORE_CASE)
    private val CODE = Regex("^[A-Za-z0-9][A-Za-z0-9_-]{2,63}$")
    private val EMAIL = Regex("^[^\\s@]+@[^\\s@]+\\.[^\\s@]+$")

    /**
     * What someone typed or pasted into "Code or link" (the web's
     * `parseMeetingJoinInput`): a bare code (`wm-abc-def-ghi`), a meeting
     * portal link (`<portal>/<workspace>/<code>`), the platform's join page
     * (`<origin>/w/<workspace>/weldmeet/join/<code>`) or `weldmeet://join/<code>`.
     */
    fun parseJoinInput(raw: String?): JoinTarget? {
        val value = raw?.trim().orEmpty()
        if (value.isEmpty()) return null
        val looksLikeUrl = SCHEME.containsMatchIn(value) || value.contains('/')
        if (!looksLikeUrl) return if (CODE.matches(value)) JoinTarget(value, null) else null
        val uri = runCatching { URI(if (SCHEME.containsMatchIn(value)) value else "https://$value") }.getOrNull() ?: return null
        val segments = (uri.rawPath ?: "").split('/').filter { it.isNotEmpty() }.map(::decode)
        if (uri.scheme.equals("weldmeet", ignoreCase = true)) {
            // weldmeet://join/<code>: "join" is the host.
            if (!uri.host.equals("join", ignoreCase = true) || segments.size != 1) return null
            return segments[0].takeIf { CODE.matches(it) }?.let { JoinTarget(it, null) }
        }
        val code = segments.lastOrNull()?.trim()?.takeIf { CODE.matches(it) } ?: return null
        val workspace = when {
            segments.size == 5 && segments[0] == "w" && segments[2] == "weldmeet" && segments[3] == "join" -> segments[1]
            segments.size == 3 && segments[0] == "weldmeet" && segments[1] == "join" -> null
            segments.size == 2 -> segments[0]
            else -> null
        }
        return JoinTarget(code, workspace)
    }

    /** The platform's join page for a meeting (`buildMeetingShareUrl` without a meeting portal). */
    fun shareLink(origin: String, workspaceId: String, code: String): String =
        "${origin.trimEnd('/')}/w/${encode(workspaceId)}/weldmeet/join/${encode(code)}"

    /**
     * `weldmeet://` links, as the Expo app's routes; null for another link
     * (AppAuth's `weldmeet://sso-callback`).
     */
    fun routeForLink(link: String?): MeetRoute? {
        val text = link?.trim() ?: return null
        val prefix = "weldmeet://"
        if (!text.startsWith(prefix, ignoreCase = true)) return null
        val path = text.substring(prefix.length).substringBefore('?').substringBefore('#').trim('/')
        val parts = path.split('/').filter { it.isNotEmpty() }.map(::decode)
        return when {
            parts.isEmpty() || parts[0] == "(tabs)" -> MeetRoute.Upcoming
            parts[0] == "history" || parts[0] == "recordings" -> MeetRoute.History
            parts[0] == "settings" -> MeetRoute.Settings
            parts[0] == "join" && parts.size == 1 -> MeetRoute.Join(null)
            parts[0] == "join" && parts.size == 2 -> MeetRoute.Join(parts[1])
            parts[0] == "meeting" && parts.size == 2 && parts[1] == "new" -> MeetRoute.New
            parts[0] == "meeting" && parts.size == 2 -> MeetRoute.Meeting(parts[1])
            parts[0] == "meeting" && parts.size == 3 && parts[2] == "room" -> MeetRoute.Room(parts[1])
            else -> null
        }
    }

    /** A tapped notification: its meeting, else the Upcoming tab. */
    fun routeForPush(values: Map<String, String>): MeetRoute =
        (values["meetingId"] ?: values["entityId"]?.takeIf { it.startsWith("mtg_") })
            ?.takeIf { it.isNotBlank() }
            ?.let { MeetRoute.Meeting(it) }
            ?: MeetRoute.Upcoming

    /** The Upcoming tab's groups: live first, then by day, then what has no time; empty groups left out. */
    fun groupUpcoming(meetings: List<Meeting>, now: Instant, zone: ZoneId): List<Pair<UpcomingGroup, List<Meeting>>> {
        val today = now.atZone(zone).toLocalDate()
        val byGroup = meetings.groupBy { groupOf(it, today, zone) }
        return UpcomingGroup.entries.mapNotNull { group ->
            val items = byGroup[group].orEmpty()
            if (items.isEmpty()) return@mapNotNull null
            val sorted = if (group == UpcomingGroup.NO_DATE) {
                items.sortedByDescending { it.createdAt }
            } else {
                items.sortedBy { it.start }
            }
            group to sorted
        }
    }

    private fun groupOf(meeting: Meeting, today: LocalDate, zone: ZoneId): UpcomingGroup {
        if (meeting.status == MeetingStatus.LIVE) return UpcomingGroup.LIVE
        val day = meeting.start?.atZone(zone)?.toLocalDate() ?: return UpcomingGroup.NO_DATE
        return when {
            !day.isAfter(today) -> UpcomingGroup.TODAY
            day == today.plusDays(1) -> UpcomingGroup.TOMORROW
            else -> UpcomingGroup.LATER
        }
    }

    /** A length in whole hours and minutes (at least a minute), or null without one. */
    fun durationParts(seconds: Int?): Pair<Int, Int>? {
        if (seconds == null || seconds <= 0) return null
        val minutes = maxOf(1, (seconds + 30) / 60)
        return minutes / 60 to minutes % 60
    }

    /** The room's clock: `4:05`, `1:02:03`. */
    fun clock(seconds: Long): String {
        val s = seconds.coerceAtLeast(0)
        val h = s / 3600
        val m = (s % 3600) / 60
        val rest = s % 60
        return if (h > 0) "%d:%02d:%02d".format(h, m, rest) else "%d:%02d".format(m, rest)
    }

    /** Columns of the room's grid for [count] tiles: one under the other up to two, then two side by side. */
    fun gridColumns(count: Int): Int = if (count <= 2) 1 else 2

    /**
     * Which tiles the grid shows when there are more than [limit]: whoever
     * spoke most recently first, the rest in their order. With room for all,
     * nobody moves.
     */
    fun stageOrder(keys: List<String>, recentSpeakers: List<String>, limit: Int): List<String> {
        if (keys.size <= limit) return keys
        val speakers = recentSpeakers.filter { it in keys }.distinct()
        return (speakers + keys.filter { it !in speakers }).take(limit)
    }

    /** The newest speakers first, [speaking] now added, at most [keep] long. */
    fun rememberSpeakers(previous: List<String>, speaking: List<String>, keep: Int = 8): List<String> =
        (speaking + previous.filter { it !in speaking }).take(keep)

    /** Chat messages merged by id, oldest first. */
    fun mergeMessages(current: List<ChatMessage>, incoming: List<ChatMessage>): List<ChatMessage> {
        val byId = LinkedHashMap<String, ChatMessage>()
        (current + incoming).forEach { byId[it.id] = it }
        return byId.values.sortedWith(compareBy<ChatMessage> { it.createdAt ?: Instant.EPOCH }.thenBy { it.id })
    }

    /** An address on one line: street, extra line, postcode and city, state, country. */
    fun formatAddress(address: PostalAddress?): String? {
        if (address == null) return null
        fun joined(vararg parts: String?) = parts.mapNotNull { it?.trim()?.takeIf(String::isNotEmpty) }.joinToString(" ").ifEmpty { null }
        val lines = listOfNotNull(
            joined(address.line1) ?: joined(address.street, address.houseNumber),
            joined(address.line2),
            joined(address.postalCode, address.city),
            joined(address.state),
            joined(address.country),
        )
        return lines.joinToString(", ").ifEmpty { null }
    }

    /** A language code's name in the phone's language (`nl` is "Nederlands"); the code itself for one it doesn't know. */
    fun languageName(code: String?, locale: Locale = Locale.getDefault()): String? {
        val tag = code?.trim()?.takeIf { it.isNotEmpty() } ?: return null
        val name = Locale.forLanguageTag(tag.replace('_', '-')).getDisplayLanguage(locale).ifEmpty { tag }
        return name.replaceFirstChar { it.titlecase(locale) }
    }

    /** A task's status, older values on today's (as WeldCRM maps them). */
    fun taskStatus(raw: String?): String = when (raw) {
        "in-progress" -> "in_progress"
        "in_review" -> "review"
        "blocked" -> "backlog"
        "completed" -> "done"
        "backlog", "todo", "in_progress", "review", "testing", "done", "cancelled" -> raw
        else -> "todo"
    }

    /** What a deal's row says under its name. A closed deal's stage often only repeats its status ("Won"), which the badge says. */
    fun dealLine(deal: PersonDeal, statusLabel: String?): String? {
        val stage = deal.stage?.takeUnless { it.equals(statusLabel, ignoreCase = true) || it.equals(deal.status, ignoreCase = true) }
        return listOfNotNull(stage, deal.company).joinToString(" · ").ifEmpty { null }
    }

    /** A web address someone typed, with `https://` in front when it has no scheme. */
    fun webAddress(text: String): String = text.trim().let { if (SCHEME.containsMatchIn(it)) it else "https://$it" }

    /** Whether [url] is on this server, so the session's headers go with it (and to nowhere else). */
    fun isOnServer(url: String, serverOrigin: String): Boolean {
        val target = runCatching { URI(url) }.getOrNull() ?: return false
        val server = runCatching { URI(serverOrigin) }.getOrNull() ?: return false
        return target.host != null &&
            target.scheme.equals(server.scheme, ignoreCase = true) &&
            target.host.equals(server.host, ignoreCase = true) &&
            target.port == server.port
    }

    /** A name that stays inside its folder: no slashes, no leading dots. */
    fun safeFileName(name: String): String =
        name.replace(Regex("[\\u0000-\\u001f\\u007f/\\\\:*?\"<>|]"), "_").replace(Regex("^\\.+"), "").trim().takeLast(120).ifEmpty { "file" }

    fun isEmail(text: String): Boolean = EMAIL.matches(text.trim())

    /** The next half hour from [now]: a new meeting's default start. */
    fun defaultStart(now: Instant, zone: ZoneId): ZonedDateTime {
        val time = now.atZone(zone).truncatedTo(ChronoUnit.MINUTES)
        val minutes = if (time.minute < 30) 30 - time.minute else 60 - time.minute
        return time.plusMinutes(minutes.toLong())
    }

    private fun decode(segment: String): String = runCatching { URLDecoder.decode(segment, "UTF-8") }.getOrDefault(segment)

    private fun encode(segment: String): String = URLEncoder.encode(segment, "UTF-8").replace("+", "%20")
}
