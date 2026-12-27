package com.weldsuite.weldcrm

import android.app.Application
import android.app.NotificationManager
import org.weldsuite.core.AppEnvironment
import org.weldsuite.core.AppIdentity
import org.weldsuite.push.FcmOptions
import org.weldsuite.push.PushChannel
import org.weldsuite.push.WeldPush
import org.weldsuite.ui.AppearancePreference

class WeldCRMApplication : Application() {
    lateinit var env: AppEnvironment
        private set

    lateinit var appearance: AppearancePreference
        private set

    lateinit var repository: CrmRepository
        private set

    override fun onCreate() {
        super.onCreate()
        env = AppEnvironment(
            context = this,
            app = AppIdentity(
                code = "weldcrm",
                name = getString(R.string.weldcrm_app_name),
                scheme = "weldcrm",
                requiredModules = listOf("crm"),
                euServerUrl = BuildConfig.EU_SERVER_URL,
                versionName = BuildConfig.VERSION_NAME,
                storeUrl = "https://play.google.com/store/apps/details?id=com.weldsuite.weldcrm",
            ),
            lockRequired = false,
            optionalLock = true,
            usesPush = true,
            usesWorkspaceClock = true,
        )
        appearance = AppearancePreference(this, "weldcrm")
        repository = CrmRepository(env, this)
        WeldPush.init(
            context = this,
            env = env,
            options = FcmOptions(BuildConfig.FCM_PROJECT_ID, BuildConfig.FCM_APP_ID, BuildConfig.FCM_API_KEY, BuildConfig.FCM_SENDER_ID),
            launchActivity = MainActivity::class.java,
            smallIcon = R.drawable.ic_notification,
            // The Expo app's one channel, `default` ("WeldCRM Notifications").
            channels = listOf(PushChannel("default", getString(R.string.weldcrm_push_channel_name), NotificationManager.IMPORTANCE_HIGH)),
        )
    }
}
