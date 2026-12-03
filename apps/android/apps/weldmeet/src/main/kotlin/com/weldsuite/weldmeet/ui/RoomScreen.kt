package com.weldsuite.weldmeet.ui

import android.Manifest
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.net.Uri
import android.os.SystemClock
import android.provider.Settings
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxHeight
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.imePadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.systemBarsPadding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.LazyRow
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.lazy.rememberLazyListState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.filled.Chat
import androidx.compose.material.icons.automirrored.filled.Send
import androidx.compose.material.icons.automirrored.filled.VolumeUp
import androidx.compose.material.icons.filled.Bluetooth
import androidx.compose.material.icons.filled.CallEnd
import androidx.compose.material.icons.filled.Cameraswitch
import androidx.compose.material.icons.filled.Check
import androidx.compose.material.icons.filled.Headset
import androidx.compose.material.icons.filled.KeyboardArrowDown
import androidx.compose.material.icons.filled.Mic
import androidx.compose.material.icons.filled.MicOff
import androidx.compose.material.icons.filled.People
import androidx.compose.material.icons.filled.PhoneInTalk
import androidx.compose.material.icons.filled.Videocam
import androidx.compose.material.icons.filled.VideocamOff
import androidx.compose.material3.Badge
import androidx.compose.material3.BadgedBox
import androidx.compose.material3.ButtonDefaults
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.DropdownMenu
import androidx.compose.material3.DropdownMenuItem
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.FilledIconButton
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.IconButtonDefaults
import androidx.compose.material3.ListItem
import androidx.compose.material3.ListItemDefaults
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.material3.rememberModalBottomSheetState
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableLongStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.LocalView
import androidx.compose.ui.res.pluralStringResource
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.core.content.ContextCompat
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import com.weldsuite.weldmeet.MeetLogic
import com.weldsuite.weldmeet.R
import com.weldsuite.weldmeet.WaitingGuest
import com.weldsuite.weldmeet.room.MeetingRoom
import com.weldsuite.weldmeet.room.RoomPhase
import com.weldsuite.weldmeet.room.RoomProblem
import com.weldsuite.weldmeet.room.RoomState
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch
import org.weldsuite.call.AudioRoute
import org.weldsuite.call.CallParticipant
import org.weldsuite.call.CallRoom
import org.weldsuite.call.CallVideoView
import org.weldsuite.ui.Avatar
import org.weldsuite.ui.Button
import org.weldsuite.ui.EmptyState
import org.weldsuite.ui.MessageAction
import org.weldsuite.ui.MessageScreen
import org.weldsuite.ui.ModalBottomSheet
import org.weldsuite.ui.OutlinedButton
import org.weldsuite.ui.Tokens
import org.weldsuite.ui.tagged

private val ROOM_PERMISSIONS = listOf(Manifest.permission.RECORD_AUDIO, Manifest.permission.CAMERA)

/** At most this many tiles in the grid; the most recent speakers win a place. */
private const val MAX_TILES = 6

/** A video tile's background, dark in both themes like any video call. */
private val TileColor = Color(0xFF202124)

private enum class RoomSheet { PEOPLE, CHAT, WAITING, LEAVE }

/**
 * A meeting's room (the web's `$meetingId/room`, on LiveKit, ADR MEET-007):
 * asks for the microphone and camera, joins, and shows the grid, the
 * controls, the people, the chat and, for the host, the waiting room. Back
 * leaves the screen but not the meeting, which goes on in [MeetingRoom].
 */
