package org.weldsuite.ui

import android.content.Context
import android.content.SharedPreferences
import android.view.HapticFeedbackConstants
import android.view.View
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberUpdatedState
import androidx.compose.runtime.setValue
import androidx.compose.ui.hapticfeedback.HapticFeedback
import androidx.compose.ui.hapticfeedback.HapticFeedbackType
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.LocalHapticFeedback
import androidx.compose.ui.platform.LocalView
import androidx.core.content.edit

/** What a tap does, which decides how it feels. */
enum class HapticKind {
    /** A button, a row, a chip. */
    TAP,

    /** An action that does something: the main button, send, save. */
    ACTION,

    /** Another choice: a switch, a tab, a segment. */
    CHANGE,
}

/**
 * The short vibration under a tap, as `Haptics` on iOS. On unless the person
 * turns it off in the app's settings. It goes through
 * `View.performHapticFeedback` without flags, so the phone's own touch
 * feedback setting is respected.
 *
 * Screens don't call it: they use the components of the same name as
 * Material's in this package (`HapticComponents.kt`, `PlatformComponents.kt`).
 */
object Haptics {
    private const val FILE = "weldsuite.haptics"
    private const val KEY = "taps"

    /** Bumped on a change, so what reads [isOn] while composing redraws. */
    private var version by mutableIntStateOf(0)

    private fun prefs(context: Context): SharedPreferences =
        context.applicationContext.getSharedPreferences(FILE, Context.MODE_PRIVATE)

    fun isOn(context: Context): Boolean {
        version
        return prefs(context).getBoolean(KEY, true)
    }

    fun set(context: Context, on: Boolean) {
        prefs(context).edit { putBoolean(KEY, on) }
        version++
    }

    fun perform(view: View, kind: HapticKind = HapticKind.TAP) {
        if (!isOn(view.context)) return
        view.performHapticFeedback(
            when (kind) {
                HapticKind.TAP -> HapticFeedbackConstants.CONTEXT_CLICK
                HapticKind.ACTION -> HapticFeedbackConstants.VIRTUAL_KEY
                HapticKind.CHANGE -> HapticFeedbackConstants.CLOCK_TICK
            },
        )
    }
}

/** [onClick] with the vibration ahead of it. */
@Composable
internal fun withHaptic(kind: HapticKind = HapticKind.TAP, onClick: () -> Unit): () -> Unit {
    val view = LocalView.current
    val latest by rememberUpdatedState(onClick)
    return remember(view, kind) {
        {
            Haptics.perform(view, kind)
            latest()
        }
    }
}

/** [onChange] with a selection tick ahead of it. */
@Composable
internal fun <T> withChangeHaptic(onChange: (T) -> Unit): (T) -> Unit {
    val view = LocalView.current
    val latest by rememberUpdatedState(onChange)
    return remember(view) {
        { value: T ->
            Haptics.perform(view, HapticKind.CHANGE)
            latest(value)
        }
    }
}

/**
 * Compose's haptic feedback for gestures (a long press, a swipe reaching its
 * threshold), under the same switch.
 */
@Composable
fun rememberHaptics(): HapticFeedback {
    val context = LocalContext.current
    val system = LocalHapticFeedback.current
    return remember(context, system) {
        object : HapticFeedback {
            override fun performHapticFeedback(hapticFeedbackType: HapticFeedbackType) {
                if (Haptics.isOn(context)) system.performHapticFeedback(hapticFeedbackType)
            }
        }
    }
}
