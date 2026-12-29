package com.weldsuite.weldmeet.ui

import android.net.Uri
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.WindowInsets
import androidx.compose.foundation.layout.consumeWindowInsets
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.padding
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.outlined.Event
import androidx.compose.material.icons.outlined.History
import androidx.compose.material.icons.outlined.People
import androidx.compose.material.icons.outlined.Settings
import androidx.compose.material.icons.outlined.Videocam
import androidx.compose.material3.Icon
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Scaffold
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.key
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.text.style.TextOverflow
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import androidx.navigation.NavGraph.Companion.findStartDestination
import androidx.navigation.NavHostController
import androidx.navigation.NavType
import androidx.navigation.compose.NavHost
import androidx.navigation.compose.composable
import androidx.navigation.compose.currentBackStackEntryAsState
import androidx.navigation.compose.rememberNavController
import androidx.navigation.navArgument
import com.weldsuite.weldmeet.MeetLinks
import com.weldsuite.weldmeet.MeetLogic
import com.weldsuite.weldmeet.MeetRepository
import com.weldsuite.weldmeet.MeetRoute
import com.weldsuite.weldmeet.R
import com.weldsuite.weldmeet.room.MeetingRoom
import kotlinx.coroutines.CancellationException
import org.weldsuite.core.AppEnvironment
import org.weldsuite.core.SessionState
import org.weldsuite.push.NotificationPermissionRequest
import org.weldsuite.push.WeldPush
import org.weldsuite.ui.AppearancePreference
import org.weldsuite.ui.NavigationBar
import org.weldsuite.ui.NavigationBarItem
import org.weldsuite.ui.Surface
import org.weldsuite.ui.TabLabel
import org.weldsuite.ui.ToastHost
import org.weldsuite.ui.Toaster
import org.weldsuite.ui.Tokens
import org.weldsuite.ui.TrackScreens
import org.weldsuite.ui.WorkspacePicker
import org.weldsuite.ui.clickable
import org.weldsuite.ui.tagged

private enum class Tab(val route: String, val label: Int, val icon: ImageVector, val tag: String) {
    Upcoming("upcoming", R.string.weldmeet_tabs_upcoming, Icons.Outlined.Event, "tab-upcoming"),
    History("history", R.string.weldmeet_tabs_history, Icons.Outlined.History, "tab-history"),
    People("people", R.string.weldmeet_tabs_people, Icons.Outlined.People, "tab-people"),
    Settings("settings", R.string.weldmeet_tabs_settings, Icons.Outlined.Settings, "tab-settings"),
}

private const val MEETING_ROUTE = "meeting/{id}"
private const val ROOM_ROUTE = "meeting/{id}/room"
private const val NEW_ROUTE = "new"
private const val JOIN_ROUTE = "join?code={code}"
private const val PERSON_ROUTE = "person/{id}"

/** WeldMeet once signed in and in a workspace: the tabs, a meeting, its room, a new meeting. */
@Composable
fun WeldMeetApp(
    env: AppEnvironment,
    repository: MeetRepository,
    room: MeetingRoom,
    session: SessionState.Ready,
    appearance: AppearancePreference,
) {
    NotificationPermissionRequest()
    val toaster = remember { Toaster() }
    val scope = rememberCoroutineScope()
    val notify: (String) -> Unit = { toaster.show(it, scope) }
    var switching by remember { mutableStateOf(false) }

    if (switching) {
        WorkspacePicker(session.workspaces, current = session.workspace.id, onChoose = { id ->
            // A meeting belongs to its workspace: out of it first.
            if (id != session.workspace.id) room.leave()
            env.chooseWorkspace(id)
            switching = false
        })
        return
    }

    ToastHost(toaster) {
        // Another workspace starts over, on its own tabs.
        key(session.workspace.id) {
            MeetNavigation(env, repository, room, session, appearance, notify, onSwitchWorkspace = { switching = true })
        }
    }
}

