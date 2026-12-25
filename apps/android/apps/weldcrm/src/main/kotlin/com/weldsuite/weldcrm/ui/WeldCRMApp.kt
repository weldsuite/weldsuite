package com.weldsuite.weldcrm.ui

import android.net.Uri
import androidx.compose.foundation.layout.WindowInsets
import androidx.compose.foundation.layout.consumeWindowInsets
import androidx.compose.foundation.layout.padding
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.outlined.Business
import androidx.compose.material.icons.outlined.CheckBox
import androidx.compose.material.icons.outlined.Home
import androidx.compose.material.icons.outlined.Menu
import androidx.compose.material.icons.outlined.People
import androidx.compose.material3.Icon
import androidx.compose.material3.Scaffold
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.Stable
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
import androidx.navigation.NamedNavArgument
import androidx.navigation.NavBackStackEntry
import androidx.navigation.NavGraph.Companion.findStartDestination
import androidx.navigation.NavGraphBuilder
import androidx.navigation.NavHostController
import androidx.navigation.compose.NavHost
import androidx.navigation.compose.composable
import androidx.navigation.compose.currentBackStackEntryAsState
import androidx.navigation.compose.rememberNavController
import androidx.navigation.navArgument
import com.weldsuite.weldcrm.CrmLinks
import com.weldsuite.weldcrm.CrmLogic
import com.weldsuite.weldcrm.CrmRepository
import com.weldsuite.weldcrm.CrmRoute
import com.weldsuite.weldcrm.R
import com.weldsuite.weldcrm.RecordKind
import com.weldsuite.weldcrm.RecordRef
import org.weldsuite.core.AppEnvironment
import org.weldsuite.core.SessionState
import org.weldsuite.push.NotificationPermissionRequest
import org.weldsuite.push.WeldPush
import org.weldsuite.ui.AppearancePreference
import org.weldsuite.ui.NavigationBar
import org.weldsuite.ui.NavigationBarItem
import org.weldsuite.ui.RealtimeRefresh
import org.weldsuite.ui.TabLabel
import org.weldsuite.ui.ToastHost
import org.weldsuite.ui.Toaster
import org.weldsuite.ui.TrackScreens
import org.weldsuite.ui.WorkspacePicker
import org.weldsuite.ui.tagged

/**
 * The hub topics that change what WeldCRM shows: the CRM's entity events
 * and personal tasks. Any of them reloads the screens on display.
 */
val CRM_TOPICS = listOf(
    "customer", "contact", "person", "contact_link", "company", "opportunity", "activity",
    "customer_list", "pipeline", "pipeline_stage", "custom_field", "sequence", "customer_status", "task",
)

private enum class Tab(val route: String, val label: Int, val icon: ImageVector, val tag: String) {
    Home("home", R.string.weldcrm_tabs_home, Icons.Outlined.Home, "tab-home"),
    Companies("companies", R.string.weldcrm_tabs_companies, Icons.Outlined.Business, "tab-companies"),
    People("people", R.string.weldcrm_tabs_people, Icons.Outlined.People, "tab-people"),
    Tasks("tasks", R.string.weldcrm_tabs_tasks, Icons.Outlined.CheckBox, "tab-tasks"),
    More("more", R.string.weldcrm_tabs_more, Icons.Outlined.Menu, "tab-more"),
}

/**
 * What a screen can do besides its own work: open another route, replace
 * itself with one (after a create), go back, and show a short message.
 */
@Stable
class CrmNav(
    val open: (CrmRoute) -> Unit,
    val replace: (CrmRoute) -> Unit,
    val back: () -> Unit,
    val notify: (String) -> Unit,
)

/**
 * What a tab was asked to do when it was opened by a route (`?filter=`,
 * `?new=1`); the tab takes it once.
 */
@Stable
class TabRequests {
    var companiesFilter by mutableStateOf<String?>(null)
    var peopleFilter by mutableStateOf<String?>(null)
    var createTask by mutableStateOf(false)
}

/** WeldCRM once signed in, in a workspace and unlocked. */
@Composable
fun WeldCRMApp(env: AppEnvironment, repository: CrmRepository, session: SessionState.Ready, appearance: AppearancePreference) {
    NotificationPermissionRequest()
    val toaster = remember { Toaster() }
    val scope = rememberCoroutineScope()
    var switching by remember { mutableStateOf(false) }

    if (switching) {
        WorkspacePicker(session.workspaces, current = session.workspace.id, onChoose = {
            env.chooseWorkspace(it)
            switching = false
        })
        return
    }

    ToastHost(toaster) {
        // Another workspace or person starts over: nothing cached carries over.
        key(session.workspace.id, session.person.id) {
            LaunchedEffect(Unit) { repository.clear() }
            RealtimeRefresh(env, CRM_TOPICS) { repository.changed() }
            CrmNavigation(env, repository, session, appearance, notify = { toaster.show(it, scope) }, onSwitchWorkspace = { switching = true })
        }
    }
}

