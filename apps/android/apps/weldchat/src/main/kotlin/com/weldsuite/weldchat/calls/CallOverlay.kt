package com.weldsuite.weldchat.calls

import android.os.Build
import android.os.PowerManager
import android.widget.Toast
import androidx.activity.compose.BackHandler
import androidx.activity.compose.LocalActivity
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.contract.ActivityResultContracts
import androidx.annotation.DrawableRes
import androidx.compose.animation.AnimatedContent
import androidx.compose.animation.animateColorAsState
import androidx.compose.animation.core.animateFloatAsState
import androidx.compose.animation.core.tween
import androidx.compose.animation.fadeIn
import androidx.compose.animation.fadeOut
import androidx.compose.animation.togetherWith
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.interaction.MutableInteractionSource
import androidx.compose.foundation.interaction.collectIsPressedAsState
import androidx.compose.foundation.isSystemInDarkTheme
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.BoxScope
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.WindowInsets
import androidx.compose.foundation.layout.WindowInsetsSides
import androidx.compose.foundation.layout.asPaddingValues
import androidx.compose.foundation.layout.consumeWindowInsets
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.offset
import androidx.compose.foundation.layout.only
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.statusBars
import androidx.compose.foundation.layout.systemBarsPadding
import androidx.compose.foundation.layout.tappableElement
import androidx.compose.foundation.layout.windowInsetsPadding
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.Call
import androidx.compose.material.icons.filled.CallEnd
import androidx.compose.material.icons.filled.Videocam
import androidx.compose.material3.DropdownMenu
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButtonDefaults
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.MenuDefaults
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.draw.rotate
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.LocalView
import androidx.compose.ui.res.painterResource
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.selected
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.core.view.WindowCompat
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import com.weldsuite.weldchat.R
import com.weldsuite.weldchat.ui.AvatarShape
import com.weldsuite.weldchat.ui.ChatAvatar
import io.livekit.android.room.track.VideoTrack
import kotlinx.coroutines.delay
import org.weldsuite.call.AudioRoute
import org.weldsuite.call.CallRoom
import org.weldsuite.call.CallVideoView
import org.weldsuite.ui.DropdownMenuItem
import org.weldsuite.ui.FilledIconButton
import org.weldsuite.ui.Inter
import org.weldsuite.ui.LocalWeldDark
import org.weldsuite.ui.Surface
import org.weldsuite.ui.Tokens
import org.weldsuite.ui.clickable
import org.weldsuite.ui.tagged

/**
 * The call screens' colours: the minimized call's band, copied from
 * WhatsApp's (measured on an iPhone 17 Pro), and the ring's Decline and
 * Accept (`bg-red-600`, `bg-green-600`). The iOS app's `CallStyle`.
 */
private object CallStyle {
    /** The band over the app while the call is minimized. */
    val band = Color(0xFF242625)
    val bandText = Color(0xFF6DEE83)
    val bandButton = Color(0xFF0F0F0F)
    val bandButtonRim = Color.White.copy(alpha = 0.12f)
    val bandEnd = Color(0xFFE80038)

    /** The app sits this far under the status bar while the band shows, its top corners rounded, its content as far again from its top. */
    val bandDrop = 60.dp
    val cardRadius = 30.dp
    val cardInset = 19.dp
    val decline = Color(0xFFDC2626)
    val accept = Color(0xFF16A34A)
}

/**
 * The full-screen call's colours and sizes, measured from WhatsApp's call
 * screen on an iPhone 17 Pro (402 × 874 pt). The iOS app's `InCallStyle`.
 */
private object InCallStyle {
    val background = Color(0xFF0A0A0A)
    val status = Color(0xFF7D7D7D)
    val panel = Color(0xFF212121)

    /** A control's circle, darker than the panel it sits on, with a lighter rim. */
    val button = Color(0xFF141414)
    val buttonRim = Color.White.copy(alpha = 0.12f)

    /** The icon of a control that can't be used now. */
    val dimmed = Color(0xFF555555)
    val end = Color(0xFFD0002F)
    val endRim = Color.White.copy(alpha = 0.4f)
    val headerRim = Color.White.copy(alpha = 0.1f)

