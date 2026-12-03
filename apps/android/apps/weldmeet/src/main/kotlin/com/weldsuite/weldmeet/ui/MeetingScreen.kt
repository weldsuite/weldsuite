package com.weldsuite.weldmeet.ui

import android.content.ClipData
import android.content.ClipboardManager
import android.content.Context
import android.content.Intent
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.WindowInsets
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.LazyListScope
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.filled.ArrowBack
import androidx.compose.material.icons.outlined.ContentCopy
import androidx.compose.material.icons.outlined.Edit
import androidx.compose.material.icons.outlined.Headphones
import androidx.compose.material.icons.outlined.Link
import androidx.compose.material.icons.outlined.PersonAdd
import androidx.compose.material.icons.outlined.PlayCircle
import androidx.compose.material.icons.outlined.Share
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.ListItem
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Scaffold
import androidx.compose.material3.Switch
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.material3.TopAppBar
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.text.style.TextOverflow
import androidx.core.net.toUri
import com.weldsuite.weldmeet.ChatMessage
import com.weldsuite.weldmeet.MeetLogic
import com.weldsuite.weldmeet.MeetRepository
import com.weldsuite.weldmeet.Meeting
import com.weldsuite.weldmeet.MeetingStatus
import com.weldsuite.weldmeet.R
import com.weldsuite.weldmeet.Recording
import com.weldsuite.weldmeet.RecordingStatus
import com.weldsuite.weldmeet.Transcript
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.launch
import org.weldsuite.core.AppEnvironment
import org.weldsuite.ui.Avatar
import org.weldsuite.ui.Button
import org.weldsuite.ui.LoadErrorState
import org.weldsuite.ui.OutlinedButton
import org.weldsuite.ui.RealtimeRefresh
import org.weldsuite.ui.Tokens
import org.weldsuite.ui.tagged

/** What a past meeting left behind: its recording, transcript and chat. */
private data class Afterwards(val recording: Recording?, val transcript: Transcript?, val chat: List<ChatMessage>)

/**
 * One meeting (the web's `$meetingId` page): when it is, the code to share,
 * who's invited, Join or Start; for the organizer renaming, the waiting
 * room, inviting and cancelling; once it's over its recording, transcript
 * and chat.
 */
