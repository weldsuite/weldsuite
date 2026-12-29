package com.weldsuite.weldflow.ui

import android.net.Uri
import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.WindowInsets
import androidx.compose.foundation.layout.consumeWindowInsets
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.outlined.Folder
import androidx.compose.material.icons.outlined.Home
import androidx.compose.material.icons.outlined.Menu
import androidx.compose.material.icons.outlined.Schedule
import androidx.compose.material.icons.outlined.TaskAlt
import androidx.compose.material3.Icon
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Scaffold
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.key
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.produceState
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.lifecycle.compose.LifecycleResumeEffect
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import androidx.lifecycle.viewmodel.compose.viewModel
import androidx.navigation.NavGraph.Companion.findStartDestination
import androidx.navigation.NavHostController
import androidx.navigation.NavType
import androidx.navigation.compose.NavHost
import androidx.navigation.compose.composable
import androidx.navigation.compose.currentBackStackEntryAsState
import androidx.navigation.compose.rememberNavController
import androidx.navigation.navArgument
import com.weldsuite.weldflow.FlowLinks
import com.weldsuite.weldflow.FlowLogic
import com.weldsuite.weldflow.FlowRepository
import com.weldsuite.weldflow.FlowRoute
import com.weldsuite.weldflow.R
import com.weldsuite.weldflow.RunningTimer
import kotlinx.coroutines.launch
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
    Home("home", R.string.weldflow_tabs_home, Icons.Outlined.Home, "tab-home"),
    Projects("projects", R.string.weldflow_tabs_projects, Icons.Outlined.Folder, "tab-projects"),
    MyTasks("my-tasks", R.string.weldflow_tabs_my_tasks, Icons.Outlined.TaskAlt, "tab-my-tasks"),
    More("more", R.string.weldflow_tabs_more, Icons.Outlined.Menu, "tab-more"),
}

// Internal routes; the weldflow:// link shapes are parsed by FlowLogic.routeForLink.
private const val PROJECT_ROUTE = "project/{projectId}"
private const val SPRINT_ROUTE = "sprint/{projectId}"
private const val BOARDS_ROUTE = "boards/{projectId}"
private const val BOARD_ROUTE = "board/{boardId}?name={name}&legacy={legacy}"
private const val TASK_ROUTE = "task/{projectId}/{taskId}"
private const val NEW_TASK_ROUTE = "task-new/{projectId}"
private const val EDIT_TASK_ROUTE = "task-edit/{projectId}/{taskId}"
private const val TIME_ROUTE = "time"
private const val SETTINGS_ROUTE = "settings"
private const val PRIVACY_ROUTE = "settings/privacy"

/** The task on screen, so a push about it doesn't pop up over it. */
internal object OpenTask {
    @Volatile
    var id: String? = null
}