    /** The top row: 48 dp circles 16 dp from the sides, 16 dp under the status bar. */
    val headerButton = 48.dp

    /** Lucide icons, sized so their strokes cover what WhatsApp's glyphs do. */
    val headerIcon = 20.dp
    val icon = 27.dp

    /** End's handset, filled (Lucide's phone with its outline filled in). */
    val endIcon = 21.dp
    val headerInset = 16.dp
    val headerTop = 16.dp
    val avatar = 200.dp

    /** The avatar sits a little under the middle of the space it has. */
    val avatarDrop = 4.dp

    /** The panel: 18 dp from the sides and the bottom, its corners the screen's less 18. */
    val panelInset = 18.dp
    val panelRadius = 44.dp
    val panelTop = 24.dp
    val panelBottom = 24.dp
    val control = 72.dp
    val columnGap = 40.dp
    val rowGap = 24.dp
    val previewWidth = 104.dp
    val previewHeight = 150.dp
    val previewRadius = 16.dp
    val title = TextStyle(fontFamily = Inter, fontWeight = FontWeight.SemiBold, fontSize = 20.sp)
    val statusText = TextStyle(fontFamily = Inter, fontWeight = FontWeight.Normal, fontSize = 14.5.sp, fontFeatureSettings = "tnum")
}

/** The minimized call's band under the status bar ([CallStyle.bandDrop]); the app sits below it. */
val CallBarHeight = 60.dp

/** Which call screen is up, and for which call or ring. */
private enum class OverlayScreen { NONE, RING, CALL, BAND }

private data class OverlayTarget(val screen: OverlayScreen, val session: CallSession?, val incoming: IncomingCall?)

/**
 * Every call screen, over the app: the ring (where the system's call
 * notification isn't showing it), the joined call full screen, and the
 * band it shrinks to. Put it last in the app's root, over everything. The
 * screens fade into each other.
 */
@Composable
fun CallOverlay(manager: CallManager, onOpenChat: (channelId: String, isDirect: Boolean) -> Unit) {
    val state by manager.state.collectAsStateWithLifecycle()
    val context = LocalContext.current
    val activity = LocalActivity.current

    val permissions = rememberLauncherForActivityResult(ActivityResultContracts.RequestMultiplePermissions()) {
        manager.onPermissionsResult()
    }
    LaunchedEffect(state.needsPermissions) {
        if (state.needsPermissions.isNotEmpty()) permissions.launch(state.needsPermissions.toTypedArray())
    }
    LaunchedEffect(manager) {
        manager.messages.collect { Toast.makeText(context, context.getString(it), Toast.LENGTH_LONG).show() }
    }
    // A ring or a call shows over the lock screen and wakes it, as the phone app does.
    val overLockScreen = state.incoming != null || state.session != null
    DisposableEffect(overLockScreen) {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O_MR1) {
            activity?.setShowWhenLocked(overLockScreen)
            activity?.setTurnScreenOn(overLockScreen)
        }
        onDispose { }
    }
    val route by manager.audioRoute.collectAsStateWithLifecycle()
    CallScreenPower(inCall = state.session != null, atTheEar = state.showsCallScreen && !state.cameraOn && route == AudioRoute.EARPIECE)
    // White system bar icons over the call's dark screen, and the status bar's over the band.
    LightSystemBars(statusBar = state.showsCallScreen || state.showsBand, navigationBar = state.showsCallScreen)

    val incoming = state.incoming
    val session = state.session
    val target = when {
        incoming != null -> OverlayTarget(OverlayScreen.RING, null, incoming)
        session != null && !state.minimized -> OverlayTarget(OverlayScreen.CALL, session, null)
        session != null -> OverlayTarget(OverlayScreen.BAND, session, null)
        else -> OverlayTarget(OverlayScreen.NONE, null, null)
    }
    AnimatedContent(
        targetState = target,
        contentKey = { it.screen },
        transitionSpec = { (fadeIn(tween(FADE_MS)) togetherWith fadeOut(tween(FADE_MS))).using(null) },
        label = "call-overlay",
    ) { shown ->
        val ring = shown.incoming
        val call = shown.session
        when {
            shown.screen == OverlayScreen.RING && ring != null ->
                IncomingCallScreen(ring, onAccept = manager::acceptIncoming, onDecline = manager::declineIncoming)
            shown.screen == OverlayScreen.CALL && call != null -> {
                BackHandler { manager.minimize() }
                CallScreen(manager, state, call) {
                    // The call goes on in the band; its chat opens underneath.
                    manager.minimize()
                    onOpenChat(call.channelId, call.isDirect)
                }
            }
            shown.screen == OverlayScreen.BAND && call != null -> MinimizedBar(manager, state, call)
            else -> Unit
        }
    }
}