@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun MeetingScreen(
    env: AppEnvironment,
    repository: MeetRepository,
    id: String,
    userId: String,
    workspaceId: String,
    onBack: () -> Unit,
    onJoin: (String) -> Unit,
    notify: (String) -> Unit,
) {
    val context = LocalContext.current
    val scope = rememberCoroutineScope()
    var meeting by remember { mutableStateOf<Meeting?>(null) }
    var error by remember { mutableStateOf<Throwable?>(null) }
    var afterwards by remember { mutableStateOf<Afterwards?>(null) }
    var renaming by remember { mutableStateOf(false) }
    var inviting by remember { mutableStateOf(false) }
    var cancelling by remember { mutableStateOf(false) }
    val failed = stringResource(R.string.weldmeet_meeting_action_failed)

    suspend fun load() {
        try {
            val loaded = repository.meeting(id)
            meeting = loaded
            error = null
            if (loaded.status == MeetingStatus.COMPLETED || loaded.status == MeetingStatus.FAILED) {
                val recording = runCatching { repository.recording(id) }.getOrNull()
                val transcript = runCatching { repository.transcript(id) }.getOrNull()
                val chat = runCatching { repository.messages(id) }.getOrDefault(emptyList())
                afterwards = Afterwards(recording, transcript, chat)
            }
        } catch (cancelled: CancellationException) {
            throw cancelled
        } catch (failure: Exception) {
            error = failure
        }
    }

    /** Runs a change, then reloads; [done] is the toast for it. */
    fun change(done: String?, block: suspend () -> Unit) {
        scope.launch {
            try {
                block()
                done?.let(notify)
                load()
            } catch (cancelled: CancellationException) {
                throw cancelled
            } catch (_: Exception) {
                notify(failed)
            }
        }
    }

    LaunchedEffect(id) { load() }
    RealtimeRefresh(env, listOf("meeting")) { load() }

    val current = meeting
    val organizes = current?.isOrganizer(userId) == true
    Scaffold(
        topBar = {
            TopAppBar(
                title = { Text(stringResource(R.string.weldmeet_meeting_title)) },
                navigationIcon = {
                    IconButton(onClick = onBack, modifier = Modifier.tagged("meeting-back")) {
                        Icon(Icons.AutoMirrored.Filled.ArrowBack, contentDescription = null)
                    }
                },
                actions = {
                    if (organizes && current?.canJoin == true) {
                        IconButton(onClick = { renaming = true }, modifier = Modifier.tagged("meeting-rename")) {
                            Icon(Icons.Outlined.Edit, contentDescription = stringResource(R.string.weldmeet_meeting_rename))
                        }
                    }
                },
            )
        },
        contentWindowInsets = WindowInsets(0, 0, 0, 0),
    ) { padding ->
        when {
            current == null && error != null -> LoadErrorState(error, onRetry = { scope.launch { load() } }, modifier = Modifier.padding(padding))
            current == null -> Centered { InlineProgress() }
            else -> LazyColumn(Modifier.padding(padding).fillMaxSize().tagged("meeting")) {
                header(current, organizes, onJoin)
                current.joinCode?.let { code -> joinCode(context, code, current, workspaceId, env.serverOrigin, notify) }
                people(current, userId, organizes, onInvite = { inviting = true })
                if (organizes && current.canJoin) {
                    item("waiting-room") {
                        ListItem(
                            headlineContent = { Text(stringResource(R.string.weldmeet_meeting_waiting_room)) },
                            supportingContent = { Text(stringResource(R.string.weldmeet_meeting_waiting_room_hint)) },
                            trailingContent = {
                                Switch(
                                    checked = current.waitingRoom,
                                    onCheckedChange = { on -> change(null) { repository.setWaitingRoom(id, on) } },
                                    modifier = Modifier.tagged("meeting-waiting-room"),
                                )
                            },
                        )
                    }
                }
                afterwards?.let { past -> afterwards(context, past) }
                if (organizes && current.status == MeetingStatus.SCHEDULED) {
                    item("cancel") {
                        TextButton(
                            onClick = { cancelling = true },
                            modifier = Modifier.fillMaxWidth().padding(Tokens.Spacing.l).tagged("meeting-cancel"),
                        ) { Text(stringResource(R.string.weldmeet_meeting_cancel), color = Tokens.Status.danger.current()) }
                    }
                }
            }
        }
    }

    if (renaming && current != null) {
        TextDialog(
            title = stringResource(R.string.weldmeet_meeting_rename_title),
            label = stringResource(R.string.weldmeet_meeting_name_label),
            initial = current.title,
            confirm = stringResource(org.weldsuite.core.R.string.core_common_save),
            tag = "rename",
            onDismiss = { renaming = false },
            onConfirm = { title ->
                renaming = false
                if (title.isNotBlank()) change(context.getString(R.string.weldmeet_meeting_renamed)) { repository.rename(id, title) }
            },
        )
    }
    if (inviting) {
        TextDialog(
            title = stringResource(R.string.weldmeet_meeting_invite),
            label = stringResource(R.string.weldmeet_meeting_invite_email),
            hint = stringResource(R.string.weldmeet_meeting_invite_hint),
            initial = "",
            confirm = stringResource(R.string.weldmeet_meeting_invite_send),
            tag = "invite",
            email = true,
            validate = { MeetLogic.isEmail(it) },
            invalid = stringResource(R.string.weldmeet_meeting_invalid_email),
            onDismiss = { inviting = false },
            onConfirm = { email ->
                inviting = false
                change(context.getString(R.string.weldmeet_meeting_invited)) { repository.invite(id, email) }
            },
        )
    }
    if (cancelling) {
        AlertDialog(
            onDismissRequest = { cancelling = false },
            modifier = Modifier.windowTags(),
            title = { Text(stringResource(R.string.weldmeet_meeting_cancel_title)) },
            text = { Text(stringResource(R.string.weldmeet_meeting_cancel_message)) },
            confirmButton = {
                TextButton(
                    onClick = {
                        cancelling = false
                        change(context.getString(R.string.weldmeet_meeting_cancelled)) { repository.cancel(id) }
                    },
                    modifier = Modifier.tagged("cancel-confirm"),
                ) { Text(stringResource(R.string.weldmeet_meeting_cancel), color = Tokens.Status.danger.current()) }
            },
            dismissButton = {
                TextButton(onClick = { cancelling = false }) { Text(stringResource(R.string.weldmeet_meeting_cancel_keep)) }
            },
        )
    }
}

