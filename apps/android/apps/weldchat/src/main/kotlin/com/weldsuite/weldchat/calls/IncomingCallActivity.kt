package com.weldsuite.weldchat.calls

import android.app.KeyguardManager
import android.content.Intent
import android.os.Build
import android.os.Bundle
import android.os.Handler
import android.os.Looper
import android.view.WindowManager
import androidx.activity.ComponentActivity
import androidx.activity.compose.setContent
import androidx.activity.enableEdgeToEdge
import androidx.compose.foundation.isSystemInDarkTheme
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.ui.Modifier
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.semantics.testTagsAsResourceId
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import androidx.lifecycle.lifecycleScope
import com.weldsuite.weldchat.WeldChatApplication
import kotlinx.coroutines.launch
import org.weldsuite.ui.WeldTheme

/**
 * The ring on its own (ADR CHAT-005): what the ring's notification opens,
 * as its full-screen intent while the phone is locked or asleep, or when
 * tapped. It shows over the lock screen and wakes it, like the phone app's
 * incoming call, and holds only the ring (who is calling, Decline, Accept),
 * never the app. Answering asks to unlock first, as the notification's own
 * Answer does, then opens the app on the call. It closes when the ring stops.
 */
class IncomingCallActivity : ComponentActivity() {
    private val ring = mutableStateOf<IncomingCall?>(null)
    private val timeout = Handler(Looper.getMainLooper())

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        showOverLockScreen()
        enableEdgeToEdge()
        if (!take(intent)) return
        val appearance = (application as WeldChatApplication).appearance
        setContent {
            val mode by appearance.value.collectAsStateWithLifecycle()
            val call by ring
            WeldTheme(dark = mode.isDark(isSystemInDarkTheme())) {
                // Outside SessionGate: the test tags become resource ids here too (Maestro).
                Box(Modifier.fillMaxSize().semantics { testTagsAsResourceId = true }) {
                    call?.let { IncomingCallScreen(it, onAccept = ::accept, onDecline = ::decline) }
                }
            }
        }
        // Answered, declined or cancelled anywhere, or taken over by the app's own ring.
        lifecycleScope.launch {
            CallRinging.ringEnded.collect { callId -> if (callId == ring.value?.callId) finish() }
        }
    }

    override fun onNewIntent(intent: Intent) {
        super.onNewIntent(intent)
        setIntent(intent)
        take(intent)
    }

    override fun onDestroy() {
        timeout.removeCallbacksAndMessages(null)
        super.onDestroy()
    }

    /** The ring an intent names, while it still rings; else the screen closes. */
    private fun take(intent: Intent?): Boolean {
        val extras = intent?.getBundleExtra(CallRinging.EXTRA_PAYLOAD)
        val values = extras?.keySet()?.mapNotNull { key -> extras.getString(key)?.let { key to it } }?.toMap()
        val call = values?.let(CallPushes::fromExtras)
        val remaining = call?.let { CallRules.ringRemainingMs(it.expiresAt, System.currentTimeMillis()) } ?: 0
        if (call == null || remaining <= 0 || !CallRinging.isRinging(this, call.callId)) {
            finish()
            return false
        }
        ring.value = call
        timeout.removeCallbacksAndMessages(null)
        timeout.postDelayed({ finish() }, remaining)
        return true
    }

    private fun accept() {
        val call = ring.value ?: return
        val keyguard = getSystemService(KeyguardManager::class.java)
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O && keyguard?.isKeyguardLocked == true) {
            keyguard.requestDismissKeyguard(
                this,
                object : KeyguardManager.KeyguardDismissCallback() {
                    override fun onDismissSucceeded() = answer(call)
                },
            )
        } else {
            answer(call)
        }
    }

    private fun answer(call: IncomingCall) {
        startActivity(CallRinging.answerIntent(this, call))
        finish()
    }

    private fun decline() {
        val call = ring.value ?: return
        sendBroadcast(CallRinging.declineIntent(this, call))
        finish()
    }

    private fun showOverLockScreen() {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O_MR1) {
            setShowWhenLocked(true)
            setTurnScreenOn(true)
        } else {
            legacyShowOverLockScreen()
        }
    }

    @Suppress("DEPRECATION")
    private fun legacyShowOverLockScreen() {
        window.addFlags(WindowManager.LayoutParams.FLAG_SHOW_WHEN_LOCKED or WindowManager.LayoutParams.FLAG_TURN_SCREEN_ON)
    }
}