/**
 * The screen stays on for as long as a call lasts: the phone's own timeout
 * would turn it black and lock the phone in the middle of it. Held to the
 * ear ([atTheEar]) the proximity sensor turns it off, as in a phone call.
 */
@Composable
private fun CallScreenPower(inCall: Boolean, atTheEar: Boolean) {
    val view = LocalView.current
    DisposableEffect(view, inCall) {
        view.keepScreenOn = inCall
        onDispose { view.keepScreenOn = false }
    }
    DisposableEffect(view, atTheEar) {
        val power = view.context.getSystemService(PowerManager::class.java)
        val lock = if (atTheEar && power?.isWakeLockLevelSupported(PowerManager.PROXIMITY_SCREEN_OFF_WAKE_LOCK) == true) {
            power.newWakeLock(PowerManager.PROXIMITY_SCREEN_OFF_WAKE_LOCK, "weldchat:call-ear")
        } else {
            null
        }
        lock?.acquire(EAR_LOCK_MS)
        onDispose { if (lock?.isHeld == true) lock.release() }
    }
}

/**
 * The app under a minimized call's band (the iOS app's `ContentView`): while
 * the band shows, the app moves down under it, its top corners rounded, the
 * band's colour behind it. It moves while the call screen, fading away,
 * still covers it, and back up once the call screen covers it again, so it
 * is never seen sliding. Wrap the app's root in it, with the [CallOverlay]
 * outside, over it.
 */
@Composable
fun CallBandFrame(manager: CallManager, content: @Composable () -> Unit) {
    val state by manager.state.collectAsStateWithLifecycle()
    var underBand by remember { mutableStateOf(false) }
    LaunchedEffect(state.showsBand) {
        if (state.showsBand) underBand = true
    }
    LaunchedEffect(state.showsCallScreen) {
        if (state.showsCallScreen) {
            // Once it has faded in over the app.
            delay(COVER_MS)
            underBand = false
        }
    }
    // Hung up from the band: the app goes back in its place.
    val ended = state.session == null
    LaunchedEffect(ended) {
        if (ended) underBand = false
    }
    val statusBar = WindowInsets.statusBars.asPaddingValues().calculateTopPadding()
    Box(Modifier.fillMaxSize().background(if (underBand) CallStyle.band else Color.Transparent)) {
        Box(
            if (underBand) {
                Modifier
                    .fillMaxSize()
                    .padding(top = statusBar + CallStyle.bandDrop)
                    .clip(RoundedCornerShape(topStart = CallStyle.cardRadius, topEnd = CallStyle.cardRadius))
                    .background(MaterialTheme.colorScheme.background)
                    // No longer under the status bar: its own inset at the top instead.
                    .consumeWindowInsets(WindowInsets.statusBars)
                    .padding(top = CallStyle.cardInset)
            } else {
                Modifier.fillMaxSize()
            },
        ) {
            content()
        }
    }
}

/** Under the title: Calling …, Ringing, Connecting, Reconnecting or the call's length. */
@Composable
private fun statusText(state: CallUiState, session: CallSession): String = when {
    state.reconnecting -> stringResource(R.string.weldchat_call_reconnecting)
    state.connected -> CallRules.timer(state.seconds)
    !state.joined && session.isDirect && !session.answered ->
        session.peerName?.let { stringResource(R.string.weldchat_call_calling, it) } ?: stringResource(R.string.weldchat_call_calling_someone)
    !state.joined || session.answered -> stringResource(R.string.weldchat_call_connecting)
    else -> stringResource(R.string.weldchat_call_ringing)
}