@Composable
fun RoomScreen(room: MeetingRoom, meetingId: String, userId: String, onClose: () -> Unit, notify: (String) -> Unit) {
    val context = LocalContext.current
    val state by room.state.collectAsStateWithLifecycle()
    var asked by rememberSaveable { mutableStateOf(false) }
    var seen by remember { mutableStateOf(false) }

    fun join() {
        val now = room.state.value
        // Not again after it ended or failed here (a rotated screen).
        if (now.meetingId == meetingId && (now.phase == RoomPhase.ENDED || now.phase == RoomPhase.FAILED)) return
        room.enter(meetingId, userId)
    }

    val launcher = rememberLauncherForActivityResult(ActivityResultContracts.RequestMultiplePermissions()) {
        room.permissionsChanged()
        join()
    }
    LaunchedEffect(meetingId) {
        val missing = ROOM_PERMISSIONS.filter { ContextCompat.checkSelfPermission(context, it) != PackageManager.PERMISSION_GRANTED }
        if (missing.isNotEmpty() && !asked) {
            asked = true
            launcher.launch(missing.toTypedArray())
        } else {
            join()
        }
    }
    // Left, ended for everyone, or the ended screen closed: back to where the person came from.
    LaunchedEffect(state.meetingId, state.phase) {
        if (state.meetingId == meetingId && state.phase != RoomPhase.IDLE) {
            seen = true
        } else if (seen && state.phase == RoomPhase.IDLE) {
            onClose()
        }
    }
    // A meeting keeps the screen on.
    val view = LocalView.current
    DisposableEffect(view) {
        view.keepScreenOn = true
        onDispose { view.keepScreenOn = false }
    }

    val mine = state.meetingId == meetingId
    val close = stringResource(org.weldsuite.core.R.string.core_common_close)
    Surface(Modifier.fillMaxSize().tagged("room"), color = MaterialTheme.colorScheme.background) {
        when {
            !mine || state.phase == RoomPhase.IDLE || state.phase == RoomPhase.JOINING -> MessageScreen(
                title = stringResource(R.string.weldmeet_room_connecting),
                description = state.title.takeIf { mine && it.isNotBlank() },
                secondary = MessageAction(stringResource(R.string.weldmeet_room_leave), "room-cancel") { room.leave() },
                header = { CircularProgressIndicator() },
            )
            state.phase == RoomPhase.WAITING_FOR_HOST -> MessageScreen(
                title = stringResource(R.string.weldmeet_room_waiting_for_host),
                description = stringResource(R.string.weldmeet_room_waiting_for_host_hint),
                secondary = MessageAction(stringResource(R.string.weldmeet_room_leave), "room-cancel") { room.leave() },
                header = { CircularProgressIndicator() },
                modifier = Modifier.tagged("room-waiting-for-host"),
            )
            state.phase == RoomPhase.FAILED -> MessageScreen(
                title = stringResource(
                    when (state.problem) {
                        RoomProblem.UNJOINABLE -> R.string.weldmeet_room_unjoinable
                        RoomProblem.LOCKED -> R.string.weldmeet_room_locked
                        RoomProblem.FAILED, null -> R.string.weldmeet_room_failed
                    },
                ),
                description = null,
                primary = MessageAction(close, "room-close") { room.dismiss() },
                modifier = Modifier.tagged("room-failed"),
            )
            state.phase == RoomPhase.ENDED -> MessageScreen(
                title = stringResource(R.string.weldmeet_room_ended),
                description = state.title.takeIf { it.isNotBlank() },
                primary = MessageAction(close, "room-close") { room.dismiss() },
                modifier = Modifier.tagged("room-ended"),
            )
            else -> InRoom(room, state, userId, onMinimize = onClose, notify = notify)
        }
    }
}