@Composable
private fun MeetNavigation(
    env: AppEnvironment,
    repository: MeetRepository,
    room: MeetingRoom,
    session: SessionState.Ready,
    appearance: AppearancePreference,
    notify: (String) -> Unit,
    onSwitchWorkspace: () -> Unit,
) {
    val context = LocalContext.current
    val nav = rememberNavController()
    TrackScreens(env, nav)
    val userId = session.person.id
    val workspaceId = session.workspace.id
    val open: (MeetRoute) -> Unit = { route -> navigate(nav, route) }
    val failed = stringResource(R.string.weldmeet_meeting_action_failed)

    // A tapped notification: its meeting.
    val tap by WeldPush.pendingTap.collectAsStateWithLifecycle()
    LaunchedEffect(tap) {
        if (tap != null) WeldPush.takeTap()?.let { open(MeetLogic.routeForPush(it.values)) }
    }
    // A weldmeet:// link, or the meeting's ongoing notification.
    val link by MeetLinks.pending.collectAsStateWithLifecycle()
    LaunchedEffect(link) {
        if (link != null) MeetLinks.take()?.let(open)
    }

    /** Into a meeting just started: its page under the room, so leaving lands on it. */
    fun enterStarted(meetingId: String, popUpTo: String?) {
        nav.navigate("meeting/$meetingId") {
            if (popUpTo != null) popUpTo(popUpTo) { inclusive = true }
            launchSingleTop = true
        }
        nav.navigate("meeting/$meetingId/room") { launchSingleTop = true }
    }

    val roomState by room.state.collectAsStateWithLifecycle()
    val entry by nav.currentBackStackEntryAsState()
    val route = entry?.destination?.route
    val showTabs = Tab.entries.any { it.route == route }
    val showReturn = roomState.inMeeting && route != ROOM_ROUTE && roomState.meetingId != null
    Scaffold(
        contentWindowInsets = WindowInsets(0, 0, 0, 0),
        bottomBar = {
            Column {
                if (showReturn) {
                    ReturnBar(roomState.title, padForNavigation = !showTabs) {
                        roomState.meetingId?.let { open(MeetRoute.Room(it)) }
                    }
                }
                if (showTabs) TabBar(nav)
            }
        },
    ) { padding ->
        NavHost(nav, startDestination = Tab.Upcoming.route, modifier = Modifier.padding(padding).consumeWindowInsets(padding)) {
            composable(Tab.Upcoming.route) {
                UpcomingScreen(
                    env = env,
                    repository = repository,
                    onOpen = { id -> open(MeetRoute.Meeting(id)) },
                    onJoin = { id -> open(MeetRoute.Room(id)) },
                    onNew = { open(MeetRoute.New) },
                    onJoinWithCode = { open(MeetRoute.Join(null)) },
                )
            }
            composable(Tab.History.route) {
                HistoryScreen(env, repository, onOpen = { id -> open(MeetRoute.Meeting(id)) })
            }
            composable(Tab.People.route) {
                PeopleScreen(repository, onOpen = { id -> nav.navigate("person/$id") { launchSingleTop = true } })
            }
            composable(Tab.Settings.route) {
                SettingsScreen(env, session, appearance, onSwitchWorkspace)
            }
            composable(MEETING_ROUTE) { backStack ->
                val id = backStack.arguments?.getString("id").orEmpty()
                // launchSingleTop reuses the back-stack entry when this screen opens
                // for another record (a link or push over it); keyed by id, its
                // remembered state starts over instead of keeping the last record's.
                key(id) {
                    MeetingScreen(
                        env = env,
                        repository = repository,
                        id = id,
                        userId = userId,
                        workspaceId = workspaceId,
                        onBack = { nav.popBackStack() },
                        onJoin = { meetingId -> open(MeetRoute.Room(meetingId)) },
                        notify = notify,
                    )
                }
            }
            composable(ROOM_ROUTE) { backStack ->
                val id = backStack.arguments?.getString("id").orEmpty()
                key(id) {
                    RoomScreen(room, id, userId, onClose = { nav.popBackStack() }, notify = notify)
                }
            }
            composable(NEW_ROUTE) {
                NewMeetingScreen(
                    repository = repository,
                    room = room,
                    userId = userId,
                    workspaceId = workspaceId,
                    onBack = { nav.popBackStack() },
                    onStarted = { id -> enterStarted(id, popUpTo = NEW_ROUTE) },
                    onCreated = { id ->
                        nav.navigate("meeting/$id") {
                            popUpTo(NEW_ROUTE) { inclusive = true }
                        }
                    },
                    onJoinCode = { code -> open(MeetRoute.Join(code)) },
                    notify = notify,
                )
            }
            composable(
                JOIN_ROUTE,
                arguments = listOf(navArgument("code") { type = NavType.StringType; nullable = true; defaultValue = null }),
            ) { backStack ->
                val code = backStack.arguments?.getString("code")?.takeIf { it.isNotBlank() }
                JoinScreen(
                    repository = repository,
                    code = code,
                    workspaceId = workspaceId,
                    onBack = { nav.popBackStack() },
                    onFound = { id ->
                        nav.navigate("meeting/$id") {
                            popUpTo(JOIN_ROUTE) { inclusive = true }
                        }
                    },
                    onCode = { next -> open(MeetRoute.Join(next)) },
                )
            }
            composable(PERSON_ROUTE) { backStack ->
                val id = backStack.arguments?.getString("id").orEmpty()
                key(id) {
                    PersonScreen(
                        env = env,
                        repository = repository,
                        id = id,
                        onBack = { nav.popBackStack() },
                        onOpenMeeting = { meetingId -> open(MeetRoute.Meeting(meetingId)) },
                        onMeetNow = { contact ->
                            val title = context.getString(R.string.weldmeet_people_meeting_with, contact.name)
                            val started = repository.startInstant(title)
                            // The meeting runs either way; a failed invitation is said.
                            contact.email?.let { email ->
                                try {
                                    repository.invite(started.meetingId, email, contact.name)
                                } catch (cancelled: CancellationException) {
                                    throw cancelled
                                } catch (_: Exception) {
                                    notify(failed)
                                }
                            }
                            room.enterInstant(started, title, userId)
                            enterStarted(started.meetingId, popUpTo = null)
                        },
                        notify = notify,
                    )
                }
            }
        }
    }
}