/**
 * White status bar (and navigation bar) icons while asked for, whatever the
 * app's appearance; the app's own again afterwards.
 */
@Composable
private fun LightSystemBars(statusBar: Boolean, navigationBar: Boolean) {
    val view = LocalView.current
    val activity = LocalActivity.current
    val dark = LocalWeldDark.current ?: isSystemInDarkTheme()
    DisposableEffect(statusBar, navigationBar, dark) {
        val window = activity?.window
        val controller = if (window != null && !view.isInEditMode) WindowCompat.getInsetsController(window, view) else null
        if (statusBar) controller?.isAppearanceLightStatusBars = false
        if (navigationBar) controller?.isAppearanceLightNavigationBars = false
        onDispose {
            if (statusBar) controller?.isAppearanceLightStatusBars = !dark
            if (navigationBar) controller?.isAppearanceLightNavigationBars = !dark
        }
    }
}

/**
 * The full-screen call, copied from WhatsApp's: always dark, one flat colour
 * behind; minimize and add-people at the top with the name and status
 * between them; the avatar in the middle (or the cameras); and the controls
 * on a panel at the bottom, Speaker, Video and Mute over More, End and
 * Share. Sizes and colours from [InCallStyle].
 */
@Composable
private fun CallScreen(manager: CallManager, state: CallUiState, session: CallSession, onBackToChat: () -> Unit) {
    val s = InCallStyle
    val title = session.peerName?.takeIf { it.isNotEmpty() }
        ?: stringResource(if (session.callType == CallType.VIDEO) R.string.weldchat_in_call_video_call else R.string.weldchat_in_call_voice_call)
    val room by manager.room.collectAsStateWithLifecycle()
    val current = room
    val remote = remember(current, state.mediaVersion) { manager.remoteVideoTracks() }
    val local = remember(current, state.mediaVersion, state.cameraOn) { manager.localVideoTrack() }
    CompositionLocalProvider(LocalWeldDark provides true) {
        Surface(Modifier.fillMaxSize().tagged("call-overlay"), color = s.background, contentColor = Color.White) {
            Box(Modifier.fillMaxSize()) {
                // One other camera fills the screen; before anyone answers, your own does.
                if (current != null && remote.size == 1) {
                    CallVideoView(current, remote.first(), mirror = false, modifier = Modifier.fillMaxSize())
                } else if (current != null && remote.isEmpty() && local != null) {
                    CallVideoView(current, local, mirror = state.frontCamera, modifier = Modifier.fillMaxSize())
                }
                Column(Modifier.fillMaxSize()) {
                    CallHeader(
                        title = title,
                        status = statusText(state, session),
                        onMinimize = manager::minimize,
                        modifier = Modifier.windowInsetsPadding(WindowInsets.statusBars).padding(top = s.headerTop),
                    )
                    Box(Modifier.weight(1f).fillMaxWidth()) {
                        if (current != null && remote.size > 1) {
                            VideoGrid(current, remote, Modifier.fillMaxSize().padding(horizontal = s.panelInset, vertical = Tokens.Spacing.m))
                        } else if (remote.isEmpty() && local == null) {
                            Box(Modifier.fillMaxSize().offset(y = s.avatarDrop), contentAlignment = Alignment.Center) {
                                CallAvatar(session)
                            }
                        }
                        if (current != null && remote.isNotEmpty() && local != null) {
                            CallVideoView(
                                current,
                                local,
                                mirror = state.frontCamera,
                                modifier = Modifier
                                    .align(Alignment.BottomEnd)
                                    .padding(end = s.panelInset, bottom = Tokens.Spacing.m)
                                    .size(width = s.previewWidth, height = s.previewHeight)
                                    .clip(RoundedCornerShape(s.previewRadius)),
                            )
                        }
                    }
                    CallControls(manager, state, session, onBackToChat)
                }
            }
        }
    }
}

