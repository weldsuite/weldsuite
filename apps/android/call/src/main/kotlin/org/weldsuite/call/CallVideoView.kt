package org.weldsuite.call

import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.viewinterop.AndroidView
import io.livekit.android.renderer.TextureViewRenderer
import io.livekit.android.room.track.VideoTrack
import livekit.org.webrtc.RendererCommon

/**
 * A LiveKit video track drawn in a `TextureViewRenderer`: filling its box
 * (a camera), or [fit] inside it (a shared screen, which mustn't be cut off).
 * [mirror] the phone's own front camera.
 */
@Composable
fun CallVideoView(room: CallRoom, track: VideoTrack, mirror: Boolean, modifier: Modifier = Modifier, fit: Boolean = false) {
    var renderer by remember { mutableStateOf<TextureViewRenderer?>(null) }
    AndroidView(
        factory = { context ->
            TextureViewRenderer(context).also { view ->
                room.initRenderer(view)
                view.setScalingType(if (fit) RendererCommon.ScalingType.SCALE_ASPECT_FIT else RendererCommon.ScalingType.SCALE_ASPECT_FILL)
                renderer = view
            }
        },
        update = { it.setMirror(mirror) },
        onRelease = { it.release() },
        modifier = modifier,
    )
    val view = renderer
    DisposableEffect(track, view) {
        if (view != null) track.addRenderer(view)
        onDispose { if (view != null) track.removeRenderer(view) }
    }
}