@OptIn(ExperimentalMaterial3Api::class)
@Composable
private fun InRoom(room: MeetingRoom, state: RoomState, userId: String, onMinimize: () -> Unit, notify: (String) -> Unit) {
    val context = LocalContext.current
    val scope = rememberCoroutineScope()
    var sheet by remember { mutableStateOf<RoomSheet?>(null) }
    val failed = stringResource(R.string.weldmeet_meeting_action_failed)

    Column(Modifier.fillMaxSize().systemBarsPadding()) {
        TopBar(state, onMinimize = onMinimize, onPeople = { sheet = RoomSheet.PEOPLE }, onChat = { sheet = RoomSheet.CHAT })
        if (state.reconnecting) {
            Banner(stringResource(R.string.weldmeet_room_reconnecting), Tokens.Status.warning.current(), "room-reconnecting")
        }
        if (state.isHost && state.waiting.isNotEmpty()) {
            val count = state.waiting.size
            Banner(pluralStringResource(R.plurals.weldmeet_room_waiting, count, count), Tokens.Status.info.current(), "room-waiting") {
                sheet = RoomSheet.WAITING
            }
        }
        if (state.micDenied) {
            Banner(stringResource(R.string.weldmeet_room_mic_denied), Tokens.Status.danger.current(), "room-mic-denied") { openAppSettings(context) }
        } else if (state.cameraDenied) {
            Banner(stringResource(R.string.weldmeet_room_camera_denied), Tokens.Status.warning.current(), "room-camera-denied") { openAppSettings(context) }
        }
        Stage(room.callRoom, state, Modifier.weight(1f).fillMaxWidth())
        Controls(room, state, onLeave = { if (state.isHost) sheet = RoomSheet.LEAVE else room.leave() })
    }

    when (sheet) {
        RoomSheet.PEOPLE -> ModalBottomSheet(onDismissRequest = { sheet = null }) { People(state) }
        RoomSheet.CHAT -> ModalBottomSheet(
            onDismissRequest = { sheet = null },
            sheetState = rememberModalBottomSheetState(skipPartiallyExpanded = true),
        ) {
            Chat(room, state, userId, notify)
        }
        RoomSheet.WAITING -> ModalBottomSheet(onDismissRequest = { sheet = null }) {
            Waiting(state.waiting) { guest, admit ->
                scope.launch { if (!room.decide(guest, admit)) notify(failed) }
            }
        }
        RoomSheet.LEAVE -> ModalBottomSheet(onDismissRequest = { sheet = null }) {
            Column(
                Modifier.fillMaxWidth().padding(horizontal = Tokens.Spacing.l).padding(bottom = Tokens.Spacing.xl),
                verticalArrangement = Arrangement.spacedBy(Tokens.Spacing.m),
            ) {
                Text(stringResource(R.string.weldmeet_room_end_title), style = MaterialTheme.typography.titleMedium)
                Text(stringResource(R.string.weldmeet_room_end_message), color = MaterialTheme.colorScheme.onSurfaceVariant)
                OutlinedButton(
                    onClick = {
                        sheet = null
                        room.leave()
                    },
                    modifier = Modifier.fillMaxWidth().tagged("room-leave-confirm"),
                ) { Text(stringResource(R.string.weldmeet_room_leave_meeting)) }
                Button(
                    onClick = {
                        sheet = null
                        scope.launch { if (!room.endForAll()) notify(failed) }
                    },
                    colors = ButtonDefaults.buttonColors(containerColor = Tokens.Status.danger.current(), contentColor = Color.White),
                    modifier = Modifier.fillMaxWidth().tagged("room-end-all"),
                ) { Text(stringResource(R.string.weldmeet_room_end_for_all)) }
            }
        }
        null -> Unit
    }
}

@Composable
private fun TopBar(state: RoomState, onMinimize: () -> Unit, onPeople: () -> Unit, onChat: () -> Unit) {
    var now by remember { mutableLongStateOf(SystemClock.elapsedRealtime()) }
    LaunchedEffect(state.joinedAt) {
        while (true) {
            now = SystemClock.elapsedRealtime()
            delay(1_000)
        }
    }
    val elapsed = state.joinedAt?.let { (now - it) / 1_000 } ?: 0L
    Row(
        Modifier.fillMaxWidth().padding(horizontal = Tokens.Spacing.xs, vertical = Tokens.Spacing.xs),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        // Out of the room, not out of the meeting.
        IconButton(onClick = onMinimize, modifier = Modifier.tagged("room-minimize")) {
            Icon(Icons.Filled.KeyboardArrowDown, contentDescription = stringResource(R.string.weldmeet_room_minimize))
        }
        Column(Modifier.weight(1f)) {
            Text(
                state.title.ifBlank { stringResource(R.string.weldmeet_list_untitled) },
                style = MaterialTheme.typography.titleMedium,
                maxLines = 1,
                overflow = TextOverflow.Ellipsis,
                modifier = Modifier.tagged("room-title"),
            )
            Text(
                MeetLogic.clock(elapsed),
                style = MaterialTheme.typography.labelMedium,
                fontFamily = FontFamily.Monospace,
                color = MaterialTheme.colorScheme.onSurfaceVariant,
                modifier = Modifier.tagged("room-clock"),
            )
        }
        IconButton(onClick = onPeople, modifier = Modifier.tagged("room-people")) {
            BadgedBox(badge = { Badge { Text(state.participants.size.toString()) } }) {
                Icon(Icons.Filled.People, contentDescription = stringResource(R.string.weldmeet_room_people))
            }
        }
        IconButton(onClick = onChat, modifier = Modifier.tagged("room-chat")) {
            BadgedBox(badge = { if (state.unread > 0) Badge { Text(state.unread.toString()) } }) {
                Icon(Icons.AutoMirrored.Filled.Chat, contentDescription = stringResource(R.string.weldmeet_room_chat))
            }
        }
    }
}

