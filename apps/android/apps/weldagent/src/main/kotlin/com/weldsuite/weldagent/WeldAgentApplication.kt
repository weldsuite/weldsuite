package com.weldsuite.weldagent

import android.app.Application
import android.app.NotificationManager
import org.weldsuite.core.AppEnvironment
import org.weldsuite.core.AppIdentity
import org.weldsuite.push.FcmOptions
import org.weldsuite.push.PushChannel
import org.weldsuite.push.WeldPush
import org.weldsuite.ui.AppearancePreference

class WeldAgentApplication : Application() {
    lateinit var env: AppEnvironment
        private set

    lateinit var appearance: AppearancePreference
        private set

    lateinit var repository: AgentRepository
        private set

    override fun onCreate() {
        super.onCreate()
        env = AppEnvironment(
            context = this,
            app = AppIdentity(
                code = "weldagent",
                name = getString(R.string.weldagent_app_name),
                scheme = AgentLogic.SCHEME,
                requiredModules = listOf("agent"),
                euServerUrl = BuildConfig.EU_SERVER_URL,
                versionName = BuildConfig.VERSION_NAME,
                storeUrl = "https://play.google.com/store/apps/details?id=com.weldsuite.weldagent",
            ),
            lockRequired = false,
            optionalLock = true,
            usesPush = true,
        )
        appearance = AppearancePreference(this, "weldagent")
        repository = AgentRepository(env)
        WeldPush.init(
            context = this,
            env = env,
            options = FcmOptions(BuildConfig.FCM_PROJECT_ID, BuildConfig.FCM_APP_ID, BuildConfig.FCM_API_KEY, BuildConfig.FCM_SENDER_ID),
            launchActivity = MainActivity::class.java,
            smallIcon = R.drawable.ic_notification,
            // Agent runs and chat replies: the Expo app's `weldagent` channel.
            channels = listOf(PushChannel("weldagent", getString(R.string.weldagent_notifications_channel), NotificationManager.IMPORTANCE_HIGH)),
        )
    }
}
