package com.weldsuite.weldagent.ui

import androidx.compose.foundation.layout.WindowInsets
import androidx.compose.foundation.layout.consumeWindowInsets
import androidx.compose.foundation.layout.padding
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.outlined.AutoAwesome
import androidx.compose.material.icons.outlined.Dashboard
import androidx.compose.material.icons.outlined.MoreHoriz
import androidx.compose.material.icons.outlined.SmartToy
import androidx.compose.material.icons.outlined.Timeline
import androidx.compose.material3.Icon
import androidx.compose.material3.Scaffold
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.key
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.res.stringResource
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import androidx.navigation.NavGraph.Companion.findStartDestination
import androidx.navigation.NavHostController
import androidx.navigation.compose.NavHost
import androidx.navigation.compose.composable
import androidx.navigation.compose.currentBackStackEntryAsState
import androidx.navigation.compose.rememberNavController
import com.weldsuite.weldagent.AgentLinks
import com.weldsuite.weldagent.AgentLogic
import com.weldsuite.weldagent.AgentRepository
import com.weldsuite.weldagent.AgentRoute
import com.weldsuite.weldagent.R
import org.weldsuite.core.AppEnvironment
import org.weldsuite.core.SessionState
import org.weldsuite.push.NotificationPermissionRequest
import org.weldsuite.push.WeldPush
import org.weldsuite.ui.AppearancePreference
import org.weldsuite.ui.NavigationBar
import org.weldsuite.ui.NavigationBarItem
import org.weldsuite.ui.TabLabel
import org.weldsuite.ui.ToastHost
import org.weldsuite.ui.Toaster
import org.weldsuite.ui.TrackScreens
import org.weldsuite.ui.WorkspacePicker
import org.weldsuite.ui.tagged

/**
 * The bottom tabs. "New chat" isn't a screen of its own: like the Expo
 * app's placeholder tab it opens the new-chat screen on top.
 */
private enum class Tab(val route: String?, val label: Int, val icon: ImageVector, val tag: String) {
    Home("home", R.string.weldagent_tabs_home, Icons.Outlined.Dashboard, "tab-home"),
    Agents("agents", R.string.weldagent_tabs_agents, Icons.Outlined.SmartToy, "tab-agents"),
    NewChat(null, R.string.weldagent_tabs_new_chat, Icons.Outlined.AutoAwesome, "tab-new-chat"),
    Activity("activity", R.string.weldagent_tabs_activity, Icons.Outlined.Timeline, "tab-activity"),
    More("more", R.string.weldagent_tabs_more, Icons.Outlined.MoreHoriz, "tab-more"),
}

private const val AGENT_ROUTE = "agent/{id}"
private const val CHAT_ROUTE = "chat/{id}"
private const val NEW_AGENT_ROUTE = "agent-new"
private const val NEW_CHAT_ROUTE = "chat-new"
private const val CREDITS_ROUTE = "credits"
private const val SETTINGS_ROUTE = "settings"

/** The chat on screen, so a notification about it doesn't pop up over it. */
object OpenChat {
    @Volatile
    var id: String? = null
}

/** WeldAgent once signed in, in a workspace and unlocked. */
@Composable
fun WeldAgentApp(env: AppEnvironment, repository: AgentRepository, session: SessionState.Ready, appearance: AppearancePreference) {
    NotificationPermissionRequest()
    val toaster = remember { Toaster() }
    val scope = rememberCoroutineScope()
    val notify: (String) -> Unit = { toaster.show(it, scope) }
    var switching by remember { mutableStateOf(false) }

    DisposableEffect(Unit) {
        WeldPush.shouldShow = { payload ->
            val open = OpenChat.id
            open == null || AgentLogic.chatIdFromPush(payload.values) != open
        }
        onDispose { WeldPush.shouldShow = { true } }
    }

    if (switching) {
        WorkspacePicker(session.workspaces, current = session.workspace.id, onChoose = {
            env.chooseWorkspace(it)
            switching = false
        })
        return
    }

    ToastHost(toaster) {
        // Another workspace starts over: its own agents, chats and credits.
        key(session.workspace.id) {
            LaunchedEffect(Unit) { repository.clear() }
            AgentNavigation(env, repository, session, appearance, notify, onSwitchWorkspace = { switching = true })
        }
    }
}

