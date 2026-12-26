package org.weldsuite.call

import android.content.Context
import android.media.AudioAttributes
import android.media.AudioDeviceCallback
import android.media.AudioDeviceInfo
import android.media.AudioFocusRequest
import android.media.AudioManager
import android.os.Build
import android.os.Handler
import android.os.Looper
import io.livekit.android.audio.AudioHandler
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow

/** Where a call's sound goes. */
enum class AudioRoute { EARPIECE, SPEAKER, WIRED, BLUETOOTH }

/** Which route an audio device is, and the order the call screens list them in. */
object AudioRoutes {
    private val BLUETOOTH = setOf(AudioDeviceInfo.TYPE_BLUETOOTH_SCO, AudioDeviceInfo.TYPE_BLE_HEADSET)
    private val WIRED = setOf(
        AudioDeviceInfo.TYPE_WIRED_HEADSET,
        AudioDeviceInfo.TYPE_WIRED_HEADPHONES,
        AudioDeviceInfo.TYPE_USB_HEADSET,
    )

    /** The route of an `AudioDeviceInfo` type; null for a device a call doesn't use. */
    fun of(type: Int): AudioRoute? = when (type) {
        in BLUETOOTH -> AudioRoute.BLUETOOTH
        in WIRED -> AudioRoute.WIRED
        AudioDeviceInfo.TYPE_BUILTIN_SPEAKER -> AudioRoute.SPEAKER
        AudioDeviceInfo.TYPE_BUILTIN_EARPIECE -> AudioRoute.EARPIECE
        else -> null
    }

    /** The routes of the devices of these types, once each, in the order of [AudioRoute]. */
    fun available(types: List<Int>): List<AudioRoute> {
        val found = types.mapNotNull(::of).toSet()
        return AudioRoute.entries.filter { it in found }
    }

    /**
     * Where the sound goes without a choice: a Bluetooth headset, else a
     * wired one, else the speaker when [speakerOn] (or without an earpiece),
     * else the earpiece. A route the person [chosen] wins while it's there.
     */
    fun pick(available: List<AudioRoute>, chosen: AudioRoute?, speakerOn: Boolean): AudioRoute? {
        if (chosen != null && chosen in available) return chosen
        return when {
            AudioRoute.BLUETOOTH in available -> AudioRoute.BLUETOOTH
            AudioRoute.WIRED in available -> AudioRoute.WIRED
            speakerOn && AudioRoute.SPEAKER in available -> AudioRoute.SPEAKER
            AudioRoute.EARPIECE in available -> AudioRoute.EARPIECE
            AudioRoute.SPEAKER in available -> AudioRoute.SPEAKER
            else -> null
        }
    }
}

/**
 * The phone's call audio while a call is joined, handed to LiveKit as its
 * audio handler. LiveKit's own (Twilio's audioswitch) is published on
 * JitPack only, which this build doesn't use; this one does what a call
 * needs with `AudioManager` alone: communication mode and audio focus for
 * the call, a Bluetooth headset or a wired one when connected, else the
 * speaker for a video call (or when the person turns it on) and the
 * earpiece for a voice call. The person can pick another route ([choose]);
 * [routes] and [route] say what there is and where the sound goes.
 */
class CallAudio(context: Context) : AudioHandler {
    private val audio = context.applicationContext.getSystemService(AudioManager::class.java)
    private val main = Handler(Looper.getMainLooper())
    private var previousMode = AudioManager.MODE_NORMAL
    private var focus: AudioFocusRequest? = null
    private var started = false

    /** Kept when the audio stops: a call that rejoins after a lost connection keeps its route. */
    private var chosen: AudioRoute? = null

    private val routesFlow = MutableStateFlow<List<AudioRoute>>(emptyList())

    /** The routes there are now, while the call's audio runs. */
    val routes: StateFlow<List<AudioRoute>> = routesFlow.asStateFlow()

    private val routeFlow = MutableStateFlow<AudioRoute?>(null)

    /** Where the sound goes now; null while the call's audio doesn't run. */
    val route: StateFlow<AudioRoute?> = routeFlow.asStateFlow()

    /** The speaker instead of the earpiece (no headset connected). Video calls start on it. */
    var speakerOn: Boolean = false
        set(value) {
            field = value
            if (started) route()
        }

    /** Send the sound to [route] while it is there; null goes back to the default ([AudioRoutes.pick]). */
    fun choose(route: AudioRoute?) {
        chosen = route
        if (route == AudioRoute.SPEAKER) speakerOn = true
        if (route == AudioRoute.EARPIECE) speakerOn = false
        if (started) route()
    }