@Composable
private fun CrmNavigation(
    env: AppEnvironment,
    repository: CrmRepository,
    session: SessionState.Ready,
    appearance: AppearancePreference,
    notify: (String) -> Unit,
    onSwitchWorkspace: () -> Unit,
) {
    val controller = rememberNavController()
    TrackScreens(env, controller)
    val requests = remember { TabRequests() }
    val nav = remember(controller) {
        CrmNav(
            open = { route -> navigate(controller, requests, route, replace = false) },
            replace = { route -> navigate(controller, requests, route, replace = true) },
            back = { controller.popBackStack() },
            notify = notify,
        )
    }
    val userId = session.person.id

    // A tapped notification: its route, the record it names, else Home.
    val tap by WeldPush.pendingTap.collectAsStateWithLifecycle()
    LaunchedEffect(tap) {
        if (tap != null) WeldPush.takeTap()?.let { nav.open(CrmLogic.routeForPush(it.values)) }
    }
    // A weldcrm:// link.
    val link by CrmLinks.pending.collectAsStateWithLifecycle()
    LaunchedEffect(link) {
        if (link != null) CrmLinks.take()?.let(nav.open)
    }

    val entry by controller.currentBackStackEntryAsState()
    val showTabs = Tab.entries.any { it.route == entry?.destination?.route }
    Scaffold(
        contentWindowInsets = WindowInsets(0, 0, 0, 0),
        bottomBar = { if (showTabs) TabBar(controller) },
    ) { padding ->
        NavHost(controller, startDestination = Tab.Home.route, modifier = Modifier.padding(padding).consumeWindowInsets(padding)) {
            composable(Tab.Home.route) { HomeScreen(repository, userId, session.person.name, nav) }
            composable(Tab.Companies.route) { ContactsScreen(repository, RecordKind.COMPANY, requests, nav) }
            composable(Tab.People.route) { ContactsScreen(repository, RecordKind.PERSON, requests, nav) }
            composable(Tab.Tasks.route) { TasksScreen(repository, userId, requests, nav) }
            composable(Tab.More.route) { MoreScreen(env, repository, session, appearance, onSwitchWorkspace, nav) }

            screen("company/{id}", "name", "tab", "edit") { args ->
                RecordScreen(repository, RecordKind.COMPANY, args.id, args["name"], args["tab"], args["edit"] == "true", nav)
            }
            screen("person/{id}", "name", "tab", "edit") { args ->
                RecordScreen(repository, RecordKind.PERSON, args.id, args["name"], args["tab"], args["edit"] == "true", nav)
            }
            screen("company-new") { NewCompanyScreen(repository, nav) }
            screen("person-new", "companyId", "companyName") { args -> NewPersonScreen(repository, args["companyId"], args["companyName"], nav) }
            screen("deals", "new") { args -> DealsScreen(repository, args["new"] == "1", nav) }
            screen("deal/{id}", "name") { args -> DealScreen(repository, args.id, args["name"], nav) }
            screen("deal-new", "pipelineId", "stageId", "companyId", "companyName", "personId", "personName") { args ->
                NewDealScreen(
                    repository,
                    CrmRoute.NewDeal(args["pipelineId"], args["stageId"], args["companyId"], args["companyName"], args["personId"], args["personName"]),
                    nav,
                )
            }
            screen("lists") { ListsScreen(repository, nav) }
            screen("list/{id}", "name", "kind") { args -> ListDetailScreen(repository, args.id, args["name"], RecordKind.of(args["kind"]), nav) }
            screen("notes") { NotesScreen(repository, nav) }
            screen("note/{id}", "recordKind", "recordId", "recordName") { args ->
                NoteScreen(repository, args.id.takeUnless { it == "new" }, args.record(), nav)
            }
            screen("sequences") { SequencesScreen(repository, nav) }
            screen("sequence/{id}", "name") { args -> SequenceScreen(repository, args.id, args["name"], nav) }
            screen("activity-new", "recordKind", "recordId", "recordName", "opportunityId") { args ->
                NewActivityScreen(repository, args.record(), args["opportunityId"], nav)
            }
        }
    }
}

/** A route's arguments: `{id}` and the optional query values. */
class RouteArgs(private val entry: NavBackStackEntry) {
    val id: String get() = entry.arguments?.getString("id").orEmpty()

    operator fun get(name: String): String? = entry.arguments?.getString(name)?.takeIf { it.isNotEmpty() }

    /** The company or person a route was opened for (`recordKind`, `recordId`, `recordName`). */
    fun record(): RecordRef? {
        val kind = RecordKind.of(get("recordKind")) ?: return null
        val id = get("recordId") ?: return null
        return RecordRef(kind, id, get("recordName"))
    }
}