@Composable
private fun AgentNavigation(
    env: AppEnvironment,
    repository: AgentRepository,
    session: SessionState.Ready,
    appearance: AppearancePreference,
    notify: (String) -> Unit,
    onSwitchWorkspace: () -> Unit,
) {
    val nav = rememberNavController()
    TrackScreens(env, nav)
    val open: (AgentRoute) -> Unit = { route -> navigate(nav, route) }
    val back: () -> Unit = { nav.popBackStack() }

    // A tapped notification: its chat or agent.
    val tap by WeldPush.pendingTap.collectAsStateWithLifecycle()
    LaunchedEffect(tap) {
        if (tap != null) WeldPush.takeTap()?.let { payload -> AgentLogic.routeForPush(payload.values)?.let(open) }
    }
    // A weldagent:// link.
    val link by AgentLinks.pending.collectAsStateWithLifecycle()
    LaunchedEffect(link) {
        if (link != null) AgentLinks.take()?.let(open)
    }

    val entry by nav.currentBackStackEntryAsState()
    val current = entry?.destination?.route
    val showTabs = Tab.entries.any { it.route != null && it.route == current }
    Scaffold(
        contentWindowInsets = WindowInsets(0, 0, 0, 0),
        bottomBar = { if (showTabs) TabBar(nav, current) { open(AgentRoute.NewChat) } },
    ) { padding ->
        NavHost(nav, startDestination = Tab.Home.route.orEmpty(), modifier = Modifier.padding(padding).consumeWindowInsets(padding)) {
            composable(Tab.Home.route.orEmpty()) { HomeScreen(repository, open) }
            composable(Tab.Agents.route.orEmpty()) { AgentsScreen(repository, open) }
            composable(Tab.Activity.route.orEmpty()) { ActivityScreen(repository, open) }
            composable(Tab.More.route.orEmpty()) { MoreScreen(session, open) }
            composable(AGENT_ROUTE) { backStack ->
                val id = backStack.arguments?.getString("id").orEmpty()
                // launchSingleTop reuses the back-stack entry when this screen opens
                // for another record (a link or push over it); keyed by id, its
                // remembered state starts over instead of keeping the last record's.
                key(id) {
                    AgentDetailScreen(env, repository, id, onBack = back, onOpenChat = { chatId ->
                        nav.navigate("chat/$chatId") { launchSingleTop = true }
                    }, notify = notify)
                }
            }
            composable(NEW_AGENT_ROUTE) {
                AgentNewScreen(repository, onBack = back, onCreated = { id ->
                    nav.navigate("agent/$id") { popUpTo(NEW_AGENT_ROUTE) { inclusive = true } }
                }, notify = notify)
            }
            composable(NEW_CHAT_ROUTE) {
                ChatNewScreen(env, repository, onBack = back, onNewAgent = { open(AgentRoute.NewAgent) }, onCreated = { id ->
                    nav.navigate("chat/$id") { popUpTo(NEW_CHAT_ROUTE) { inclusive = true } }
                }, notify = notify)
            }
            composable(CHAT_ROUTE) { backStack ->
                val id = backStack.arguments?.getString("id").orEmpty()
                key(id) {
                    ChatScreen(env, repository, id, onBack = back, onCredits = { open(AgentRoute.Credits) }, notify = notify)
                }
            }
            composable(CREDITS_ROUTE) { CreditsScreen(env, repository, onBack = back) }
            composable(SETTINGS_ROUTE) { SettingsScreen(env, session, appearance, onBack = back, onSwitchWorkspace = onSwitchWorkspace) }
        }
    }
}

private fun navigate(nav: NavHostController, route: AgentRoute) {
    fun tab(name: String) = nav.navigate(name) {
        popUpTo(nav.graph.findStartDestination().id) { saveState = true }
        launchSingleTop = true
        restoreState = true
    }
    when (route) {
        AgentRoute.Home -> nav.popBackStack(Tab.Home.route.orEmpty(), inclusive = false)
        AgentRoute.Agents -> tab(Tab.Agents.route.orEmpty())
        AgentRoute.Activity -> tab(Tab.Activity.route.orEmpty())
        AgentRoute.More -> tab(Tab.More.route.orEmpty())
        AgentRoute.NewChat -> nav.navigate(NEW_CHAT_ROUTE) { launchSingleTop = true }
        AgentRoute.NewAgent -> nav.navigate(NEW_AGENT_ROUTE) { launchSingleTop = true }
        AgentRoute.Credits -> nav.navigate(CREDITS_ROUTE) { launchSingleTop = true }
        AgentRoute.Settings -> nav.navigate(SETTINGS_ROUTE) { launchSingleTop = true }
        is AgentRoute.Agent -> nav.navigate("agent/${route.id}") { launchSingleTop = true }
        is AgentRoute.Chat -> nav.navigate("chat/${route.id}") { launchSingleTop = true }
    }
}

@Composable
private fun TabBar(nav: NavHostController, current: String?, onNewChat: () -> Unit) {
    NavigationBar {
        Tab.entries.forEach { tab ->
            NavigationBarItem(
                selected = tab.route != null && current == tab.route,
                onClick = {
                    val route = tab.route
                    if (route == null) {
                        onNewChat()
                    } else {
                        nav.navigate(route) {
                            popUpTo(nav.graph.findStartDestination().id) { saveState = true }
                            launchSingleTop = true
                            restoreState = true
                        }
                    }
                },
                icon = { Icon(tab.icon, contentDescription = null) },
                label = { TabLabel(stringResource(tab.label)) },
                modifier = Modifier.tagged(tab.tag),
            )
        }
    }
}
