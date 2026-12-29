package com.weldsuite.welddrive.ui

import android.net.Uri
import androidx.annotation.DrawableRes
import androidx.annotation.StringRes
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.WindowInsets
import androidx.compose.foundation.layout.consumeWindowInsets
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.material3.Icon
import androidx.compose.material3.LinearProgressIndicator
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
import androidx.compose.runtime.rememberUpdatedState
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.res.painterResource
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.unit.dp
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import androidx.navigation.NavDestination.Companion.hierarchy
import androidx.navigation.NavGraph.Companion.findStartDestination
import androidx.navigation.NavHostController
import androidx.navigation.compose.NavHost
import androidx.navigation.compose.composable
import androidx.navigation.compose.currentBackStackEntryAsState
import androidx.navigation.compose.navigation
import androidx.navigation.compose.rememberNavController
import com.weldsuite.welddrive.DriveFolder
import com.weldsuite.welddrive.DriveItem
import com.weldsuite.welddrive.DriveLinks
import com.weldsuite.welddrive.DriveLogic
import com.weldsuite.welddrive.DriveRoute
import com.weldsuite.welddrive.DriveSource
import com.weldsuite.welddrive.R
import com.weldsuite.welddrive.WeldDriveApplication
import org.weldsuite.core.SessionState
import org.weldsuite.push.NotificationPermissionRequest
import org.weldsuite.push.WeldPush
import org.weldsuite.ui.CenteredProgress
import org.weldsuite.ui.NavigationBar
import org.weldsuite.ui.NavigationBarItem
import org.weldsuite.ui.TabLabel
import org.weldsuite.ui.ToastHost
import org.weldsuite.ui.Toaster
import org.weldsuite.ui.Tokens
import org.weldsuite.ui.TrackScreens
import org.weldsuite.ui.WorkspacePicker
import org.weldsuite.ui.platformPagesWork
import org.weldsuite.ui.tagged

/** A tab is a graph of its own, so each one keeps the folder it was left in. */
private enum class Tab(
    val root: String,
    val source: DriveSource,
    @StringRes val label: Int,
    @DrawableRes val icon: Int,
    val empty: EmptyText,
) {
    Files(
        "files",
        DriveSource.Folder(null),
        R.string.welddrive_tabs_files,
        R.drawable.lucide_folder,
        EmptyText(R.drawable.lucide_folder_open, R.string.welddrive_browser_empty, R.string.welddrive_browser_empty_description),
    ),
    Recent(
        "recent",
        DriveSource.Recent,
        R.string.welddrive_tabs_recent,
        R.drawable.lucide_clock,
        EmptyText(R.drawable.lucide_clock, R.string.welddrive_browser_no_recent, R.string.welddrive_browser_no_recent_description),
    ),
    Starred(
        "starred",
        DriveSource.Starred,
        R.string.welddrive_tabs_starred,
        R.drawable.lucide_star,
        EmptyText(R.drawable.lucide_star, R.string.welddrive_browser_no_starred, R.string.welddrive_browser_no_starred_description),
    ),
    Shared(
        "shared",
        DriveSource.Shared,
        R.string.welddrive_tabs_shared,
        R.drawable.lucide_users,
        EmptyText(R.drawable.lucide_users, R.string.welddrive_browser_nothing_shared, R.string.welddrive_browser_nothing_shared_description),
    );

    val graph: String get() = "$root-tab"
}

/** WeldDrive once signed in, in a workspace and unlocked. */
@Composable
fun WeldDriveApp(application: WeldDriveApplication, session: SessionState.Ready) {
    NotificationPermissionRequest()
    val toaster = remember { Toaster() }
    val scope = rememberCoroutineScope()
    var switching by remember { mutableStateOf(false) }

    if (switching) {
        WorkspacePicker(session.workspaces, current = session.workspace.id, onChoose = {
            application.env.chooseWorkspace(it)
            switching = false
        })
        return
    }

    ToastHost(toaster) {
        // Another workspace starts over: its own folders, and none of the last one's files.
        key(session.workspace.id) {
            var ready by remember { mutableStateOf(false) }
            LaunchedEffect(Unit) {
                application.repository.clear()
                application.files.claim("${session.person.id}:${session.workspace.id}")
                ready = true
            }
            if (ready) {
                DriveNavigation(application, session, { toaster.show(it, scope) }, onSwitchWorkspace = { switching = true })
            } else {
                CenteredProgress()
            }
        }
    }
}