@Composable
private fun Banner(text: String, color: Color, tag: String, onClick: (() -> Unit)? = null) {
    Text(
        text,
        style = MaterialTheme.typography.bodyMedium,
        color = Color.White,
        modifier = Modifier
            .fillMaxWidth()
            .padding(horizontal = Tokens.Spacing.l, vertical = Tokens.Spacing.xs)
            .clip(RoundedCornerShape(Tokens.Radius.medium))
            .background(color)
            .then(if (onClick != null) Modifier.clickable(onClick = onClick) else Modifier)
            .padding(horizontal = Tokens.Spacing.m, vertical = Tokens.Spacing.s)
            .tagged(tag),
    )
}

/** A screen someone shares, large, with everyone in a strip under it; else the grid. */
@Composable
private fun Stage(callRoom: CallRoom?, state: RoomState, modifier: Modifier) {
    val people = state.participants
    val sharer = state.sharer
    val screen = sharer?.screen
    Box(modifier.padding(Tokens.Spacing.s)) {
        if (sharer != null && screen != null && callRoom != null) {
            Column(Modifier.fillMaxSize(), verticalArrangement = Arrangement.spacedBy(Tokens.Spacing.s)) {
                Box(Modifier.weight(1f).fillMaxWidth().clip(RoundedCornerShape(Tokens.Radius.large)).background(TileColor).tagged("room-screen")) {
                    CallVideoView(callRoom, screen, mirror = false, modifier = Modifier.fillMaxSize(), fit = true)
                    NameLabel(stringResource(R.string.weldmeet_room_sharing, displayName(sharer)), micOn = true, Modifier.align(Alignment.BottomStart))
                }
                LazyRow(Modifier.height(96.dp).fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(Tokens.Spacing.s)) {
                    items(people, key = { it.key }) { person ->
                        Tile(callRoom, person, state.frontCamera, Modifier.width(128.dp).fillMaxHeight())
                    }
                }
            }
        } else {
            val keys = MeetLogic.stageOrder(people.map { it.key }, state.recentSpeakers, MAX_TILES)
            val shown = keys.mapNotNull { key -> people.firstOrNull { it.key == key } }
            val columns = MeetLogic.gridColumns(shown.size)
            Column(Modifier.fillMaxSize(), verticalArrangement = Arrangement.spacedBy(Tokens.Spacing.s)) {
                shown.chunked(columns).forEach { row ->
                    Row(Modifier.weight(1f).fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(Tokens.Spacing.s)) {
                        row.forEach { person -> Tile(callRoom, person, state.frontCamera, Modifier.weight(1f).fillMaxHeight()) }
                        if (row.size < columns) Spacer(Modifier.weight(1f))
                    }
                }
            }
        }
        if (people.none { !it.isLocal }) {
            Surface(
                shape = RoundedCornerShape(Tokens.Radius.large),
                color = MaterialTheme.colorScheme.surfaceContainerHigh,
                modifier = Modifier.align(Alignment.BottomCenter).padding(Tokens.Spacing.m).tagged("room-alone"),
            ) {
                Column(Modifier.padding(Tokens.Spacing.m), verticalArrangement = Arrangement.spacedBy(Tokens.Spacing.xs)) {
                    Text(stringResource(R.string.weldmeet_room_alone), style = MaterialTheme.typography.titleSmall)
                    state.joinCode?.let { code ->
                        Text(stringResource(R.string.weldmeet_room_alone_hint, code), color = MaterialTheme.colorScheme.onSurfaceVariant)
                    }
                }
            }
        }
    }
}