/** Minimize and add-people in their circles, the name and the status between them. */
@Composable
private fun CallHeader(title: String, status: String, onMinimize: () -> Unit, modifier: Modifier = Modifier) {
    val s = InCallStyle
    Box(modifier.fillMaxWidth().padding(horizontal = s.headerInset)) {
        Row(Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically) {
            HeaderButton(R.drawable.lucide_minimize_2, stringResource(R.string.weldchat_in_call_minimize), "call-minimize", onMinimize)
            Spacer(Modifier.weight(1f))
            // Adding people to a call isn't built yet: here for the look.
            HeaderButton(R.drawable.lucide_user_plus, stringResource(R.string.weldchat_in_call_add_people), "call-add-people") {}
        }
        Column(
            Modifier.align(Alignment.Center).padding(horizontal = s.headerButton + Tokens.Spacing.s),
            horizontalAlignment = Alignment.CenterHorizontally,
        ) {
            Text(title, style = s.title, color = Color.White, maxLines = 1, overflow = TextOverflow.Ellipsis)
            Text(status, style = s.statusText, color = s.status, maxLines = 1, overflow = TextOverflow.Ellipsis)
        }
    }
}

/** A 48 dp circle at the top of the call: clear, with a faint rim. */
@Composable
private fun HeaderButton(@DrawableRes icon: Int, label: String, tag: String, onClick: () -> Unit) {
    val s = InCallStyle
    PressFade(
        onClick = onClick,
        modifier = Modifier
            .size(s.headerButton)
            .clip(CircleShape)
            .background(s.background)
            .border(1.dp, s.headerRim, CircleShape)
            .semantics { contentDescription = label }
            .tagged(tag),
    ) {
        Icon(painterResource(icon), contentDescription = null, tint = Color.White, modifier = Modifier.size(s.headerIcon))
    }
}

@Composable
private fun CallAvatar(session: CallSession) {
    val s = InCallStyle
    if (session.isDirect) {
        ChatAvatar(session.peerName, session.peerAvatar, size = s.avatar)
    } else {
        Box(Modifier.size(s.avatar).background(s.panel, AvatarShape), contentAlignment = Alignment.Center) {
            Icon(painterResource(R.drawable.lucide_hash), contentDescription = null, tint = s.status, modifier = Modifier.size(80.dp))
        }
    }
}

/** Up to four people's video, in a column (two) or two rows of two. */
@Composable
private fun VideoGrid(room: CallRoom, tracks: List<VideoTrack>, modifier: Modifier = Modifier) {
    val shown = tracks.take(4)
    Column(modifier, verticalArrangement = Arrangement.spacedBy(Tokens.Spacing.s)) {
        shown.chunked(if (shown.size > 2) 2 else 1).forEach { row ->
            Row(Modifier.weight(1f).fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(Tokens.Spacing.s)) {
                row.forEach { track ->
                    CallVideoView(room, track, mirror = false, modifier = Modifier.weight(1f).fillMaxSize().clip(RoundedCornerShape(Tokens.Radius.medium)))
                }
            }
        }
    }
}