private fun LazyListScope.header(meeting: Meeting, organizes: Boolean, onJoin: (String) -> Unit) {
    item("header") {
        Column(Modifier.fillMaxWidth().padding(Tokens.Spacing.l), verticalArrangement = Arrangement.spacedBy(Tokens.Spacing.s)) {
            Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(Tokens.Spacing.s)) {
                Text(meetingTitle(meeting), style = MaterialTheme.typography.headlineSmall, modifier = Modifier.weight(1f, fill = false).tagged("meeting-title"))
                MeetingStatusBadge(meeting.status)
            }
            Text(whenText(meeting), color = MaterialTheme.colorScheme.onSurfaceVariant)
            meeting.description?.let { Text(it, style = MaterialTheme.typography.bodyMedium) }
            if (meeting.canJoin) {
                val label = if (organizes && meeting.status != MeetingStatus.LIVE) R.string.weldmeet_meeting_start else R.string.weldmeet_meeting_join
                Button(onClick = { onJoin(meeting.id) }, modifier = Modifier.fillMaxWidth().padding(top = Tokens.Spacing.s).tagged("meeting-join")) {
                    Text(stringResource(label))
                }
            }
        }
    }
}

private fun LazyListScope.joinCode(context: Context, code: String, meeting: Meeting, workspaceId: String, origin: String, notify: (String) -> Unit) {
    item("code") {
        val link = MeetLogic.shareLink(origin, workspaceId, code)
        ListHeader(stringResource(R.string.weldmeet_meeting_join_code))
        ListItem(
            headlineContent = { Text(code, fontFamily = FontFamily.Monospace, modifier = Modifier.tagged("meeting-code")) },
            trailingContent = {
                Row {
                    IconButton(
                        onClick = {
                            copy(context, code)
                            notify(context.getString(R.string.weldmeet_meeting_code_copied))
                        },
                        modifier = Modifier.tagged("meeting-copy-code"),
                    ) { Icon(Icons.Outlined.ContentCopy, contentDescription = stringResource(R.string.weldmeet_meeting_copy_code)) }
                    IconButton(
                        onClick = {
                            copy(context, link)
                            notify(context.getString(R.string.weldmeet_meeting_link_copied))
                        },
                        modifier = Modifier.tagged("meeting-copy-link"),
                    ) { Icon(Icons.Outlined.Link, contentDescription = stringResource(R.string.weldmeet_meeting_copy_link)) }
                    IconButton(
                        onClick = {
                            val text = context.getString(R.string.weldmeet_meeting_share_text, meeting.title, link)
                            val send = Intent(Intent.ACTION_SEND).setType("text/plain").putExtra(Intent.EXTRA_TEXT, text)
                            runCatching { context.startActivity(Intent.createChooser(send, null)) }
                        },
                        modifier = Modifier.tagged("meeting-share"),
                    ) { Icon(Icons.Outlined.Share, contentDescription = stringResource(R.string.weldmeet_meeting_share)) }
                }
            },
        )
    }
}