/** One person: their camera, else their avatar; a green edge while they speak. */
@Composable
private fun Tile(callRoom: CallRoom?, person: CallParticipant, frontCamera: Boolean, modifier: Modifier) {
    val shape = RoundedCornerShape(Tokens.Radius.large)
    val camera = person.camera
    val name = displayName(person)
    Box(
        modifier
            .clip(shape)
            .background(TileColor)
            .then(if (person.speaking) Modifier.border(3.dp, Tokens.Status.success.current(), shape) else Modifier)
            .tagged("room-tile"),
        contentAlignment = Alignment.Center,
    ) {
        if (camera != null && callRoom != null) {
            CallVideoView(callRoom, camera, mirror = person.isLocal && frontCamera, modifier = Modifier.fillMaxSize())
        } else {
            Avatar(name, size = 64.dp)
        }
        NameLabel(name, person.micOn, Modifier.align(Alignment.BottomStart))
    }
}

@Composable
private fun NameLabel(text: String, micOn: Boolean, modifier: Modifier) {
    Row(
        modifier
            .padding(Tokens.Spacing.s)
            .clip(RoundedCornerShape(Tokens.Radius.small))
            .background(Color.Black.copy(alpha = 0.55f))
            .padding(horizontal = Tokens.Spacing.s, vertical = 2.dp),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(Tokens.Spacing.xs),
    ) {
        if (!micOn) {
            Icon(Icons.Filled.MicOff, contentDescription = stringResource(R.string.weldmeet_room_muted), tint = Color.White, modifier = Modifier.size(14.dp))
        }
        Text(text, color = Color.White, style = MaterialTheme.typography.labelMedium, maxLines = 1, overflow = TextOverflow.Ellipsis)
    }
}

@Composable
private fun displayName(person: CallParticipant): String =
    if (person.isLocal) stringResource(R.string.weldmeet_room_you) else person.name?.takeIf { it.isNotBlank() } ?: person.identity.orEmpty()

@Composable
private fun Controls(room: MeetingRoom, state: RoomState, onLeave: () -> Unit) {
    val routes by room.audio.routes.collectAsStateWithLifecycle()
    val route by room.audio.route.collectAsStateWithLifecycle()
    var routeMenu by remember { mutableStateOf(false) }
    Row(
        Modifier.fillMaxWidth().padding(vertical = Tokens.Spacing.m),
        horizontalArrangement = Arrangement.spacedBy(Tokens.Spacing.m, Alignment.CenterHorizontally),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        RoundButton(
            icon = if (state.micOn) Icons.Filled.Mic else Icons.Filled.MicOff,
            label = stringResource(if (state.micOn) R.string.weldmeet_room_mute else R.string.weldmeet_room_unmute),
            tag = "room-mic",
            active = state.micOn,
        ) { room.toggleMic() }
        if (!state.audioOnly) {
            RoundButton(
                icon = if (state.cameraOn) Icons.Filled.Videocam else Icons.Filled.VideocamOff,
                label = stringResource(if (state.cameraOn) R.string.weldmeet_room_camera_off else R.string.weldmeet_room_camera_on),
                tag = "room-camera",
                active = state.cameraOn,
            ) { room.toggleCamera() }
        }
        if (state.cameraOn) {
            RoundButton(Icons.Filled.Cameraswitch, stringResource(R.string.weldmeet_room_flip_camera), "room-flip") { room.flipCamera() }
        }
        Box {
            RoundButton(routeIcon(route), stringResource(R.string.weldmeet_room_audio_route), "room-audio-route") { routeMenu = true }
            DropdownMenu(expanded = routeMenu, onDismissRequest = { routeMenu = false }, modifier = Modifier.windowTags()) {
                routes.forEach { option ->
                    DropdownMenuItem(
                        text = { Text(routeLabel(option)) },
                        leadingIcon = { Icon(routeIcon(option), contentDescription = null) },
                        trailingIcon = if (option == route) {
                            { Icon(Icons.Filled.Check, contentDescription = null) }
                        } else {
                            null
                        },
                        onClick = {
                            routeMenu = false
                            room.chooseRoute(option)
                        },
                        modifier = Modifier.tagged("route-${option.name.lowercase()}"),
                    )
                }
            }
        }
        RoundButton(Icons.Filled.CallEnd, stringResource(R.string.weldmeet_room_leave), "room-leave", danger = true, onClick = onLeave)
    }
}

