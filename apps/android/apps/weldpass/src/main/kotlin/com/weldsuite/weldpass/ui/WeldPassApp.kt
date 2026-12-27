package com.weldsuite.weldpass.ui

import androidx.annotation.DrawableRes
import androidx.compose.foundation.layout.WindowInsets
import androidx.compose.foundation.layout.consumeWindowInsets
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.material3.Icon
import androidx.compose.material3.Scaffold
import androidx.compose.material3.SnackbarHost
import androidx.compose.material3.SnackbarHostState
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.runtime.staticCompositionLocalOf
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.res.painterResource
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.unit.dp
import androidx.navigation.NavGraph.Companion.findStartDestination
import androidx.navigation.NavHostController
import androidx.navigation.compose.NavHost
import androidx.navigation.compose.composable
import androidx.navigation.compose.currentBackStackEntryAsState
import androidx.navigation.compose.rememberNavController
import androidx.navigation.navArgument
import com.weldsuite.weldpass.AppearancePreference
import com.weldsuite.weldpass.ItemFormValues
import com.weldsuite.weldpass.NewItem
import com.weldsuite.weldpass.PassRepository
import com.weldsuite.weldpass.R
import com.weldsuite.weldpass.autofill.PendingSave
import kotlinx.coroutines.launch
import org.weldsuite.api.weldpass.models.Item
import org.weldsuite.core.AppEnvironment
import org.weldsuite.core.SessionState
import org.weldsuite.ui.NavigationBar
import org.weldsuite.ui.NavigationBarItem
import org.weldsuite.ui.TrackScreens
import org.weldsuite.ui.tagged

/** Shows a short message at the bottom of the screen (a copy, a failure). */
val LocalNotify = staticCompositionLocalOf<(String) -> Unit> { {} }

private enum class Tab(val route: String, val label: Int, @DrawableRes val icon: Int, val tag: String) {
    // The platform sidebar's icons: LockKeyhole, Vault, Wand2.
    Items("items", R.string.weldpass_tabs_items, R.drawable.lucide_lock_keyhole, "tab-items"),
    Vaults("vaults", R.string.weldpass_tabs_vaults, R.drawable.lucide_vault, "tab-vaults"),
    Generator("generator", R.string.weldpass_tabs_generator, R.drawable.lucide_rotate_ccw_key, "tab-generator"),
}

