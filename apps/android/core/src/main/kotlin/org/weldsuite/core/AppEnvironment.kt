package org.weldsuite.core

import android.content.Context
import android.content.Intent
import androidx.lifecycle.DefaultLifecycleObserver
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.LifecycleOwner
import androidx.lifecycle.ProcessLifecycleOwner
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.ExperimentalCoroutinesApi
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.SharingStarted
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.combine
import kotlinx.coroutines.flow.flatMapLatest
import kotlinx.coroutines.flow.flowOf
import kotlinx.coroutines.flow.map
import kotlinx.coroutines.flow.stateIn
import kotlinx.coroutines.launch
import okhttp3.OkHttpClient
import org.weldsuite.api.core.apis.DefaultApi as CoreApi
import org.weldsuite.api.core.models.AccountDeletionRequest
import org.weldsuite.api.core.models.ShownNotifications
import org.weldsuite.core.api.ApiAuth
import org.weldsuite.core.api.ApiClient
import org.weldsuite.core.api.ApiException
import org.weldsuite.core.api.apiCall
import org.weldsuite.core.auth.AuthSnapshot
import org.weldsuite.core.auth.OidcSession
import org.weldsuite.core.auth.Person
import org.weldsuite.core.auth.SignInOutcome
import org.weldsuite.core.auth.WorkspaceRef
import org.weldsuite.core.auth.storageIdFor
import org.weldsuite.core.lock.AppLock
import org.weldsuite.core.panel.PanelSettings
import org.weldsuite.core.panel.WeldPanel
import org.weldsuite.core.panel.createWeldPanel
import org.weldsuite.core.push.PushPayload
import org.weldsuite.core.push.PushProvider
import org.weldsuite.core.push.PushTokens
import org.weldsuite.core.realtime.RealtimeClient
import org.weldsuite.core.realtime.realtimeBase
import org.weldsuite.core.server.ConfigResult
import org.weldsuite.core.server.Result
import org.weldsuite.core.server.ServerConfigLoader
import org.weldsuite.core.server.ServerProblem
import org.weldsuite.core.server.assessServer
import org.weldsuite.core.server.isBelowMinimumVersion
import org.weldsuite.core.storage.PreferencesStore
import org.weldsuite.core.storage.SecureStore
import java.util.Locale
import java.util.concurrent.TimeUnit

/** Where the app is, from the server down to the workspace. The app shows one screen per state. */
sealed interface SessionState {
    data object Booting : SessionState

    data class ServerUnavailable(val problem: ServerProblem, val server: String) : SessionState

    data class UpdateRequired(val storeUrl: String) : SessionState

    data object SignedOut : SessionState

    /** Signed in without an active workspace: the list is loading, empty, or a choice is needed. */
    data class ChoosingWorkspace(val person: Person, val loading: Boolean, val workspaces: List<WorkspaceRef>) : SessionState

    data class Ready(val person: Person, val workspace: WorkspaceRef, val workspaces: List<WorkspaceRef>) : SessionState
}

/**
 * One per app process: the server, the session, the API client, the lock,
 * the realtime socket and push. Built in the app's `Application.onCreate`.
 *
 * @param lockRequired the app can't be used without biometrics or the passcode (WeldPass).
 * @param optionalLock the person can turn the app lock on in the app's settings.
 * @param usesWorkspaceClock the app shows task dates: read the workspace's time zone into [WorkspaceClock].
 * @param usesPush register this device for push once in a workspace (the `:push` module sets [pushProvider]).
 */