/** Two rows of three, 40 dp apart, on a panel 18 dp from the screen's edges. */
@Composable
private fun CallControls(manager: CallManager, state: CallUiState, session: CallSession, onBackToChat: () -> Unit) {
    val s = InCallStyle
    var more by remember { mutableStateOf(false) }
    // The camera can go on once someone answered, as WhatsApp's Video does.
    val videoReady = state.joined && (state.connected || !session.isDirect)
    Column(
        Modifier
            .windowInsetsPadding(WindowInsets.tappableElement.only(WindowInsetsSides.Bottom))
            .padding(start = s.panelInset, end = s.panelInset, bottom = s.panelInset)
            .fillMaxWidth()
            .background(s.panel, RoundedCornerShape(s.panelRadius))
            .padding(top = s.panelTop, bottom = s.panelBottom),
        verticalArrangement = Arrangement.spacedBy(s.rowGap),
        horizontalAlignment = Alignment.CenterHorizontally,
    ) {
        Row(horizontalArrangement = Arrangement.spacedBy(s.columnGap), verticalAlignment = Alignment.Top) {
            CallControl(
                icon = R.drawable.lucide_volume_2,
                label = stringResource(R.string.weldchat_in_call_speaker),
                tag = "call-speaker",
                onClick = manager::toggleSpeaker,
                isOn = state.speakerOn,
                selectable = true,
            )
            CallControl(
                icon = R.drawable.lucide_video,
                label = stringResource(if (state.cameraOn) R.string.weldchat_in_call_turn_off_camera else R.string.weldchat_in_call_turn_on_camera),
                tag = "call-camera",
                onClick = manager::toggleCamera,
                isOn = state.cameraOn,
                isEnabled = videoReady,
            )
            CallControl(
                icon = R.drawable.lucide_mic_off,
                label = stringResource(if (state.micOn) R.string.weldchat_in_call_turn_off_mic else R.string.weldchat_in_call_turn_on_mic),
                tag = "call-mic",
                onClick = manager::toggleMic,
                isOn = !state.micOn,
            )
        }
        Row(horizontalArrangement = Arrangement.spacedBy(s.columnGap), verticalAlignment = Alignment.Top) {
            Box {
                CallControl(
                    icon = R.drawable.lucide_ellipsis,
                    label = stringResource(R.string.weldchat_in_call_more_options),
                    tag = "call-more",
                    onClick = { more = true },
                )
                val itemColors = MenuDefaults.itemColors(
                    textColor = Tokens.Palette.foreground.current(),
                    leadingIconColor = Tokens.Palette.foreground.current(),
                )
                DropdownMenu(expanded = more, onDismissRequest = { more = false }, containerColor = Tokens.Palette.card.current()) {
                    if (state.cameraOn) {
                        DropdownMenuItem(
                            text = { Text(stringResource(R.string.weldchat_in_call_flip_camera)) },
                            leadingIcon = { Icon(painterResource(R.drawable.lucide_switch_camera), contentDescription = null, modifier = Modifier.size(20.dp)) },
                            colors = itemColors,
                            onClick = {
                                more = false
                                manager.flipCamera()
                            },
                        )
                    }
                    DropdownMenuItem(
                        text = { Text(stringResource(R.string.weldchat_in_call_back_to_chat)) },
                        leadingIcon = { Icon(painterResource(R.drawable.lucide_message_circle), contentDescription = null, modifier = Modifier.size(20.dp)) },
                        colors = itemColors,
                        onClick = {
                            more = false
                            onBackToChat()
                        },
                    )
                }
            }
            CallControl(
                icon = R.drawable.lucide_phone_filled,
                label = stringResource(R.string.weldchat_in_call_leave_call),
                tag = "call-leave",
                onClick = manager::leaveCall,
                isEnd = true,
                iconSize = s.endIcon,
                rotation = 135f,
            )
            // Screen sharing isn't built on the phone: dimmed, as WhatsApp dims it while it can't.
            CallControl(
                icon = R.drawable.lucide_screen_share,
                label = stringResource(R.string.weldchat_in_call_share),
                tag = "call-share",
                onClick = {},
                isEnabled = false,
            )
        }
    }
}

/**
 * One control: a 72 dp circle. Dark with a white icon, white with a dark
 * icon while it's on (Speaker, Video, Mute), red for End.
 */
@Composable
private fun CallControl(
    @DrawableRes icon: Int,
    label: String,
    tag: String,
    onClick: () -> Unit,
    isOn: Boolean = false,
    isEnabled: Boolean = true,
    isEnd: Boolean = false,
    iconSize: Dp = InCallStyle.icon,
    /** End turns the phone on its side, as a hung-up handset. */
    rotation: Float = 0f,
    /** Says on or off to a screen reader (Speaker). */
    selectable: Boolean = false,
) {
    val s = InCallStyle
    val fill by animateColorAsState(
        when {
            isEnd -> s.end
            isOn -> Color.White
            else -> s.button
        },
        tween(TOGGLE_MS),
        label = "fill",
    )
    val rim = when {
        isEnd -> s.endRim
        isOn -> Color.Transparent
        else -> s.buttonRim
    }
    val glyph by animateColorAsState(
        when {
            isOn -> s.button
            isEnabled -> Color.White
            else -> s.dimmed
        },
        tween(TOGGLE_MS),
        label = "glyph",
    )
    PressFade(
        onClick = onClick,
        enabled = isEnabled,
        modifier = Modifier
            .size(s.control)
            .clip(CircleShape)
            .background(fill)
            .border(1.dp, rim, CircleShape)
            .semantics {
                contentDescription = label
                if (selectable) selected = isOn
            }
            .tagged(tag),
    ) {
        Icon(painterResource(icon), contentDescription = null, tint = glyph, modifier = Modifier.size(iconSize).rotate(rotation))
    }
}