private fun LazyListScope.people(meeting: Meeting, userId: String, organizes: Boolean, onInvite: () -> Unit) {
    item("organizer") {
        ListHeader(stringResource(R.string.weldmeet_meeting_organizer))
        val you = stringResource(R.string.weldmeet_meeting_you)
        val name = if (meeting.organizerId == userId) you else meeting.organizerName.orEmpty()
        ListItem(
            headlineContent = { Text(name) },
            leadingContent = { Avatar(meeting.organizerName, meeting.organizerAvatar) },
        )
    }
    val others = meeting.attendees.filter { !it.isOrganizer && it.userId != meeting.organizerId }
    item("attendees-title") { ListHeader(stringResource(R.string.weldmeet_meeting_attendees)) }
    if (others.isEmpty()) {
        item("attendees-none") {
            Text(
                stringResource(R.string.weldmeet_meeting_no_attendees),
                color = MaterialTheme.colorScheme.onSurfaceVariant,
                modifier = Modifier.padding(horizontal = Tokens.Spacing.l, vertical = Tokens.Spacing.s),
            )
        }
    }
    others.forEachIndexed { index, attendee ->
        item("attendee-$index") {
            ListItem(
                headlineContent = { Text(attendee.label, maxLines = 1, overflow = TextOverflow.Ellipsis) },
                supportingContent = attendee.email?.takeIf { attendee.name != null }?.let { email -> { Text(email) } },
                leadingContent = { Avatar(attendee.label, attendee.avatar) },
            )
        }
    }
    if (organizes && meeting.canJoin) {
        item("invite") {
            ListItem(
                headlineContent = { Text(stringResource(R.string.weldmeet_meeting_invite)) },
                leadingContent = { Icon(Icons.Outlined.PersonAdd, contentDescription = null) },
                modifier = Modifier.clickable(onClick = onInvite).tagged("meeting-invite"),
            )
        }
    }
}

private fun LazyListScope.afterwards(context: Context, past: Afterwards) {
    val recording = past.recording
    if (recording != null) {
        item("recording") {
            ListHeader(stringResource(R.string.weldmeet_recording_title))
            when (recording.status) {
                RecordingStatus.READY -> Column {
                    recording.videoUrl?.let { url ->
                        ListItem(
                            headlineContent = { Text(stringResource(R.string.weldmeet_recording_play)) },
                            supportingContent = durationText(recording.durationSeconds)?.let { d -> { Text(d) } },
                            leadingContent = { Icon(Icons.Outlined.PlayCircle, contentDescription = null) },
                            modifier = Modifier.clickable { open(context, url) }.tagged("recording-play"),
                        )
                    }
                    recording.audioUrl?.let { url ->
                        ListItem(
                            headlineContent = { Text(stringResource(R.string.weldmeet_recording_listen)) },
                            leadingContent = { Icon(Icons.Outlined.Headphones, contentDescription = null) },
                            modifier = Modifier.clickable { open(context, url) }.tagged("recording-listen"),
                        )
                    }
                }
                RecordingStatus.RECORDING -> Note(stringResource(R.string.weldmeet_recording_recording))
                RecordingStatus.PROCESSING, RecordingStatus.OTHER -> Note(stringResource(R.string.weldmeet_recording_processing))
                RecordingStatus.FAILED -> Note(stringResource(R.string.weldmeet_recording_failed))
            }
        }
    }
    val transcript = past.transcript
    if (transcript != null) {
        item("transcript") { TranscriptSection(transcript) }
    }
    item("chat-title") { ListHeader(stringResource(R.string.weldmeet_meeting_chat_history)) }
    if (past.chat.isEmpty()) {
        item("chat-none") { Note(stringResource(R.string.weldmeet_meeting_no_chat)) }
    }
    past.chat.forEach { message ->
        item("chat-${message.id}") { ChatBubble(message, mine = false) }
    }
}