@OptIn(ExperimentalCoroutinesApi::class)
class AppEnvironment(
    context: Context,
    val app: AppIdentity,
    lockRequired: Boolean,
    optionalLock: Boolean = false,
    val usesPush: Boolean = false,
    private val usesWorkspaceClock: Boolean = false,
) {
    private val appContext = context.applicationContext
    val scope = CoroutineScope(SupervisorJob() + Dispatchers.Main.immediate)
    val http: OkHttpClient = OkHttpClient.Builder()
        .connectTimeout(15, TimeUnit.SECONDS)
        .readTimeout(30, TimeUnit.SECONDS)
        .build()
    private val cache = PreferencesStore(appContext)
    private val secure = SecureStore(appContext)
    private val configLoader = ServerConfigLoader(http, cache)

    val lock = AppLock(appContext, required = lockRequired, optionalKey = if (optionalLock) "${app.code}.appLock" else null)

    /** The workspace hub, once the server has booted (`realtimeUrl` in `/config.json`). */
    var realtime: RealtimeClient? = null
        private set

    /** This device's push tokens on the server, for an app that uses push. */
    var pushTokens: PushTokens? = null
        private set

    /** Where the push token comes from; set by the `:push` module. */
    var pushProvider: PushProvider? = null

    /**
     * WeldPanel product analytics, once the server has booted, when its
     * `/config.json` names a project (`env.VITE_WELDPANEL_TOKEN`): never on a
     * self-hosted install that doesn't. It follows [state] by itself; the
     * apps report their screens (`TrackScreens` in `:ui`) and their own events.
     */
    var panel: WeldPanel? = null
        private set

    private var realtimeWorkspace: String? = null

    /** Whether the server offers a feature (`unavailableFeatures` in `/config.json` doesn't name it). */
    fun isAvailable(feature: String): Boolean = feature !in unavailableFeatures

    /** The server this build starts on. A self-hosted choice comes later (plan native-mobile-apps.md). */
    val serverOrigin: String = app.euServerUrl.trimEnd('/')

    private val boot = MutableStateFlow<Boot>(Boot.Loading)
    private val sessionFlow = MutableStateFlow<OidcSession?>(null)

    /** The API client for the current server, once it has booted. */
    lateinit var api: ApiClient
        private set

    /** What the server says it doesn't offer (`unavailableFeatures` in `/config.json`). */
    var unavailableFeatures: Set<String> = emptySet()
        private set

    val state: StateFlow<SessionState> = combine(
        boot,
        sessionFlow.flatMapLatest { it?.snapshot ?: flowOf(AuthSnapshot()) },
    ) { boot, auth -> stateOf(boot, auth) }
        .stateIn(scope, SharingStarted.Eagerly, SessionState.Booting)

    init {
        ProcessLifecycleOwner.get().lifecycle.addObserver(object : DefaultLifecycleObserver {
            override fun onStart(owner: LifecycleOwner) {
                lock.onForeground()
                panel?.onForeground()
                scope.launch { clearReadNotifications() }
            }

            override fun onStop(owner: LifecycleOwner) {
                lock.onBackground()
                panel?.onBackground()
            }
        })
        // Signed in: consent, the person and their workspace; signed out: forget them.
        scope.launch { state.collect { panel?.sessionChanged(it) } }
        start()
    }

    /** Load the server's `/config.json` and the stored session. Again after a failure: "Try again". */
    fun start() {
        scope.launch {
            boot.value = Boot.Loading
            when (val result = configLoader.load(serverOrigin)) {
                is ConfigResult.Problem -> boot.value = Boot.Failed(result.problem)
                is ConfigResult.Loaded -> {
                    if (panel == null) {
                        panel = createWeldPanel(
                            context = appContext,
                            settings = PanelSettings.from(result.config.env, serverOrigin),
                            appVersion = app.versionName,
                            http = http,
                            scope = scope,
                            foreground = ProcessLifecycleOwner.get().lifecycle.currentState.isAtLeast(Lifecycle.State.STARTED),
                        )
                    }
                    unavailableFeatures = result.config.unavailableFeatures.orEmpty().toSet()
                    val minimum = result.config.mobile?.minVersions?.get(app.code)
                    if (isBelowMinimumVersion(app.versionName, minimum)) {
                        boot.value = Boot.Outdated
                        return@launch
                    }
                    when (val assessed = assessServer(result.config, app)) {
                        is Result.Failure -> boot.value = Boot.Failed(assessed.error)
                        is Result.Success -> {
                            if (sessionFlow.value == null) {
                                val session = OidcSession(
                                    context = appContext,
                                    settings = assessed.value,
                                    redirectUri = app.redirectUri,
                                    storageId = storageIdFor(serverOrigin),
                                    secure = secure,
                                    cache = cache,
                                    http = http,
                                    loadWorkspaces = ::loadWorkspaces,
                                    scope = scope,
                                )
                                val auth = sessionAuth(session)
                                api = ApiClient(serverOrigin, app.code, auth, http)
                                realtime = RealtimeClient(
                                    http = http,
                                    scope = scope,
                                    baseUrl = realtimeBase(result.config.realtimeUrl, serverOrigin),
                                    token = { session.getToken() },
                                    workspace = { session.activeWorkspaceId },
                                )
                                if (usesPush) {
                                    pushTokens = PushTokens(serverOrigin, app, auth, http, cache, storageIdFor(serverOrigin))
                                }
                                session.init()
                                sessionFlow.value = session
                            }
                            boot.value = Boot.Ready
                        }
                    }
                }
            }
        }
    }

    val session: OidcSession? get() = sessionFlow.value

    suspend fun signInIntent(createAccount: Boolean): kotlin.Result<Intent> {
        val session = sessionFlow.value ?: return kotlin.Result.failure(IllegalStateException("Not booted"))
        return session.signInIntent(createAccount, Locale.getDefault().language)
    }

    suspend fun completeSignIn(data: Intent?): SignInOutcome {
        val outcome = sessionFlow.value?.completeSignIn(data) ?: SignInOutcome.Cancelled
        if (outcome == SignInOutcome.SignedIn) panel?.signInCompleted()
        return outcome
    }

    fun chooseWorkspace(id: String) {
        sessionFlow.value?.setActiveWorkspace(id)
    }

    suspend fun reloadWorkspaces() {
        sessionFlow.value?.reloadWorkspaces()
    }

    suspend fun signOut() {
        panel?.track(WeldPanel.SIGNED_OUT)
        // While the token still works: no more pushes to this device.
        pushTokens?.unregisterEverywhere()
        realtime?.stop()
        realtimeWorkspace = null
        WorkspaceClock.use(null)
        // Before the session goes: the sign-in screen is already counted without the person.
        panel?.signedOut()
        sessionFlow.value?.signOut()
        lock.lockNow()
    }

    /** What deleting the account would delete, and what blocks it. */
    suspend fun accountDeletionStatus(): AccountDeletionCheck {
        if (!::api.isInitialized) return AccountDeletionCheck.Failed(notBooted())
        return runCatching { apiCall { api.create<CoreApi>().getAccountDeletionStatus() }.data }
            .fold({ AccountDeletionCheck.Loaded(AccountDeletionStatus.from(it)) }, ::accountDeletionCheck)
    }

    /**
     * Deletes the account for good (`POST /api/account/delete`), then signs
     * out on this phone. This device's push tokens go first, while the
     * account still has its workspaces; the push token comes back if the
     * deletion fails.
     */
    suspend fun deleteAccount(): AccountDeletionOutcome {
        if (!::api.isInitialized) return AccountDeletionOutcome.Failed(notBooted())
        pushTokens?.unregisterEverywhere()
        val failure = runCatching {
            apiCall { api.create<CoreApi>().deleteAccount(AccountDeletionRequest(confirmation = ACCOUNT_DELETION_CONFIRMATION)) }
        }.exceptionOrNull()
        if (failure == null) {
            signOut()
            return AccountDeletionOutcome.Deleted
        }
        val fresh = if ((failure as? ApiException)?.status == 409) accountDeletionStatus() else null
        val outcome = when {
            fresh is AccountDeletionCheck.Loaded && !fresh.status.canDelete -> AccountDeletionOutcome.Blocked(fresh.status)
            accountDeletionCheck(failure) == AccountDeletionCheck.Unavailable -> AccountDeletionOutcome.Unavailable
            else -> AccountDeletionOutcome.Failed(failure)
        }
        sessionFlow.value?.activeWorkspaceId?.let { didEnterWorkspace(it) }
        return outcome
    }

    private fun notBooted() = ApiException(status = null, code = null, message = "Not booted")

    /**
     * The person is in [workspace] (`SessionGate` calls this): the realtime
     * socket follows the workspace, [WorkspaceClock] takes its time zone, and
     * an app with push registers this device there.
     */
    suspend fun didEnterWorkspace(workspace: String) {
        if (usesWorkspaceClock) {
            WorkspaceClock.use(cache.get(timeZoneKey(workspace)))
            scope.launch { loadTimeZone(workspace) }
        }
        if (realtimeWorkspace != workspace) {
            realtimeWorkspace = workspace
            realtime?.restart()
        }
        scope.launch { clearReadNotifications() }
        val tokens = pushTokens ?: return
        val token = pushProvider?.token() ?: return
        tokens.registerFcm(token, workspace)
    }

    /**
     * Take away the notifications of what was read elsewhere: the server's
     * push that does so may have been held back while the app was closed.
     */
    private suspend fun clearReadNotifications() {
        val provider = pushProvider ?: return
        if (!::api.isInitialized || sessionFlow.value?.activeWorkspaceId == null) return
        val shown = provider.shownNotificationIds().take(MAX_SHOWN)
        if (shown.isEmpty()) return
        val read = runCatching { apiCall { api.create<CoreApi>().checkShownNotifications(ShownNotifications(shown)) } }.getOrNull() ?: return
        provider.clearNotifications(read.data.readIds.toSet())
    }

    /**
     * The workspace's time zone from the server, kept for the next start. A
     * failed read leaves the one known before.
     */
    private suspend fun loadTimeZone(workspace: String) {
        val settings = runCatching { apiCall { api.create<CoreApi>().getWorkspaceSettings() } }.getOrNull() ?: return
        // The request named the workspace active when it was sent.
        if (sessionFlow.value?.activeWorkspaceId != workspace) return
        val zone = settings.data?.timezone
        if (zone.isNullOrBlank()) cache.remove(timeZoneKey(workspace)) else cache.set(timeZoneKey(workspace), zone)
        WorkspaceClock.use(zone)
    }

    private companion object {
        /** The most notifications the server is asked about at once. */
        const val MAX_SHOWN = 200
    }

    private fun timeZoneKey(workspace: String) = "weldsuite:workspace-time-zone:$workspace"

    /** A new FCM token (the `:push` module's service): register it in the active workspace. */
    fun pushTokenChanged(token: String) {
        val workspace = sessionFlow.value?.activeWorkspaceId ?: return
        val tokens = pushTokens ?: return
        scope.launch { tokens.registerFcm(token, workspace) }
    }

    /** Whether a push came from this server (`data.server`); one from a server the app no longer uses is ignored. */
    fun acceptsPush(payload: PushPayload): Boolean {
        val server = payload.server ?: return true
        return server.trimEnd('/').substringAfter("://") == serverOrigin.substringAfter("://")
    }

    private suspend fun loadWorkspaces(token: String): List<WorkspaceRef>? {
        if (!::api.isInitialized) return null
        return runCatching {
            apiCall { api.create<CoreApi>().listWorkspaces() }.data.map { WorkspaceRef(it.id, it.name, it.slug) }
        }.getOrNull()
    }

    private fun sessionAuth(session: OidcSession) = object : ApiAuth {
        override suspend fun token(): String? = session.getToken()
        override suspend fun refreshedToken(): String? = session.refreshToken()
        override val workspaceId: String? get() = session.activeWorkspaceId
    }

    private fun stateOf(boot: Boot, auth: AuthSnapshot): SessionState = when (boot) {
        Boot.Loading -> SessionState.Booting
        is Boot.Failed -> SessionState.ServerUnavailable(boot.problem, serverOrigin.removePrefix("https://"))
        Boot.Outdated -> SessionState.UpdateRequired(app.storeUrl)
        Boot.Ready -> {
            val person = auth.person
            val active = auth.workspaces.firstOrNull { it.id == auth.activeWorkspaceId }
            when {
                !auth.isLoaded -> SessionState.Booting
                person == null -> SessionState.SignedOut
                active != null -> SessionState.Ready(person, active, auth.workspaces)
                else -> SessionState.ChoosingWorkspace(person, auth.isLoadingWorkspaces, auth.workspaces)
            }
        }
    }

    private sealed interface Boot {
        data object Loading : Boot
        data class Failed(val problem: ServerProblem) : Boot
        data object Outdated : Boot
        data object Ready : Boot
    }
}
