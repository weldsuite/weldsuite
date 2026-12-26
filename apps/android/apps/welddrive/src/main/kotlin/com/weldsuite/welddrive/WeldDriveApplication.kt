package com.weldsuite.welddrive

import android.app.Application
import kotlinx.coroutines.launch
import org.weldsuite.core.AppEnvironment
import org.weldsuite.core.AppIdentity
import org.weldsuite.core.SessionState
import org.weldsuite.push.FcmOptions
import org.weldsuite.push.PushChannel
import org.weldsuite.push.WeldPush
import org.weldsuite.ui.AppearancePreference
import org.weldsuite.ui.forgetPlatformPages

class WeldDriveApplication : Application() {
    lateinit var env: AppEnvironment
        private set

    lateinit var appearance: AppearancePreference
        private set

    lateinit var repository: DriveRepository
        private set

    lateinit var files: FileCache
        private set

    lateinit var uploader: Uploader
        private set

    lateinit var view: ViewPreference
        private set

    override fun onCreate() {
        super.onCreate()
        env = AppEnvironment(
            context = this,
            app = AppIdentity(
                code = "welddrive",
                name = getString(R.string.welddrive_app_name),
                scheme = "welddrive",
                // Files are part of the core platform, which every server runs.
                requiredModules = listOf("core"),
                euServerUrl = BuildConfig.EU_SERVER_URL,
                versionName = BuildConfig.VERSION_NAME,
                storeUrl = "https://play.google.com/store/apps/details?id=com.weldsuite.welddrive",
            ),
            lockRequired = false,
            optionalLock = true,
            usesPush = true,
        )
        appearance = AppearancePreference(this, "welddrive")
        view = ViewPreference(this)
        repository = DriveRepository(env)
        files = FileCache(this, repository)
        uploader = Uploader(env, repository)
        // Signed out: nothing the person opened stays on the phone.
        env.scope.launch {
            env.state.collect { state ->
                if (state == SessionState.SignedOut) {
                    repository.clear()
                    files.clear()
                    forgetPlatformPages(this@WeldDriveApplication)
                }
            }
        }
        WeldPush.init(
            context = this,
            env = env,
            options = FcmOptions(BuildConfig.FCM_PROJECT_ID, BuildConfig.FCM_APP_ID, BuildConfig.FCM_API_KEY, BuildConfig.FCM_SENDER_ID),
            launchActivity = MainActivity::class.java,
            smallIcon = R.drawable.ic_notification,
            // A teammate shared something (the server's `welddrive` category).
            channels = listOf(PushChannel("welddrive", getString(R.string.welddrive_notifications_channel))),
        )
    }
}
