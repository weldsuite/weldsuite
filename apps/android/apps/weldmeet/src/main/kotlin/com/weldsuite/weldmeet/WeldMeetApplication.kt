package com.weldsuite.weldmeet

import android.app.Application
import android.app.NotificationManager
import com.weldsuite.weldmeet.room.MeetingRoom
import org.weldsuite.core.AppEnvironment
import org.weldsuite.core.AppIdentity
import org.weldsuite.push.FcmOptions
import org.weldsuite.push.PushChannel
import org.weldsuite.push.WeldPush
import org.weldsuite.ui.AppearancePreference

class WeldMeetApplication : Application() {
    lateinit var env: AppEnvironment
        private set

    lateinit var appearance: AppearancePreference
        private set

    lateinit var repository: MeetRepository
        private set

    /** The meeting the person is in, if any: it outlives the screens, so it keeps going in the background. */
    lateinit var room: MeetingRoom
        private set

    override fun onCreate() {
        super.onCreate()
        env = AppEnvironment(
            context = this,
            app = AppIdentity(
                code = "weldmeet",
                name = getString(R.string.weldmeet_app_name),
                scheme = "weldmeet",
                requiredModules = listOf("meet"),
                euServerUrl = BuildConfig.EU_SERVER_URL,
                versionName = BuildConfig.VERSION_NAME,
                storeUrl = "https://play.google.com/store/apps/details?id=com.weldsuite.weldmeet",
            ),
            lockRequired = false,
            optionalLock = true,
            usesPush = true,
            usesWorkspaceClock = true,
        )
        appearance = AppearancePreference(this, "weldmeet")
        repository = MeetRepository(env)
        room = MeetingRoom(this, env, repository)
        WeldPush.init(
            context = this,
            env = env,
            options = FcmOptions(BuildConfig.FCM_PROJECT_ID, BuildConfig.FCM_APP_ID, BuildConfig.FCM_API_KEY, BuildConfig.FCM_SENDER_ID),
            launchActivity = MainActivity::class.java,
            smallIcon = R.drawable.ic_notification,
            // Invitations and changes to meetings (the server's `weldmeet` category).
            channels = listOf(PushChannel("weldmeet", getString(R.string.weldmeet_notifications_channel), NotificationManager.IMPORTANCE_DEFAULT)),
        )
    }
}