/** WeldFlow once signed in, in a workspace and unlocked. */
@Composable
fun WeldFlowApp(env: AppEnvironment, repository: FlowRepository, session: SessionState.Ready, appearance: AppearancePreference) {
    NotificationPermissionRequest()
    val toaster = remember { Toaster() }
    val scope = rememberCoroutineScope()
    val notify: (String) -> Unit = { toaster.show(it, scope) }
    var switching by remember { mutableStateOf(false) }

    DisposableEffect(Unit) {
        WeldPush.shouldShow = { payload ->
            val open = OpenTask.id
            open == null || FlowLogic.taskIdFromPush(payload.values) != open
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
        // Another workspace starts over: its own projects, tasks, labels and timer.
        key(session.workspace.id) {
            LaunchedEffect(Unit) { repository.clear() }
            FlowNavigation(env, repository, session, appearance, notify, onSwitchWorkspace = { switching = true })
        }
    }
}

@Composable
private fun FlowNavigation(
    env: AppEnvironment,
    repository: FlowRepository,
    session: SessionState.Ready,
    appearance: AppearancePreference,
    notify: (String) -> Unit,
    onSwitchWorkspace: () -> Unit,
) {
    val nav = rememberNavController()
    TrackScreens(env, nav)
    var pickProject by rememberSaveable { mutableStateOf(false) }
    val open: (FlowRoute) -> Unit = { route ->
        if (route == FlowRoute.PickProjectForTask) pickProject = true
        navigate(nav, route)
    }
    val back: () -> Unit = { nav.popBackStack() }

    // A tapped notification: its task or project.
    val tap by WeldPush.pendingTap.collectAsStateWithLifecycle()
    LaunchedEffect(tap) {
        if (tap != null) WeldPush.takeTap()?.let { payload -> FlowLogic.routeForPush(payload.values)?.let(open) }
    }
    // A weldflow:// link.
    val link by FlowLinks.pending.collectAsStateWithLifecycle()
    LaunchedEffect(link) {
        if (link != null) FlowLinks.take()?.let(open)
    }
    // The running timer goes stale after 30 seconds (one started on the web shows up then).
    val scope = rememberCoroutineScope()
    LifecycleResumeEffect(Unit) {
        val job = scope.launch { runCatching { repository.refreshTimer() } }
        onPauseOrDispose { job.cancel() }
    }

    val entry by nav.currentBackStackEntryAsState()
    val route = entry?.destination?.route
    val showTabs = Tab.entries.any { it.route == route }
    LaunchedEffect(route) { runCatching { repository.refreshTimer() } }

    Scaffold(
        contentWindowInsets = WindowInsets(0, 0, 0, 0),
        bottomBar = {
            if (showTabs) {
                Column {
                    RunningTimerBar(repository, open)
                    TabBar(nav)
                }
            }
        },
    ) { padding ->
        NavHost(nav, startDestination = Tab.Home.route, modifier = Modifier.padding(padding).consumeWindowInsets(padding)) {
            composable(Tab.Home.route) {
                HomeScreen(env, viewModel { HomeViewModel(repository) }, session.workspace.name, open)
            }
            composable(Tab.Projects.route) {
                ProjectsScreen(env, viewModel { ProjectsViewModel(repository) }, open)
            }
            composable(Tab.MyTasks.route) {
                MyTasksScreen(env, viewModel { MyTasksViewModel(repository) }, pickProject, onPickedHandled = { pickProject = false }, open)
            }
            composable(Tab.More.route) {
                MoreScreen(env, session, appearance, open)
            }
            composable(PROJECT_ROUTE) { backStack ->
                val projectId = backStack.arguments?.getString("projectId").orEmpty()
                // launchSingleTop reuses the back-stack entry (and its view
                // models) when this screen opens for another record; keyed by
                // id, the screen and its view model start over.
                key(projectId) {
                    ProjectScreen(env, viewModel(key = "project-$projectId") { ProjectViewModel(repository, projectId) }, projectId, back, open)
                }
            }
            composable(SPRINT_ROUTE) { backStack ->
                val projectId = backStack.arguments?.getString("projectId").orEmpty()
                key(projectId) {
                    SprintScreen(env, viewModel(key = "sprint-$projectId") { SprintViewModel(repository, projectId) }, projectId, session.person.id, notify, back, open)
                }
            }
            composable(BOARDS_ROUTE) { backStack ->
                val projectId = backStack.arguments?.getString("projectId").orEmpty()
                key(projectId) {
                    BoardsScreen(env, viewModel(key = "boards-$projectId") { BoardsViewModel(repository, projectId) }, back, open)
                }
            }
            composable(
                BOARD_ROUTE,
                arguments = listOf(
                    navArgument("name") {
                        type = NavType.StringType
                        nullable = true
                        defaultValue = null
                    },
                    navArgument("legacy") {
                        type = NavType.BoolType
                        defaultValue = false
                    },
                ),
            ) { backStack ->
                val boardId = backStack.arguments?.getString("boardId").orEmpty()
                val legacy = backStack.arguments?.getBoolean("legacy") ?: false
                key(boardId) {
                    BoardScreen(viewModel(key = "board-$boardId") { BoardViewModel(repository, boardId, legacy) }, backStack.arguments?.getString("name"), back)
                }
            }
            composable(TASK_ROUTE) { backStack ->
                val projectId = backStack.arguments?.getString("projectId").orEmpty()
                val taskId = backStack.arguments?.getString("taskId").orEmpty()
                DisposableEffect(taskId) {
                    OpenTask.id = taskId
                    onDispose { if (OpenTask.id == taskId) OpenTask.id = null }
                }
                key(taskId) {
                    TaskScreen(env, viewModel(key = "task-$taskId") { TaskViewModel(repository, projectId, taskId) }, projectId, notify, back, open)
                }
            }
            composable(NEW_TASK_ROUTE) { backStack ->
                val projectId = backStack.arguments?.getString("projectId").orEmpty()
                key(projectId) {
                    TaskFormScreen(viewModel(key = "new-task-$projectId") { TaskFormViewModel(repository, projectId, null) }, back)
                }
            }
            composable(EDIT_TASK_ROUTE) { backStack ->
                val projectId = backStack.arguments?.getString("projectId").orEmpty()
                val taskId = backStack.arguments?.getString("taskId").orEmpty()
                key(taskId) {
                    TaskFormScreen(viewModel(key = "edit-task-$taskId") { TaskFormViewModel(repository, projectId, taskId) }, back)
                }
            }
            composable(TIME_ROUTE) {
                TimeScreen(env, viewModel { TimeViewModel(repository) }, back, open)
            }
            composable(SETTINGS_ROUTE) {
                SettingsScreen(env, session, appearance, onSwitchWorkspace, back, open)
            }
            composable(PRIVACY_ROUTE) {
                PrivacyScreen(env, back)
            }
        }
    }
}

private fun navigate(nav: NavHostController, route: FlowRoute) {
    fun tab(tab: Tab) = nav.navigate(tab.route) {
        popUpTo(nav.graph.findStartDestination().id) { saveState = true }
        launchSingleTop = true
        restoreState = true
    }
    fun push(path: String) = nav.navigate(path) { launchSingleTop = true }
    val e: (String) -> String = Uri::encode
    when (route) {
        FlowRoute.Home -> tab(Tab.Home)
        FlowRoute.Projects -> tab(Tab.Projects)
        FlowRoute.MyTasks, FlowRoute.PickProjectForTask -> tab(Tab.MyTasks)
        FlowRoute.More -> tab(Tab.More)
        FlowRoute.Time -> push(TIME_ROUTE)
        FlowRoute.Settings -> push(SETTINGS_ROUTE)
        FlowRoute.Privacy -> push(PRIVACY_ROUTE)
        is FlowRoute.Project -> push("project/${e(route.projectId)}")
        is FlowRoute.SprintBoard -> push("sprint/${e(route.projectId)}")
        is FlowRoute.Boards -> push("boards/${e(route.projectId)}")
        is FlowRoute.Board -> push(
            "board/${e(route.boardId)}?legacy=${route.legacy}" + (route.name?.let { "&name=${e(it)}" } ?: ""),
        )
        is FlowRoute.Task -> push("task/${e(route.projectId)}/${e(route.taskId)}")
        is FlowRoute.NewTask -> push("task-new/${e(route.projectId)}")
        is FlowRoute.EditTask -> push("task-edit/${e(route.projectId)}/${e(route.taskId)}")
    }
}

/** The pill above the tab bar while a timer runs: its task (or note) and the time; a tap opens the task. */
@Composable
private fun RunningTimerBar(repository: FlowRepository, open: (FlowRoute) -> Unit) {
    val state by repository.timer.collectAsStateWithLifecycle()
    val timer: RunningTimer = (state as? FlowRepository.TimerState.Known)?.timer ?: return
    val now = rememberNow()
    val taskTitle by produceState<String?>(null, timer.taskId) {
        value = timer.taskId?.let { id -> runCatching { repository.task(id).title }.getOrNull() }
    }
    val running = stringResource(R.string.weldflow_time_running)
    val title = taskTitle ?: timer.description ?: running
    val projectId = timer.projectId
    val taskId = timer.taskId
    val label = stringResource(R.string.weldflow_common_joined, running, title)
    Box(Modifier.fillMaxWidth().padding(horizontal = 20.dp, vertical = Tokens.Spacing.s), contentAlignment = Alignment.Center) {
        Surface(
            shape = RoundedCornerShape(22.dp),
            border = BorderStroke(1.dp, MaterialTheme.colorScheme.outlineVariant),
            shadowElevation = 4.dp,
            color = MaterialTheme.colorScheme.surface,
            modifier = Modifier
                .widthIn(max = 420.dp)
                .fillMaxWidth()
                .height(44.dp)
                .then(
                    if (projectId != null && taskId != null) {
                        Modifier.clickable(role = Role.Button) { open(FlowRoute.Task(projectId, taskId)) }
                    } else {
                        Modifier
                    },
                )
                .semantics(mergeDescendants = true) { contentDescription = label }
                .tagged("running-timer-bar"),
        ) {
            Row(Modifier.padding(horizontal = 14.dp), verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(Tokens.Spacing.s)) {
                Icon(Icons.Outlined.Schedule, contentDescription = null, tint = FlowColors.brand, modifier = Modifier.size(16.dp))
                Text(title, style = MaterialTheme.typography.bodyMedium, fontWeight = FontWeight.Medium, maxLines = 1, overflow = TextOverflow.Ellipsis, modifier = Modifier.weight(1f))
                Text(FlowLogic.elapsed(timer.startedAt, now), style = MaterialTheme.typography.bodyMedium, fontWeight = FontWeight.SemiBold, color = FlowColors.brand)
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
                onClick = {
                    nav.navigate(tab.route) {
                        popUpTo(nav.graph.findStartDestination().id) { saveState = true }
                        launchSingleTop = true
                        restoreState = true
                    }
                },
                icon = { Icon(tab.icon, contentDescription = null) },
                label = { TabLabel(stringResource(tab.label)) },
                modifier = Modifier.tagged(tab.tag),
            )
        }
    }
}