@Composable
private fun RoundButton(icon: ImageVector, label: String, tag: String, active: Boolean = true, danger: Boolean = false, onClick: () -> Unit) {
    val container = when {
        danger -> Tokens.Status.danger.current()
        active -> MaterialTheme.colorScheme.surfaceVariant
        else -> MaterialTheme.colorScheme.inverseSurface
    }
    val content = when {
        danger -> Color.White
        active -> MaterialTheme.colorScheme.onSurfaceVariant
        else -> MaterialTheme.colorScheme.inverseOnSurface
    }
    FilledIconButton(
        onClick = onClick,
        colors = IconButtonDefaults.filledIconButtonColors(containerColor = container, contentColor = content),
        modifier = Modifier.size(56.dp).tagged(tag),
    ) {
        Icon(icon, contentDescription = label)
    }
}

private fun routeIcon(route: AudioRoute?): ImageVector = when (route) {
    AudioRoute.EARPIECE -> Icons.Filled.PhoneInTalk
    AudioRoute.WIRED -> Icons.Filled.Headset
    AudioRoute.BLUETOOTH -> Icons.Filled.Bluetooth
    AudioRoute.SPEAKER, null -> Icons.AutoMirrored.Filled.VolumeUp
}

@Composable
private fun routeLabel(route: AudioRoute): String = stringResource(
    when (route) {
        AudioRoute.SPEAKER -> R.string.weldmeet_room_speaker
        AudioRoute.EARPIECE -> R.string.weldmeet_room_earpiece
        AudioRoute.WIRED -> R.string.weldmeet_room_headset
        AudioRoute.BLUETOOTH -> R.string.weldmeet_room_bluetooth
    },
)

/** Who's in the room. */
@Composable
private fun People(state: RoomState) {
    Column(Modifier.fillMaxWidth().padding(bottom = Tokens.Spacing.xl)) {
        Text(
            stringResource(R.string.weldmeet_room_people),
            style = MaterialTheme.typography.titleMedium,
            modifier = Modifier.padding(horizontal = Tokens.Spacing.l, vertical = Tokens.Spacing.s),
        )
        LazyColumn(Modifier.fillMaxWidth().tagged("room-participants-sheet")) {
            items(state.participants, key = { it.key }) { person ->
                val name = displayName(person)
                ListItem(
                    headlineContent = { Text(name, maxLines = 1, overflow = TextOverflow.Ellipsis) },
                    supportingContent = if (person.isLocal && state.isHost) {
                        { Text(stringResource(R.string.weldmeet_room_host)) }
                    } else {
                        null
                    },
                    leadingContent = { Avatar(name) },
                    trailingContent = {
                        Icon(
                            if (person.micOn) Icons.Filled.Mic else Icons.Filled.MicOff,
                            contentDescription = if (person.micOn) null else stringResource(R.string.weldmeet_room_muted),
                            tint = if (person.speaking) Tokens.Status.success.current() else MaterialTheme.colorScheme.onSurfaceVariant,
                        )
                    },
                    colors = ListItemDefaults.colors(containerColor = Color.Transparent),
                )
            }
        }
    }
}