private fun navigate(nav: NavHostController, route: MeetRoute) {
    when (route) {
        MeetRoute.Upcoming -> nav.popBackStack(Tab.Upcoming.route, inclusive = false)
        MeetRoute.History -> openTab(nav, Tab.History.route)
        MeetRoute.Settings -> openTab(nav, Tab.Settings.route)
        MeetRoute.New -> nav.navigate(NEW_ROUTE) { launchSingleTop = true }
        is MeetRoute.Meeting -> nav.navigate("meeting/${route.id}") { launchSingleTop = true }
        is MeetRoute.Room -> nav.navigate("meeting/${route.id}/room") { launchSingleTop = true }
        is MeetRoute.Join -> nav.navigate(route.code?.let { "join?code=${Uri.encode(it)}" } ?: "join") { launchSingleTop = true }
    }
}

private fun openTab(nav: NavHostController, route: String) {
    nav.navigate(route) {
        popUpTo(nav.graph.findStartDestination().id) { saveState = true }
        launchSingleTop = true
        restoreState = true
    }
}

/** The meeting the person is still in, while they look elsewhere in the app. */
@Composable
private fun ReturnBar(title: String, padForNavigation: Boolean, onClick: () -> Unit) {
    Surface(color = Tokens.Status.success.current(), contentColor = Color.White) {
        Row(
            Modifier
                .fillMaxWidth()
                .clickable(onClick = onClick)
                .then(if (padForNavigation) Modifier.navigationBarsPadding() else Modifier)
                .padding(horizontal = Tokens.Spacing.l, vertical = Tokens.Spacing.m)
                .tagged("room-return"),
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.spacedBy(Tokens.Spacing.s),
        ) {
            Icon(Icons.Outlined.Videocam, contentDescription = null)
            Text(stringResource(R.string.weldmeet_room_back_to_meeting), style = MaterialTheme.typography.titleSmall)
            if (title.isNotBlank()) {
                Text(title, style = MaterialTheme.typography.bodyMedium, maxLines = 1, overflow = TextOverflow.Ellipsis, modifier = Modifier.weight(1f))
            }
        }
    }
}

@Composable
private fun TabBar(nav: NavHostController) {
    val entry by nav.currentBackStackEntryAsState()
    val route = entry?.destination?.route
    NavigationBar {
        Tab.entries.forEach { tab ->
            NavigationBarItem(
                selected = route == tab.route,
                onClick = { openTab(nav, tab.route) },
                icon = { Icon(tab.icon, contentDescription = null) },
                label = { TabLabel(stringResource(tab.label)) },
                modifier = Modifier.tagged(tab.tag),
            )
        }
    }
}