@Composable
private fun TranscriptSection(transcript: Transcript) {
    var expanded by remember { mutableStateOf(false) }
    Column {
        ListHeader(stringResource(R.string.weldmeet_transcript_title))
        when {
            transcript.isFailed -> Note(stringResource(R.string.weldmeet_transcript_failed))
            !transcript.isDone -> Note(stringResource(R.string.weldmeet_transcript_processing))
            else -> {
                transcript.summary?.let { summary ->
                    Text(
                        stringResource(R.string.weldmeet_transcript_summary),
                        style = MaterialTheme.typography.titleSmall,
                        modifier = Modifier.padding(horizontal = Tokens.Spacing.l),
                    )
                    Text(summary, modifier = Modifier.padding(horizontal = Tokens.Spacing.l, vertical = Tokens.Spacing.s).tagged("transcript-summary"))
                }
                if (transcript.lines.isEmpty()) {
                    Note(stringResource(R.string.weldmeet_transcript_empty))
                } else if (!expanded) {
                    OutlinedButton(
                        onClick = { expanded = true },
                        modifier = Modifier.padding(horizontal = Tokens.Spacing.l).tagged("transcript-show"),
                    ) { Text(stringResource(R.string.weldmeet_transcript_show)) }
                } else {
                    val speaker = stringResource(R.string.weldmeet_transcript_speaker)
                    transcript.lines.forEach { line ->
                        Column(Modifier.padding(horizontal = Tokens.Spacing.l, vertical = Tokens.Spacing.xs)) {
                            val at = line.startSeconds?.let { MeetLogic.clock(it.toLong()) }
                            Text(
                                listOfNotNull(line.speaker ?: speaker, at).joinToString(" · "),
                                style = MaterialTheme.typography.labelMedium,
                                color = MaterialTheme.colorScheme.onSurfaceVariant,
                            )
                            Text(line.text, style = MaterialTheme.typography.bodyMedium)
                        }
                    }
                }
            }
        }
    }
}

@Composable
private fun Note(text: String) {
    Text(
        text,
        color = MaterialTheme.colorScheme.onSurfaceVariant,
        modifier = Modifier.padding(horizontal = Tokens.Spacing.l, vertical = Tokens.Spacing.s),
    )
}

/** A dialog with one text field: renaming, an e-mail address to invite. */
@Composable
fun TextDialog(
    title: String,
    label: String,
    initial: String,
    confirm: String,
    tag: String,
    onDismiss: () -> Unit,
    onConfirm: (String) -> Unit,
    hint: String? = null,
    email: Boolean = false,
    validate: (String) -> Boolean = { it.isNotBlank() },
    invalid: String? = null,
) {
    var text by remember { mutableStateOf(initial) }
    var tried by remember { mutableStateOf(false) }
    val ok = validate(text)
    AlertDialog(
        onDismissRequest = onDismiss,
        modifier = Modifier.windowTags(),
        title = { Text(title) },
        text = {
            Column(verticalArrangement = Arrangement.spacedBy(Tokens.Spacing.s)) {
                hint?.let { Text(it, color = MaterialTheme.colorScheme.onSurfaceVariant) }
                OutlinedTextField(
                    value = text,
                    onValueChange = { text = it },
                    label = { Text(label) },
                    singleLine = true,
                    isError = tried && !ok,
                    supportingText = if (tried && !ok && invalid != null) ({ Text(invalid) }) else null,
                    keyboardOptions = if (email) KeyboardOptions(keyboardType = KeyboardType.Email) else KeyboardOptions.Default,
                    modifier = Modifier.fillMaxWidth().tagged("$tag-field"),
                )
            }
        },
        confirmButton = {
            TextButton(
                onClick = {
                    tried = true
                    if (ok) onConfirm(text.trim())
                },
                modifier = Modifier.tagged("$tag-confirm"),
            ) { Text(confirm) }
        },
        dismissButton = {
            TextButton(onClick = onDismiss) { Text(stringResource(org.weldsuite.core.R.string.core_common_cancel)) }
        },
    )
}

private fun copy(context: Context, text: String) {
    context.getSystemService(ClipboardManager::class.java)?.setPrimaryClip(ClipData.newPlainText(text, text))
}

private fun open(context: Context, url: String) {
    runCatching { context.startActivity(Intent(Intent.ACTION_VIEW, url.toUri())) }
}