/** The meeting chat (`/api/meeting-messages`), newest at the bottom. */
@Composable
private fun Chat(room: MeetingRoom, state: RoomState, userId: String, notify: (String) -> Unit) {
    val scope = rememberCoroutineScope()
    var text by rememberSaveable { mutableStateOf("") }
    var sending by remember { mutableStateOf(false) }
    val failed = stringResource(R.string.weldmeet_chat_failed)
    val listState = rememberLazyListState()
    DisposableEffect(Unit) {
        room.chatVisible(true)
        onDispose { room.chatVisible(false) }
    }
    LaunchedEffect(state.messages.size) {
        if (state.messages.isNotEmpty()) listState.animateScrollToItem(state.messages.size - 1)
    }
    Column(Modifier.fillMaxWidth().fillMaxHeight(0.85f).imePadding()) {
        Text(
            stringResource(R.string.weldmeet_chat_title),
            style = MaterialTheme.typography.titleMedium,
            modifier = Modifier.padding(horizontal = Tokens.Spacing.l, vertical = Tokens.Spacing.s),
        )
        LazyColumn(Modifier.weight(1f).fillMaxWidth().tagged("chat-list"), state = listState) {
            if (state.messages.isEmpty()) {
                item("empty") { EmptyState(stringResource(R.string.weldmeet_chat_empty)) }
            }
            items(state.messages, key = { it.id }) { message -> ChatBubble(message, mine = message.authorId == userId) }
        }
        Row(
            Modifier.fillMaxWidth().padding(horizontal = Tokens.Spacing.l, vertical = Tokens.Spacing.s),
            verticalAlignment = Alignment.CenterVertically,
        ) {
            OutlinedTextField(
                value = text,
                onValueChange = { text = it },
                placeholder = { Text(stringResource(R.string.weldmeet_chat_placeholder)) },
                maxLines = 4,
                modifier = Modifier.weight(1f).tagged("chat-input"),
            )
            IconButton(
                onClick = {
                    val message = text
                    sending = true
                    scope.launch {
                        if (room.send(message)) text = "" else notify(failed)
                        sending = false
                    }
                },
                enabled = text.isNotBlank() && !sending,
                modifier = Modifier.tagged("chat-send"),
            ) {
                Icon(Icons.AutoMirrored.Filled.Send, contentDescription = stringResource(R.string.weldmeet_chat_send))
            }
        }
    }
}

/** The host's waiting room: let a guest in, or not. */
@Composable
private fun Waiting(guests: List<WaitingGuest>, decide: (WaitingGuest, Boolean) -> Unit) {
    Column(Modifier.fillMaxWidth().padding(bottom = Tokens.Spacing.xl).tagged("waitlist")) {
        Text(
            stringResource(R.string.weldmeet_waitlist_title),
            style = MaterialTheme.typography.titleMedium,
            modifier = Modifier.padding(horizontal = Tokens.Spacing.l, vertical = Tokens.Spacing.s),
        )
        if (guests.isEmpty()) EmptyState(stringResource(R.string.weldmeet_waitlist_empty))
        guests.forEach { guest ->
            ListItem(
                headlineContent = { Text(guest.name, maxLines = 1, overflow = TextOverflow.Ellipsis) },
                supportingContent = { Text(guest.email, maxLines = 1, overflow = TextOverflow.Ellipsis) },
                leadingContent = { Avatar(guest.name) },
                trailingContent = {
                    Row(verticalAlignment = Alignment.CenterVertically) {
                        TextButton(onClick = { decide(guest, false) }, modifier = Modifier.tagged("waitlist-deny")) {
                            Text(stringResource(R.string.weldmeet_waitlist_deny))
                        }
                        Button(onClick = { decide(guest, true) }, modifier = Modifier.tagged("waitlist-admit")) {
                            Text(stringResource(R.string.weldmeet_waitlist_admit))
                        }
                    }
                },
                colors = ListItemDefaults.colors(containerColor = Color.Transparent),
            )
        }
    }
}

private fun openAppSettings(context: Context) {
    runCatching {
        context.startActivity(
            Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS, Uri.fromParts("package", context.packageName, null))
                .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK),
        )
    }
}