/** WeldPass once signed in, in a workspace and unlocked. */
@Composable
fun WeldPassApp(
    env: AppEnvironment,
    repository: PassRepository,
    session: SessionState.Ready,
    appearance: AppearancePreference,
    autofillSave: PendingSave.Values? = null,
    onAutofillSaveTaken: () -> Unit = {},
) {
    val nav = rememberNavController()
    TrackScreens(env, nav)
    // A login autofill asked to save: the "New login" form, filled in with it.
    var draft by remember { mutableStateOf<PendingSave.Values?>(null) }
    LaunchedEffect(autofillSave) {
        if (autofillSave != null) {
            draft = autofillSave
            onAutofillSaveTaken()
            nav.navigate("item/new?kind=${NewItem.LOGIN.id}&vaultId=")
        }
    }
    val snackbar = remember { SnackbarHostState() }
    val scope = rememberCoroutineScope()
    val notify: (String) -> Unit = { message -> scope.launch { snackbar.showSnackbar(message) } }
    // "Add item": the form for what was picked in the + menu ("" = the default vault).
    val adding: (String) -> (NewItem) -> Unit = { vaultId -> { item -> nav.navigate("item/new?kind=${item.id}&vaultId=$vaultId") } }
    val header = HeaderActions(
        person = session.person,
        search = { nav.navigate("search") { launchSingleTop = true } },
        settings = { nav.navigate("settings") { launchSingleTop = true } },
    )
    val openItem: (String, String) -> Unit = { vaultId, itemId -> nav.navigate("item/$vaultId/$itemId") }
    val editItem: (String, String) -> Unit = { vaultId, itemId -> nav.navigate("item/$vaultId/$itemId/edit") }

    LaunchedEffect(session.workspace.id) {
        repository.useWorkspace(session.workspace.id)
        repository.refresh()
    }

    CompositionLocalProvider(LocalNotify provides notify) {
        // The tab bar only: each screen's own top bar takes the status bar's
        // inset, so this one mustn't add it again (as WeldDesk does).
        Scaffold(
            contentWindowInsets = WindowInsets(0, 0, 0, 0),
            snackbarHost = { SnackbarHost(snackbar) },
            bottomBar = { TabBar(nav) },
        ) { padding ->
            NavHost(nav, startDestination = Tab.Items.route, modifier = Modifier.padding(padding).consumeWindowInsets(padding)) {
                composable(Tab.Items.route) {
                    ItemsScreen(env, repository, header, onOpen = openItem, onEdit = editItem, add = adding(""))
                }
                composable(Tab.Vaults.route) {
                    VaultsScreen(repository, header, onOpen = { vaultId -> nav.navigate("vault/$vaultId") }, add = adding(""))
                }
                composable("vault/{vaultId}") { entry ->
                    val vaultId = entry.arguments?.getString("vaultId").orEmpty()
                    VaultScreen(
                        env = env,
                        repository = repository,
                        vaultId = vaultId,
                        onBack = { nav.popBackStack() },
                        onSearch = { nav.navigate("search?vaultId=$vaultId") { launchSingleTop = true } },
                        onOpen = openItem,
                        onEdit = editItem,
                        add = adding(vaultId),
                    )
                }
                composable(
                    "item/new?kind={kind}&vaultId={vaultId}",
                    arguments = listOf(
                        navArgument("kind") { defaultValue = NewItem.LOGIN.id },
                        navArgument("vaultId") { defaultValue = "" },
                    ),
                ) { entry ->
                    val kind = entry.arguments?.getString("kind")
                    val saved = draft
                    ItemFormScreen(
                        env = env,
                        repository = repository,
                        kind = NewItem.entries.firstOrNull { it.id == kind } ?: NewItem.LOGIN,
                        vaultId = entry.arguments?.getString("vaultId")?.ifEmpty { null },
                        itemId = null,
                        onDone = {
                            draft = null
                            nav.popBackStack()
                        },
                        draft = saved?.let { autofillDraft(it, LocalContext.current) },
                    )
                }
                composable("item/{vaultId}/{itemId}") { entry ->
                    ItemScreen(
                        env = env,
                        repository = repository,
                        vaultId = entry.arguments?.getString("vaultId").orEmpty(),
                        itemId = entry.arguments?.getString("itemId").orEmpty(),
                        onBack = { nav.popBackStack() },
                        onEdit = editItem,
                    )
                }
                composable("item/{vaultId}/{itemId}/edit") { entry ->
                    val itemId = entry.arguments?.getString("itemId").orEmpty()
                    ItemFormScreen(
                        env = env,
                        repository = repository,
                        vaultId = entry.arguments?.getString("vaultId"),
                        itemId = itemId,
                        onDone = { nav.popBackStack() },
                    )
                }
                composable(Tab.Generator.route) {
                    GeneratorScreen(header, add = adding(""))
                }
                composable("search?vaultId={vaultId}", arguments = listOf(navArgument("vaultId") { defaultValue = "" })) { entry ->
                    SearchScreen(
                        env = env,
                        repository = repository,
                        vaultId = entry.arguments?.getString("vaultId")?.ifEmpty { null },
                        onBack = { nav.popBackStack() },
                        onOpen = openItem,
                        onEdit = editItem,
                    )
                }
                composable("settings") {
                    SettingsScreen(env, repository, session, appearance, onBack = { nav.popBackStack() }, onHealth = { nav.navigate("health") })
                }
                composable("health") {
                    HealthScreen(repository, onBack = { nav.popBackStack() }, onOpen = openItem)
                }
            }
        }
    }
}

/**
 * The form's values for a login autofill asked to save: the page's domain as
 * title and website, or the app's name with its package as the Android app
 * the login belongs to.
 */
private fun autofillDraft(save: PendingSave.Values, context: android.content.Context): ItemFormValues {
    val appName = runCatching {
        val info = context.packageManager.getApplicationInfo(save.packageName, 0)
        context.packageManager.getApplicationLabel(info).toString()
    }.getOrNull()
    return ItemFormValues(
        type = Item.Type.LOGIN,
        vaultId = "",
        title = save.webDomain ?: appName ?: save.packageName,
        url = save.webDomain.orEmpty(),
        username = save.username,
        password = save.password,
        apps = if (save.webDomain == null) listOf(save.packageName) else emptyList(),
    )
}

@Composable
private fun TabBar(nav: NavHostController) {
    val entry by nav.currentBackStackEntryAsState()
    val route = entry?.destination?.route
    // A screen opened from a tab, such as an item or the settings, stays that tab's.
    var last by rememberSaveable { mutableStateOf(Tab.Items) }
    val current = Tab.entries.firstOrNull { it.route == route } ?: last
    LaunchedEffect(current) { last = current }
    NavigationBar {
        Tab.entries.forEach { tab ->
            NavigationBarItem(
                selected = current == tab,
                onClick = {
                    // The tab on screen goes back to its first list.
                    if (current != tab || !nav.popBackStack(tab.route, inclusive = false)) {
                        nav.navigate(tab.route) {
                            popUpTo(nav.graph.findStartDestination().id) { saveState = true }
                            launchSingleTop = true
                            restoreState = true
                        }
                    }
                },
                // The icon only: the name is what TalkBack says.
                icon = { Icon(painterResource(tab.icon), stringResource(tab.label), Modifier.size(24.dp)) },
                modifier = Modifier.tagged(tab.tag),
            )
        }
    }
}