@Composable
private fun DriveNavigation(application: WeldDriveApplication, session: SessionState.Ready, notify: (String) -> Unit, onSwitchWorkspace: () -> Unit) {
    val nav = rememberNavController()
    val context = LocalContext.current
    val say by rememberUpdatedState(notify)
    TrackScreens(application.env, nav)
    val drive = remember(nav, context, session) {
        Drive(
            context = context,
            env = application.env,
            session = session,
            repository = application.repository,
            files = application.files,
            uploader = application.uploader,
            view = application.view,
            scope = application.env.scope,
            go = navigator(nav),
            notify = { say(it) },
        )
    }

    // A tapped notification: what was shared.
    val tap by WeldPush.pendingTap.collectAsStateWithLifecycle()
    LaunchedEffect(tap) {
        if (tap != null) WeldPush.takeTap()?.let { follow(drive, nav, DriveLogic.routeForPush(it.values)) }
    }
    // A welddrive:// link.
    val link by DriveLinks.pending.collectAsStateWithLifecycle()
    LaunchedEffect(link) {
        if (link != null) DriveLinks.take()?.let { follow(drive, nav, it) }
    }

    val entry by nav.currentBackStackEntryAsState()
    val tab = Tab.entries.firstOrNull { tab -> entry?.destination?.hierarchy?.any { it.route == tab.graph } == true }
    Scaffold(
        contentWindowInsets = WindowInsets(0, 0, 0, 0),
        bottomBar = {
            Column {
                UploadBar(drive)
                if (tab != null) TabBar(nav, tab) else Spacer(Modifier.navigationBarsPadding())
            }
        },
    ) { padding ->
        NavHost(nav, startDestination = Tab.Files.graph, modifier = Modifier.padding(padding).consumeWindowInsets(padding)) {
            Tab.entries.forEach { tab ->
                navigation(startDestination = tab.root, route = tab.graph) {
                    composable(tab.root) { TabScreen(drive, tab.source, tab.empty) }
                    composable("${tab.root}/folder/{id}") { FolderScreen(drive, it.arguments?.getString("id").orEmpty()) }
                }
            }
            composable("search") { SearchScreen(drive) }
            composable("trash") { TrashScreen(drive) }
            composable("settings") { SettingsScreen(drive, application.appearance, onSwitchWorkspace) }
            composable("page/{path}") { EditorScreen(drive, it.arguments?.getString("path").orEmpty()) }
            composable("file/{id}") { PreviewScreen(drive, it.arguments?.getString("id").orEmpty()) }
            listOf("file" to false, "folder" to true).forEach { (kind, isFolder) ->
                composable("details/$kind/{id}") { DetailsScreen(drive, isFolder, it.arguments?.getString("id").orEmpty()) }
                composable("share/$kind/{id}") { ShareScreen(drive, isFolder, it.arguments?.getString("id").orEmpty()) }
            }
        }
        ItemActionsHost(drive)
    }
}

private fun navigator(nav: NavHostController): DriveNavigator {
    fun kind(item: DriveItem) = if (item is DriveFolder) "folder" else "file"
    fun go(route: String) = nav.navigate(route) { launchSingleTop = true }
    // The tab the person is in; from the search, Files.
    fun tab() = Tab.entries.firstOrNull { tab -> nav.currentDestination?.hierarchy?.any { it.route == tab.graph } == true } ?: Tab.Files
    return DriveNavigator(
        folder = { id -> nav.navigate("${tab().root}/folder/$id") },
        myDrive = {
            if (tab() != Tab.Files) {
                show(nav, Tab.Files)
                nav.popBackStack(Tab.Files.root, inclusive = false)
            }
        },
        file = { go("file/$it") },
        page = { go("page/${Uri.encode(it)}") },
        details = { go("details/${kind(it)}/${it.id}") },
        share = { go("share/${kind(it)}/${it.id}") },
        search = { go("search") },
        trash = { go("trash") },
        settings = { go("settings") },
        back = { nav.popBackStack() },
        left = { item ->
            // The preview, the details and the folder itself may all be open.
            while (nav.currentBackStackEntry?.arguments?.getString("id") == item.id && nav.popBackStack()) Unit
        },
    )
}

/** Where a link or a notification leads. */
private fun follow(drive: Drive, nav: NavHostController, route: DriveRoute) {
    drive.sheet = null
    when (route) {
        is DriveRoute.File -> drive.go.file(route.id)
        is DriveRoute.Folder -> drive.go.folder(route.id)
        is DriveRoute.Web -> if (platformPagesWork()) drive.go.page(route.path) else drive.openWeb(route.path)
        DriveRoute.Shared -> show(nav, Tab.Shared)
    }
}

private fun show(nav: NavHostController, tab: Tab) {
    nav.navigate(tab.graph) {
        popUpTo(nav.graph.findStartDestination().id) { saveState = true }
        launchSingleTop = true
        restoreState = true
    }
}

@Composable
private fun TabBar(nav: NavHostController, current: Tab) {
    NavigationBar {
        Tab.entries.forEach { tab ->
            NavigationBarItem(
                selected = tab == current,
                // The tab on screen goes back to its first list.
                onClick = { if (tab == current) nav.popBackStack(tab.root, inclusive = false) else show(nav, tab) },
                icon = { Icon(painterResource(tab.icon), contentDescription = null, Modifier.size(22.dp)) },
                label = { TabLabel(stringResource(tab.label)) },
                modifier = Modifier.tagged("tab-${tab.root}"),
            )
        }
    }
}

/** How the uploads are going, over the tabs. */
@Composable
private fun UploadBar(drive: Drive) {
    val progress by drive.uploader.progress.collectAsStateWithLifecycle()
    val shown = progress ?: return
    Column(Modifier.fillMaxWidth().tagged("upload-progress")) {
        Text(
            stringResource(R.string.welddrive_upload_uploading) + if (shown.total > 1) " ${shown.done + 1} / ${shown.total}" else "",
            style = MaterialTheme.typography.bodySmall,
            modifier = Modifier.padding(horizontal = Tokens.Spacing.l, vertical = Tokens.Spacing.s),
        )
        LinearProgressIndicator(progress = { shown.fraction }, modifier = Modifier.fillMaxWidth())
    }
}