/** A button that fades a little while pressed, as iOS's own do, without a ripple. */
@Composable
private fun PressFade(onClick: () -> Unit, modifier: Modifier, enabled: Boolean = true, content: @Composable BoxScope.() -> Unit) {
    val interaction = remember { MutableInteractionSource() }
    val pressed by interaction.collectIsPressedAsState()
    val fade by animateFloatAsState(if (pressed) 0.6f else 1f, tween(PRESS_MS), label = "press")
    Box(
        Modifier
            .graphicsLayer { alpha = fade }
            .then(modifier)
            .clickable(interactionSource = interaction, indication = null, enabled = enabled, role = Role.Button, onClick = onClick),
        contentAlignment = Alignment.Center,
        content = content,
    )
}

/**
 * The call while it is minimized, as WhatsApp's: a dark band over the app
 * (which moves down under it, [CallBandFrame]), mute on the left, a green
 * phone with the name and status in the middle, the red hang-up on the
 * right. Tapping the middle brings the call back.
 */
@Composable
private fun MinimizedBar(manager: CallManager, state: CallUiState, session: CallSession) {
    val status = statusText(state, session)
    val title = session.peerName?.takeIf { it.isNotEmpty() }?.let { stringResource(R.string.weldchat_call_bar_title, it, status) } ?: status
    val muted = !state.micOn
    val muteFill by animateColorAsState(if (muted) Color.White else CallStyle.bandButton, tween(TOGGLE_MS), label = "mute-fill")
    val muteGlyph by animateColorAsState(if (muted) CallStyle.bandButton else Color.White, tween(TOGGLE_MS), label = "mute-glyph")
    val muteLabel = stringResource(if (muted) R.string.weldchat_call_unmute else R.string.weldchat_call_mute)
    val returnLabel = stringResource(R.string.weldchat_call_return_to_call)
    val endLabel = stringResource(R.string.weldchat_call_end_call)
    Surface(Modifier.fillMaxWidth(), color = CallStyle.band) {
        Row(
            Modifier
                .windowInsetsPadding(WindowInsets.statusBars)
                .height(CallBarHeight)
                .padding(horizontal = Tokens.Spacing.l)
                .padding(top = Tokens.Spacing.s),
            horizontalArrangement = Arrangement.spacedBy(Tokens.Spacing.s),
            verticalAlignment = Alignment.Top,
        ) {
            PressFade(
                onClick = manager::toggleMic,
                modifier = Modifier
                    .size(40.dp)
                    .clip(CircleShape)
                    .background(muteFill)
                    .border(1.dp, if (muted) Color.Transparent else CallStyle.bandButtonRim, CircleShape)
                    .semantics { contentDescription = muteLabel }
                    .tagged("call-bar-mute"),
            ) {
                Icon(painterResource(R.drawable.lucide_mic_off), contentDescription = null, tint = muteGlyph, modifier = Modifier.size(19.dp))
            }
            PressFade(
                onClick = manager::expand,
                modifier = Modifier
                    .weight(1f)
                    .heightIn(min = 40.dp)
                    .semantics { contentDescription = returnLabel }
                    .tagged("call-bar"),
            ) {
                Row(
                    horizontalArrangement = Arrangement.spacedBy(6.dp, Alignment.CenterHorizontally),
                    verticalAlignment = Alignment.CenterVertically,
                ) {
                    Icon(painterResource(R.drawable.lucide_phone_filled), contentDescription = null, tint = CallStyle.bandText, modifier = Modifier.size(14.dp))
                    Text(
                        title,
                        style = TextStyle(fontFamily = Inter, fontWeight = FontWeight.SemiBold, fontSize = 14.5.sp, fontFeatureSettings = "tnum"),
                        color = CallStyle.bandText,
                        maxLines = 1,
                        overflow = TextOverflow.Ellipsis,
                        modifier = Modifier.weight(1f, fill = false),
                    )
                }
            }
            PressFade(
                onClick = manager::leaveCall,
                modifier = Modifier
                    .size(40.dp)
                    .clip(CircleShape)
                    .background(CallStyle.bandEnd)
                    .semantics { contentDescription = endLabel }
                    .tagged("call-bar-end"),
            ) {
                Icon(painterResource(R.drawable.lucide_phone_filled), contentDescription = null, tint = Color.White, modifier = Modifier.size(16.dp).rotate(135f))
            }
        }
    }
}