/** A pushed screen at [path] with optional string query arguments. */
private fun NavGraphBuilder.screen(path: String, vararg query: String, content: @Composable (RouteArgs) -> Unit) {
    val pattern = if (query.isEmpty()) path else path + "?" + query.joinToString("&") { "$it={$it}" }
    val arguments: List<NamedNavArgument> = query.map { name ->
        navArgument(name) {
            nullable = true
            defaultValue = null
        }
    }
    composable(pattern, arguments = arguments) { entry ->
        // launchSingleTop reuses the back-stack entry when a screen opens for
        // another record (a link or push over it); keyed by the arguments,
        // its remembered state starts over instead of keeping the last record's.
        val values = (listOf("id") + query).map { entry.arguments?.getString(it) }
        key(values) { content(RouteArgs(entry)) }
    }
}

private fun query(vararg pairs: Pair<String, String?>): String {
    val present = pairs.filter { !it.second.isNullOrEmpty() }
    if (present.isEmpty()) return ""
    return "?" + present.joinToString("&") { (name, value) -> "$name=${Uri.encode(value)}" }
}

private fun recordQuery(record: RecordRef?): Array<Pair<String, String?>> =
    arrayOf("recordKind" to record?.kind?.value, "recordId" to record?.id, "recordName" to record?.name)

/** A route as the navigation path it opens. Null for a tab. */
private fun path(route: CrmRoute): String? = when (route) {
    CrmRoute.Home, is CrmRoute.Companies, is CrmRoute.People, is CrmRoute.Tasks, CrmRoute.More -> null
    is CrmRoute.Company -> "company/${Uri.encode(route.id)}" + query("name" to route.name, "tab" to route.tab, "edit" to if (route.edit) "true" else null)
    is CrmRoute.Person -> "person/${Uri.encode(route.id)}" + query("name" to route.name, "tab" to route.tab, "edit" to if (route.edit) "true" else null)
    CrmRoute.NewCompany -> "company-new"
    is CrmRoute.NewPerson -> "person-new" + query("companyId" to route.companyId, "companyName" to route.companyName)
    is CrmRoute.Deal -> "deal/${Uri.encode(route.id)}" + query("name" to route.name)
    is CrmRoute.NewDeal -> "deal-new" + query(
        "pipelineId" to route.pipelineId, "stageId" to route.stageId, "companyId" to route.companyId,
        "companyName" to route.companyName, "personId" to route.personId, "personName" to route.personName,
    )
    is CrmRoute.Deals -> "deals" + query("new" to if (route.create) "1" else null)
    CrmRoute.Lists -> "lists"
    is CrmRoute.ListDetail -> "list/${Uri.encode(route.id)}" + query("name" to route.name, "kind" to route.kind?.value)
    CrmRoute.Notes -> "notes"
    is CrmRoute.Note -> "note/${route.id?.let(Uri::encode) ?: "new"}" + query(*recordQuery(route.record))
    CrmRoute.Sequences -> "sequences"
    is CrmRoute.SequenceDetail -> "sequence/${Uri.encode(route.id)}" + query("name" to route.name)
    is CrmRoute.NewActivity -> "activity-new" + query(*recordQuery(route.record), "opportunityId" to route.opportunityId)
}

private fun tabOf(route: CrmRoute): Tab? = when (route) {
    CrmRoute.Home -> Tab.Home
    is CrmRoute.Companies -> Tab.Companies
    is CrmRoute.People -> Tab.People
    is CrmRoute.Tasks -> Tab.Tasks
    CrmRoute.More -> Tab.More
    else -> null
}

private fun navigate(controller: NavHostController, requests: TabRequests, route: CrmRoute, replace: Boolean) {
    val tab = tabOf(route)
    if (tab != null) {
        when (route) {
            is CrmRoute.Companies -> requests.companiesFilter = route.filter
            is CrmRoute.People -> requests.peopleFilter = route.filter
            is CrmRoute.Tasks -> if (route.create) requests.createTask = true
            else -> Unit
        }
        selectTab(controller, tab)
        return
    }
    val target = path(route) ?: return
    val current = controller.currentBackStackEntry?.destination?.id
    controller.navigate(target) {
        launchSingleTop = true
        if (replace && current != null) popUpTo(current) { inclusive = true }
    }
}

private fun selectTab(controller: NavHostController, tab: Tab) {
    controller.navigate(tab.route) {
        popUpTo(controller.graph.findStartDestination().id) { saveState = true }
        launchSingleTop = true
        restoreState = true
    }
}

@Composable
private fun TabBar(controller: NavHostController) {
    val entry by controller.currentBackStackEntryAsState()
    val route = entry?.destination?.route
    NavigationBar {
        Tab.entries.forEach { tab ->
            NavigationBarItem(
                selected = route == tab.route,
                onClick = { selectTab(controller, tab) },
                icon = { Icon(tab.icon, contentDescription = null) },
                label = { TabLabel(stringResource(tab.label)) },
                modifier = Modifier.tagged(tab.tag),
            )
        }
    }
}
