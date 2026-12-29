package com.weldsuite.weldflow

import android.app.Application
import android.app.NotificationManager
import org.weldsuite.core.AppEnvironment
import org.weldsuite.core.AppIdentity
import org.weldsuite.push.FcmOptions
import org.weldsuite.push.PushChannel
import org.weldsuite.push.WeldPush
import org.weldsuite.ui.AppearancePreference

class WeldFlowApplication : Application() {
    lateinit var env: AppEnvironment
        private set

    lateinit var appearance: AppearancePreference
        private set

    lateinit var repository: FlowRepository
        private set

    override fun onCreate() {
        super.onCreate()
        env = AppEnvironment(
            context = this,
            app = AppIdentity(
                code = "weldflow",
                name = getString(R.string.weldflow_app_name),
                scheme = "weldflow",
                requiredModules = listOf("flow"),
                euServerUrl = BuildConfig.EU_SERVER_URL,
                versionName = BuildConfig.VERSION_NAME,
                storeUrl = "https://play.google.com/store/apps/details?id=com.weldsuite.weldflow",
            ),
            lockRequired = false,
            optionalLock = true,
            usesPush = true,
            usesWorkspaceClock = true,
        )
        appearance = AppearancePreference(this, "weldflow")
        repository = FlowRepository(env)
        WeldPush.init(
            context = this,
            env = env,
            options = FcmOptions(BuildConfig.FCM_PROJECT_ID, BuildConfig.FCM_APP_ID, BuildConfig.FCM_API_KEY, BuildConfig.FCM_SENDER_ID),
            launchActivity = MainActivity::class.java,
            smallIcon = R.drawable.ic_notification,
            // Task assignments, comments, mentions and due dates (the server's `weldflow` channel).
            channels = listOf(PushChannel("weldflow", getString(R.string.weldflow_notifications_channel), NotificationManager.IMPORTANCE_DEFAULT)),
        )
    }
}