    private val devices = object : AudioDeviceCallback() {
        override fun onAudioDevicesAdded(addedDevices: Array<out AudioDeviceInfo>?) = route()

        override fun onAudioDevicesRemoved(removedDevices: Array<out AudioDeviceInfo>?) = route()
    }

    /**
     * A phone call takes the audio focus while it rings and runs, and the
     * phone app sets the audio mode, the route and the microphone for itself.
     * When it is over the focus comes back, and with it what this call needs.
     */
    private val focusChanges = AudioManager.OnAudioFocusChangeListener { change ->
        if (change == AudioManager.AUDIOFOCUS_GAIN || change == AudioManager.AUDIOFOCUS_GAIN_TRANSIENT) restore()
    }

    private fun restore() {
        if (!started) return
        audio.mode = AudioManager.MODE_IN_COMMUNICATION
        // The phone app's own mute, left on: this call mutes its track instead.
        if (audio.isMicrophoneMute) audio.isMicrophoneMute = false
        route()
    }

    override fun start() {
        if (started) return
        started = true
        previousMode = audio.mode
        val attributes = AudioAttributes.Builder()
            .setUsage(AudioAttributes.USAGE_VOICE_COMMUNICATION)
            .setContentType(AudioAttributes.CONTENT_TYPE_SPEECH)
            .build()
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            val request = AudioFocusRequest.Builder(AudioManager.AUDIOFOCUS_GAIN_TRANSIENT)
                .setAudioAttributes(attributes)
                .setOnAudioFocusChangeListener(focusChanges, main)
                .build()
            focus = request
            audio.requestAudioFocus(request)
        } else {
            requestLegacyFocus()
        }
        audio.mode = AudioManager.MODE_IN_COMMUNICATION
        audio.registerAudioDeviceCallback(devices, main)
        route()
    }

    override fun stop() {
        if (!started) return
        started = false
        audio.unregisterAudioDeviceCallback(devices)
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
            audio.clearCommunicationDevice()
        } else {
            stopLegacyRouting()
        }
        audio.mode = previousMode
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            focus?.let(audio::abandonAudioFocusRequest)
        } else {
            abandonLegacyFocus()
        }
        focus = null
        routesFlow.value = emptyList()
        routeFlow.value = null
    }

    private fun route() {
        if (!started) return
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
            val available = audio.availableCommunicationDevices
            val routes = AudioRoutes.available(available.map { it.type })
            val target = AudioRoutes.pick(routes, chosen, speakerOn)
            val device = target?.let { wanted -> available.firstOrNull { AudioRoutes.of(it.type) == wanted } }
            if (device != null) audio.setCommunicationDevice(device)
            routesFlow.value = routes
            routeFlow.value = target
        } else {
            routeLegacy()
        }
    }

    // Before Android 12 there is no communication device to set: Bluetooth
    // SCO and the speakerphone switch are the only way, deprecated since.

    @Suppress("DEPRECATION")
    private fun routeLegacy() {
        val outputs = audio.getDevices(AudioManager.GET_DEVICES_OUTPUTS)
        val routes = AudioRoutes.available(outputs.map { it.type })
        val target = AudioRoutes.pick(routes, chosen, speakerOn)
        if (target == AudioRoute.BLUETOOTH) {
            audio.isSpeakerphoneOn = false
            audio.startBluetoothSco()
            audio.isBluetoothScoOn = true
        } else {
            if (audio.isBluetoothScoOn) {
                audio.isBluetoothScoOn = false
                audio.stopBluetoothSco()
            }
            audio.isSpeakerphoneOn = target == AudioRoute.SPEAKER
        }
        routesFlow.value = routes
        routeFlow.value = target
    }

    @Suppress("DEPRECATION")
    private fun stopLegacyRouting() {
        if (audio.isBluetoothScoOn) {
            audio.isBluetoothScoOn = false
            audio.stopBluetoothSco()
        }
        audio.isSpeakerphoneOn = false
    }

    @Suppress("DEPRECATION")
    private fun requestLegacyFocus() {
        audio.requestAudioFocus(focusChanges, AudioManager.STREAM_VOICE_CALL, AudioManager.AUDIOFOCUS_GAIN_TRANSIENT)
    }

    @Suppress("DEPRECATION")
    private fun abandonLegacyFocus() {
        audio.abandonAudioFocus(focusChanges)
    }
}
