package com.weldsuite.weldmeet.room

import android.Manifest
import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.app.Service
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.content.pm.ServiceInfo
import android.os.Build
import android.os.IBinder
import androidx.core.app.NotificationCompat
import androidx.core.app.ServiceCompat
import androidx.core.content.ContextCompat
import androidx.core.net.toUri
import com.weldsuite.weldmeet.MainActivity
import com.weldsuite.weldmeet.R

/**
 * Keeps a joined meeting going while the app is in the background: the
 * microphone (and the camera, while it's on) stay in use, under an ongoing
 * notification that brings the meeting back.
 */
class MeetingService : Service() {
    override fun onBind(intent: Intent?): IBinder? = null

    override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
        val video = intent?.getBooleanExtra(EXTRA_VIDEO, false) == true
        val notification = notification(intent?.getStringExtra(EXTRA_TITLE).orEmpty(), intent?.getStringExtra(EXTRA_MEETING).orEmpty())
        try {
            ServiceCompat.startForeground(this, NOTIFICATION_ID, notification, types(video))
        } catch (_: RuntimeException) {
            // Not allowed now (from the background): the meeting still runs while on screen.
            stopSelf()
        }
        return START_NOT_STICKY
    }

    private fun types(video: Boolean): Int {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.R) return 0
        var types = 0
        if (granted(Manifest.permission.RECORD_AUDIO)) types = types or ServiceInfo.FOREGROUND_SERVICE_TYPE_MICROPHONE
        if (video && granted(Manifest.permission.CAMERA)) types = types or ServiceInfo.FOREGROUND_SERVICE_TYPE_CAMERA
        return types
    }

    private fun notification(title: String, meetingId: String): Notification {
        val manager = getSystemService(NotificationManager::class.java)
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            manager?.createNotificationChannel(
                NotificationChannel(CHANNEL, getString(R.string.weldmeet_service_channel), NotificationManager.IMPORTANCE_LOW),
            )
        }
        val open = Intent(this, MainActivity::class.java)
            .setAction(Intent.ACTION_VIEW)
            .setData("weldmeet://meeting/$meetingId/room".toUri())
            .addFlags(Intent.FLAG_ACTIVITY_SINGLE_TOP)
        val tap = PendingIntent.getActivity(this, 0, open, PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT)
        return NotificationCompat.Builder(this, CHANNEL)
            .setSmallIcon(R.drawable.ic_notification)
            .setContentTitle(getString(R.string.weldmeet_service_title))
            .setContentText(getString(R.string.weldmeet_service_text, title))
            .setOngoing(true)
            .setCategory(NotificationCompat.CATEGORY_CALL)
            .setContentIntent(tap)
            .build()
    }

    private fun granted(permission: String) =
        ContextCompat.checkSelfPermission(this, permission) == PackageManager.PERMISSION_GRANTED

    companion object {
        private const val NOTIFICATION_ID = 7_401
        private const val CHANNEL = "weldmeet_meeting"
        private const val EXTRA_TITLE = "title"
        private const val EXTRA_VIDEO = "video"
        private const val EXTRA_MEETING = "meeting"

        /** Start (or update) the service for the joined meeting. */
        fun start(context: Context, meetingId: String, title: String, video: Boolean) {
            // Without the microphone (or the camera) there is nothing to keep in the background.
            val allowed = { permission: String ->
                ContextCompat.checkSelfPermission(context, permission) == PackageManager.PERMISSION_GRANTED
            }
            if (!allowed(Manifest.permission.RECORD_AUDIO) && !(video && allowed(Manifest.permission.CAMERA))) return
            val intent = Intent(context, MeetingService::class.java)
                .putExtra(EXTRA_TITLE, title)
                .putExtra(EXTRA_VIDEO, video)
                .putExtra(EXTRA_MEETING, meetingId)
            try {
                ContextCompat.startForegroundService(context, intent)
            } catch (_: RuntimeException) {
                // The app isn't allowed to start one now; the meeting still runs while on screen.
            }
        }

        fun stop(context: Context) {
            context.stopService(Intent(context, MeetingService::class.java))
        }
    }
}