/**
 * The ring (`IncomingCallModal`): who is calling, Decline and Accept. In the
 * app, and on its own over the lock screen ([IncomingCallActivity]).
 */
@Composable
internal fun IncomingCallScreen(call: IncomingCall, onAccept: () -> Unit, onDecline: () -> Unit) {
    val name = call.callerName ?: stringResource(R.string.weldchat_call_unknown_caller)
    val video = call.callType == CallType.VIDEO
    Surface(Modifier.fillMaxSize(), color = MaterialTheme.colorScheme.background) {
        Column(
            Modifier.fillMaxSize().systemBarsPadding().navigationBarsPadding().padding(Tokens.Spacing.xl),
            horizontalAlignment = Alignment.CenterHorizontally,
        ) {
            Spacer(Modifier.weight(1f))
            ChatAvatar(name, call.callerAvatar, size = 120.dp)
            Text(
                name,
                style = MaterialTheme.typography.headlineSmall,
                fontWeight = FontWeight.SemiBold,
                maxLines = 2,
                overflow = TextOverflow.Ellipsis,
                modifier = Modifier.padding(top = Tokens.Spacing.l),
            )
            Text(
                stringResource(if (video) R.string.weldchat_call_incoming_video else R.string.weldchat_call_incoming_voice),
                style = MaterialTheme.typography.bodyLarge,
                color = MaterialTheme.colorScheme.onSurfaceVariant,
                modifier = Modifier.padding(top = Tokens.Spacing.xs),
            )
            Spacer(Modifier.weight(2f))
            Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.SpaceEvenly) {
                RingButton(
                    icon = Icons.Filled.CallEnd,
                    label = stringResource(R.string.weldchat_call_decline),
                    color = CallStyle.decline,
                    tag = "incoming-decline",
                    onClick = onDecline,
                )
                RingButton(
                    icon = if (video) Icons.Filled.Videocam else Icons.Filled.Call,
                    label = stringResource(R.string.weldchat_call_accept),
                    color = CallStyle.accept,
                    tag = "incoming-accept",
                    onClick = onAccept,
                )
            }
        }
    }
}

@Composable
private fun RingButton(icon: ImageVector, label: String, color: Color, tag: String, onClick: () -> Unit) {
    Column(horizontalAlignment = Alignment.CenterHorizontally) {
        FilledIconButton(
            onClick = onClick,
            colors = IconButtonDefaults.filledIconButtonColors(containerColor = color, contentColor = Color.White),
            // The platform's ring buttons: rounded squares (`rounded-[13px]` at 36px).
            shape = RoundedCornerShape(26.dp),
            modifier = Modifier.size(72.dp).tagged(tag),
        ) {
            Icon(icon, contentDescription = null, modifier = Modifier.size(32.dp))
        }
        Text(label, style = MaterialTheme.typography.labelLarge, modifier = Modifier.padding(top = Tokens.Spacing.s))
    }
}

/** The screens fade into each other this fast. */
private const val FADE_MS = 250

/** The full-screen call covers the app this long after it starts to fade in. */
private const val COVER_MS = 300L

/** A wake lock needs an end, should a release ever be missed: longer than any call at the ear. */
private const val EAR_LOCK_MS = 4 * 60 * 60 * 1000L

private const val TOGGLE_MS = 180
private const val PRESS_MS = 120
