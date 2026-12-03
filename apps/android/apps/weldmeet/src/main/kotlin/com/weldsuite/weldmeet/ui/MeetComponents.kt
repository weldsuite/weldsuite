package com.weldsuite.weldmeet.ui

import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.outlined.Mic
import androidx.compose.material.icons.outlined.Videocam
import androidx.compose.material3.Icon
import androidx.compose.material3.ListItem
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.res.pluralStringResource
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import com.weldsuite.weldmeet.LastSession
import com.weldsuite.weldmeet.MeetLogic
import com.weldsuite.weldmeet.Meeting
import com.weldsuite.weldmeet.MeetingStatus
import com.weldsuite.weldmeet.R
import java.time.Instant
import java.time.ZoneId
import java.time.format.DateTimeFormatter
import java.time.format.FormatStyle
import java.util.Locale
import org.weldsuite.ui.StatusBadge
import org.weldsuite.ui.Tokens
import org.weldsuite.ui.tagged

@Composable
fun statusLabel(status: MeetingStatus): String? = when (status) {
    MeetingStatus.SCHEDULED -> stringResource(R.string.weldmeet_status_scheduled)
    MeetingStatus.LIVE -> stringResource(R.string.weldmeet_status_in_progress)
    MeetingStatus.COMPLETED -> stringResource(R.string.weldmeet_status_completed)
    MeetingStatus.CANCELLED -> stringResource(R.string.weldmeet_status_cancelled)
    MeetingStatus.FAILED -> stringResource(R.string.weldmeet_status_failed)
    MeetingStatus.OTHER -> null
}

@Composable
fun statusColor(status: MeetingStatus): Color = when (status) {
    MeetingStatus.LIVE -> Tokens.Status.success.current()
    MeetingStatus.SCHEDULED -> Tokens.Status.info.current()
    MeetingStatus.CANCELLED, MeetingStatus.FAILED -> Tokens.Status.danger.current()
    MeetingStatus.COMPLETED, MeetingStatus.OTHER -> Tokens.Palette.mutedForeground.current()
}

@Composable
fun MeetingStatusBadge(status: MeetingStatus, modifier: Modifier = Modifier) {
    val label = statusLabel(status) ?: return
    StatusBadge(label, statusColor(status), modifier)
}

/** A meeting's title; one without a name says so. */
@Composable
fun meetingTitle(meeting: Meeting): String = meeting.title.takeIf { it.isNotBlank() } ?: stringResource(R.string.weldmeet_list_untitled)

/** `45 min`, `1 h 5 min`. */
@Composable
fun durationText(seconds: Int?): String? {
    val (hours, minutes) = MeetLogic.durationParts(seconds) ?: return null
    return if (hours > 0) {
        stringResource(R.string.weldmeet_meeting_duration_hours, hours.toString(), minutes.toString())
    } else {
        stringResource(R.string.weldmeet_meeting_duration_minutes, minutes.toString())
    }
}

private val timeFormat: DateTimeFormatter get() = DateTimeFormatter.ofLocalizedTime(FormatStyle.SHORT).withLocale(Locale.getDefault())
private val dateFormat: DateTimeFormatter get() = DateTimeFormatter.ofLocalizedDate(FormatStyle.MEDIUM).withLocale(Locale.getDefault())

/** `10:00 – 10:30`, or the start alone. */
fun timeRange(start: Instant, end: Instant?, zone: ZoneId = ZoneId.systemDefault()): String {
    val from = timeFormat.format(start.atZone(zone))
    return if (end == null || !end.isAfter(start)) from else "$from – ${timeFormat.format(end.atZone(zone))}"
}

/** `12 Dec 2026, 10:00 – 10:30`. */
fun dateAndTime(start: Instant, end: Instant?, zone: ZoneId = ZoneId.systemDefault()): String =
    "${dateFormat.format(start.atZone(zone))}, ${timeRange(start, end, zone)}"

fun dateOnly(instant: Instant, zone: ZoneId = ZoneId.systemDefault()): String = dateFormat.format(instant.atZone(zone))

/** When a meeting is, as a line under its title. */
@Composable
fun whenText(meeting: Meeting): String {
    val start = meeting.start ?: return stringResource(R.string.weldmeet_meeting_not_scheduled)
    return dateAndTime(start, meeting.end)
}

/** What a past meeting's row says: when it ran, how long, how many joined. */
@Composable
fun historyLine(meeting: Meeting, session: LastSession?): String {
    val at = session?.startedAt ?: meeting.start ?: meeting.createdAt
    val parts = listOfNotNull(
        at?.let { dateAndTime(it, null) },
        durationText(session?.durationSeconds),
        session?.participantCount?.takeIf { it > 0 }?.let { pluralStringResource(R.plurals.weldmeet_history_participants, it, it) },
    )
    return parts.joinToString(" · ")
}

/** The square at the start of a meeting's row: a camera, or a microphone for an audio meeting. */
@Composable
fun MeetingIcon(audioOnly: Boolean, live: Boolean) {
    val tint = if (live) Tokens.Status.success.current() else MaterialTheme.colorScheme.onSurfaceVariant
    Box(
        Modifier.size(40.dp).background(MaterialTheme.colorScheme.surfaceVariant, RoundedCornerShape(Tokens.Radius.medium)),
        contentAlignment = Alignment.Center,
    ) {
        Icon(if (audioOnly) Icons.Outlined.Mic else Icons.Outlined.Videocam, contentDescription = null, tint = tint, modifier = Modifier.size(20.dp))
    }
}

/** A meeting in a list. */
@Composable
fun MeetingRow(meeting: Meeting, supporting: String, onClick: () -> Unit, trailing: (@Composable () -> Unit)? = null) {
    ListItem(
        headlineContent = { Text(meetingTitle(meeting), maxLines = 1, overflow = TextOverflow.Ellipsis) },
        supportingContent = {
            Row(verticalAlignment = Alignment.CenterVertically) {
                Text(supporting, maxLines = 1, overflow = TextOverflow.Ellipsis, modifier = Modifier.weight(1f, fill = false))
            }
        },
        leadingContent = { MeetingIcon(meeting.audioOnly, meeting.status == MeetingStatus.LIVE) },
        trailingContent = trailing,
        modifier = Modifier.clickable(onClick = onClick).tagged("meeting-row"),
    )
}

/** A group's title in a list. */
@Composable
fun ListHeader(text: String) {
    Text(
        text,
        style = MaterialTheme.typography.labelLarge,
        color = MaterialTheme.colorScheme.onSurfaceVariant,
        modifier = Modifier.padding(start = Tokens.Spacing.l, end = Tokens.Spacing.l, top = Tokens.Spacing.l, bottom = Tokens.Spacing.xs),
    )
}
