package com.weldsuite.welddrive.ui

import androidx.annotation.DrawableRes
import androidx.annotation.StringRes
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.WindowInsets
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.statusBarsPadding
import androidx.compose.foundation.lazy.LazyRow
import androidx.compose.foundation.lazy.grid.GridCells
import androidx.compose.foundation.lazy.grid.GridItemSpan
import androidx.compose.foundation.lazy.grid.LazyVerticalGrid
import androidx.compose.foundation.lazy.grid.items
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.material3.DropdownMenu
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.Icon
import androidx.compose.material3.LocalContentColor
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Scaffold
import androidx.compose.material3.Text
import androidx.compose.material3.pulltorefresh.PullToRefreshBox
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.produceState
import androidx.compose.runtime.remember
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.focus.FocusRequester
import androidx.compose.ui.focus.focusRequester
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.res.painterResource
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.selected
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.semantics.stateDescription
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import androidx.lifecycle.viewmodel.compose.viewModel
import com.weldsuite.welddrive.DriveFolder
import com.weldsuite.welddrive.DriveItem
import com.weldsuite.welddrive.DriveLogic
import com.weldsuite.welddrive.DrivePerson
import com.weldsuite.welddrive.DriveSource
import com.weldsuite.welddrive.FileKind
import com.weldsuite.welddrive.Listing
import com.weldsuite.welddrive.R
import com.weldsuite.welddrive.SearchFilter
import com.weldsuite.welddrive.SortBy
import com.weldsuite.welddrive.ViewOptions
import kotlinx.coroutines.CancellationException
import org.weldsuite.ui.Avatar
import org.weldsuite.ui.AvatarShape
import org.weldsuite.ui.CenteredProgress
import org.weldsuite.ui.DayNight
import org.weldsuite.ui.DropdownMenuItem
import org.weldsuite.ui.EmptyState
import org.weldsuite.ui.FloatingActionButton
import org.weldsuite.ui.IconButton
import org.weldsuite.ui.LoadErrorState
import org.weldsuite.ui.RealtimeRefresh
import org.weldsuite.ui.Tokens
import org.weldsuite.ui.clickable
import org.weldsuite.ui.tagged

/** The hub topics that change what a list shows. */
val DRIVE_TOPICS = listOf("file", "folder")

/** What a list says when there is nothing in it. */
data class EmptyText(@DrawableRes val icon: Int, @StringRes val title: Int, @StringRes val description: Int? = null)

/** One of the four tabs: the search capsule and the person on top, then the list. */
@Composable
fun TabScreen(drive: Drive, source: DriveSource, empty: EmptyText) {
    val model = viewModel { DriveListModel(drive.repository, source) }
    Scaffold(
        topBar = {
            Row(
                Modifier.statusBarsPadding().fillMaxWidth().padding(horizontal = Tokens.Spacing.l, vertical = Tokens.Spacing.s),
                verticalAlignment = Alignment.CenterVertically,
                horizontalArrangement = Arrangement.spacedBy(Tokens.Spacing.m),
            ) {
                SearchCapsule(drive.go.search, Modifier.weight(1f))
                AccountButton(drive)
            }
        },
        // From any tab it adds to My Drive.
        floatingActionButton = { AddButton(drive, null) },
        contentWindowInsets = WindowInsets(0, 0, 0, 0),
    ) { padding ->
        Box(Modifier.padding(padding)) {
            DriveList(drive, model, source, empty)
        }
    }
}

@Composable
private fun AccountButton(drive: Drive) {
    val label = stringResource(org.weldsuite.core.R.string.core_settings_title)
    Box(
        Modifier.size(48.dp).clip(AvatarShape).clickable(onClick = drive.go.settings).semantics { contentDescription = label }.tagged("open-settings"),
        contentAlignment = Alignment.Center,
    ) {
        Avatar(drive.session.person.name ?: drive.session.person.email, size = 36.dp)
    }
}

@Composable
private fun AddButton(drive: Drive, folderId: String?) {
    FloatingActionButton(onClick = { drive.sheet = DriveSheet.Add(folderId) }, modifier = Modifier.tagged("add")) {
        Icon(painterResource(R.drawable.lucide_plus), stringResource(R.string.welddrive_add_title))
    }
}

@Composable
fun FolderScreen(drive: Drive, id: String) {
    val source = remember(id) { DriveSource.Folder(id) }
    val model = viewModel { DriveListModel(drive.repository, source) }
    val changes by drive.repository.changes.collectAsStateWithLifecycle()
    val folder by produceState<DriveFolder?>(null, id, changes) {
        try {
            value = drive.repository.folder(id)
        } catch (exception: CancellationException) {
            throw exception
        } catch (_: Exception) {
            // The list below says what went wrong; the title stays as it was.
        }
    }
    Scaffold(
        topBar = {
            DriveBar(folder?.name.orEmpty(), drive.go.back) {
                BarButton(R.drawable.lucide_search, stringResource(org.weldsuite.core.R.string.core_common_search), "search-open", drive.go.search)
                folder?.let { shown ->
                    BarButton(R.drawable.lucide_ellipsis_vertical, stringResource(R.string.welddrive_browser_more_options), "folder-more") {
                        drive.sheet = DriveSheet.Menu(shown)
                    }
                }
            }
        },
        floatingActionButton = { if (folder?.canChange == true) AddButton(drive, id) },
        contentWindowInsets = WindowInsets(0, 0, 0, 0),
    ) { padding ->
        Box(Modifier.padding(padding)) {
            val viewOnly = folder?.canChange == false
            DriveList(
                drive,
                model,
                source,
                empty = EmptyText(
                    R.drawable.lucide_folder_open,
                    R.string.welddrive_browser_folder_empty,
                    if (viewOnly) R.string.welddrive_browser_view_only_folder else R.string.welddrive_browser_empty_description,
                ),
            )
        }
    }
}

@OptIn(ExperimentalMaterial3Api::class)
@Composable
private fun DriveList(drive: Drive, model: DriveListModel, source: DriveSource, empty: EmptyText) {
    val state by model.state.collectAsStateWithLifecycle()
    val options by drive.view.value.collectAsStateWithLifecycle()
    RealtimeRefresh(drive.env, DRIVE_TOPICS) { model.load() }
    val sort = if (source == DriveSource.Recent) SortBy.MODIFIED else options.sort
    // The kind of file shown; null for everything.
    var kind by rememberSaveable { mutableStateOf<FileKind?>(null) }
    val listing = remember(state.listing, sort, kind) { state.listing?.let { DriveLogic.sorted(DriveLogic.filtered(it, kind), sort) } }
    val kinds = remember(state.listing, kind) { DriveLogic.filters(state.listing ?: Listing(), kind) }
    when {
        listing == null && state.error != null -> LoadErrorState(state.error, onRetry = model::load)
        listing == null -> CenteredProgress(Modifier.tagged("list-loading"))
        else -> PullToRefreshBox(isRefreshing = state.refreshing, onRefresh = model::refresh, modifier = Modifier.fillMaxSize()) {
            ItemList(
                drive = drive,
                listing = listing,
                options = options,
                empty = if (kind == null) empty else EmptyText(R.drawable.lucide_search, R.string.welddrive_browser_no_results),
                header = {
                    ListHeader(drive, options, trash = source == DriveSource.Folder(null)) {
                        val sortable = source != DriveSource.Recent
                        if (sortable || kinds.isNotEmpty()) FilterButton(drive, options, kinds, kind, { kind = it }, sortable)
                    }
                },
            )
        }
    }
}

/** Folders, then files, as rows or as cards; one grid does both, so switching keeps the place. */
@Composable
private fun ItemList(drive: Drive, listing: Listing, options: ViewOptions, empty: EmptyText, header: (@Composable () -> Unit)? = null) {
    val teammates by drive.repository.teammates.collectAsStateWithLifecycle(emptyMap())
    val gap = if (options.grid) Tokens.Spacing.m else 0.dp
    val side = if (options.grid) Tokens.Spacing.l else 0.dp
    val wide: androidx.compose.foundation.lazy.grid.LazyGridItemSpanScope.() -> GridItemSpan = { GridItemSpan(maxLineSpan) }
    LazyVerticalGrid(
        columns = if (options.grid) GridCells.Adaptive(160.dp) else GridCells.Fixed(1),
        modifier = Modifier.fillMaxSize().tagged("file-list"),
        // Room for the add button over the last row.
        contentPadding = PaddingValues(start = side, end = side, bottom = 96.dp),
        horizontalArrangement = Arrangement.spacedBy(gap),
        verticalArrangement = Arrangement.spacedBy(gap),
    ) {
        if (header != null) item("header", span = wide) { header() }
        if (listing.isEmpty) {
            item("empty", span = wide) {
                EmptyState(
                    stringResource(empty.title),
                    empty.description?.let { stringResource(it) },
                    Modifier.tagged("list-empty"),
                    icon = { EmptyIcon(empty.icon) },
                )
            }
        }
        val both = listing.folders.isNotEmpty() && listing.files.isNotEmpty()
        if (both) item("folders", span = wide) { SectionLabel(stringResource(R.string.welddrive_browser_folders), options.grid) }
        items(listing.folders, key = { it.key }) { ItemView(drive, it, options.grid, teammates[it.ownerId]) }
        if (both) item("files", span = wide) { SectionLabel(stringResource(R.string.welddrive_browser_files), options.grid) }
        items(listing.files, key = { it.key }) { ItemView(drive, it, options.grid, teammates[it.ownerId]) }
    }
}

@Composable
private fun ItemView(drive: Drive, item: DriveItem, grid: Boolean, owner: DrivePerson?) {
    val open = { drive.open(item) }
    val more = { drive.sheet = DriveSheet.Menu(item) }
    if (grid) ItemCard(item, drive.files, open, more, owner = owner) else ItemRow(item, drive.files, open, more, owner = owner)
}

@Composable
private fun SectionLabel(text: String, grid: Boolean) {
    Text(
        text,
        style = MaterialTheme.typography.titleSmall,
        color = MaterialTheme.colorScheme.onSurfaceVariant,
        modifier = Modifier.padding(start = if (grid) 0.dp else Tokens.Spacing.l, top = Tokens.Spacing.m, bottom = Tokens.Spacing.xs),
    )
}

/** The list's filter, and how to show it. */
@Composable
private fun ListHeader(drive: Drive, options: ViewOptions, trash: Boolean, filter: @Composable () -> Unit) {
    Row(
        Modifier.fillMaxWidth().padding(end = if (options.grid) 0.dp else Tokens.Spacing.xs),
        horizontalArrangement = Arrangement.End,
        verticalAlignment = Alignment.CenterVertically,
    ) {
        filter()
        BarButton(
            if (options.grid) R.drawable.lucide_list else R.drawable.lucide_layout_grid,
            stringResource(if (options.grid) R.string.welddrive_browser_list_view else R.string.welddrive_browser_grid_view),
            "toggle-view",
        ) { drive.view.set(options.copy(grid = !options.grid)) }
        if (trash) BarButton(R.drawable.lucide_trash_2, stringResource(R.string.welddrive_trash_title), "open-trash", drive.go.trash)
    }
}

/** The list's filter, as the other apps have it: the kind of file, and the order. The icon is blue while a kind is chosen. */
@Composable
private fun FilterButton(drive: Drive, options: ViewOptions, kinds: List<FileKind>, kind: FileKind?, onKind: (FileKind?) -> Unit, sortable: Boolean) {
    var open by remember { mutableStateOf(false) }
    val chosen = stringResource(kind?.let(::kindName) ?: R.string.welddrive_browser_filter_all)
    Box {
        IconButton({ open = true }, Modifier.tagged("list-filter").semantics { stateDescription = chosen }) {
            Icon(
                painterResource(R.drawable.lucide_list_filter),
                stringResource(R.string.welddrive_browser_filter),
                Modifier.size(22.dp),
                tint = if (kind == null) LocalContentColor.current else FilterTint.current(),
            )
        }
        DropdownMenu(open, onDismissRequest = { open = false }) {
            if (kinds.isNotEmpty()) {
                (listOf(null) + kinds).forEach { option ->
                    FilterChoice(option?.let(::kindName) ?: R.string.welddrive_browser_filter_all, option == kind) {
                        onKind(option)
                        open = false
                    }
                }
            }
            if (kinds.isNotEmpty() && sortable) HorizontalDivider()
            if (sortable) {
                SortBy.entries.forEach { sort ->
                    val label = when (sort) {
                        SortBy.NAME -> R.string.welddrive_browser_sort_name
                        SortBy.MODIFIED -> R.string.welddrive_browser_sort_modified
                        SortBy.SIZE -> R.string.welddrive_browser_sort_size
                    }
                    FilterChoice(label, sort == options.sort) {
                        drive.view.set(options.copy(sort = sort))
                        open = false
                    }
                }
            }
        }
    }
}

@Composable
private fun FilterChoice(@StringRes label: Int, chosen: Boolean, onClick: () -> Unit) {
    DropdownMenuItem(
        text = { Text(stringResource(label)) },
        onClick = onClick,
        trailingIcon = if (chosen) {
            { Icon(painterResource(R.drawable.lucide_check), null, Modifier.size(18.dp)) }
        } else {
            null
        },
    )
}

/** The filter icon while a kind is chosen, as WeldChat's. */
private val FilterTint = DayNight(Color(0xFF2563EB), Color(0xFF3B82F6))

/** WeldMail's quick filter: a Lucide icon and the name on a capsule, filled black while on (white in the dark). */
@Composable
private fun QuickFilter(title: String, @DrawableRes icon: Int, selected: Boolean, onClick: () -> Unit, modifier: Modifier = Modifier) {
    val content = if (selected) MaterialTheme.colorScheme.background else MaterialTheme.colorScheme.onSurface.copy(alpha = 0.8f)
    Row(
        modifier
            .height(34.dp)
            .clip(CircleShape)
            .background(if (selected) MaterialTheme.colorScheme.onSurface else Tokens.Palette.secondary.current(), CircleShape)
            .clickable(role = Role.Tab, onClick = onClick)
            .semantics { this.selected = selected }
            .padding(start = 14.dp, end = 15.dp),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(8.dp),
    ) {
        Icon(painterResource(icon), contentDescription = null, tint = content, modifier = Modifier.size(17.dp))
        Text(title, color = content, fontSize = 14.5.sp, fontWeight = FontWeight.SemiBold, maxLines = 1)
    }
}

@StringRes
private fun filterName(filter: SearchFilter): Int = when (filter) {
    SearchFilter.All -> R.string.welddrive_browser_filter_all
    SearchFilter.Folders -> R.string.welddrive_types_folder
    is SearchFilter.Kind -> kindName(filter.kind) ?: R.string.welddrive_types_file
}

@DrawableRes
private fun filterIcon(filter: SearchFilter): Int = when (filter) {
    SearchFilter.All -> R.drawable.lucide_list
    SearchFilter.Folders -> R.drawable.lucide_folder
    is SearchFilter.Kind -> kindIcon(filter.kind)
}

@Composable
fun SearchScreen(drive: Drive) {
    val model = viewModel { SearchModel(drive.repository) }
    val query by model.query.collectAsStateWithLifecycle()
    val filter by model.filter.collectAsStateWithLifecycle()
    val state by model.state.collectAsStateWithLifecycle()
    val focus = remember { FocusRequester() }
    LaunchedEffect(Unit) { if (query.isEmpty()) focus.requestFocus() }
    Column(Modifier.fillMaxSize().statusBarsPadding()) {
        Row(
            Modifier.fillMaxWidth().padding(start = Tokens.Spacing.xs, end = Tokens.Spacing.l).padding(vertical = Tokens.Spacing.s),
            verticalAlignment = Alignment.CenterVertically,
        ) {
            BarButton(R.drawable.lucide_arrow_left, stringResource(R.string.welddrive_browser_back), "back", drive.go.back)
            SearchField(
                query,
                model::setQuery,
                stringResource(R.string.welddrive_browser_search_placeholder),
                "search-field",
                Modifier.weight(1f).focusRequester(focus),
            )
        }
        // Everything, folders, or one kind of file, as the other apps' search has them.
        LazyRow(
            horizontalArrangement = Arrangement.spacedBy(Tokens.Spacing.s),
            contentPadding = PaddingValues(start = Tokens.Spacing.l, end = Tokens.Spacing.l, bottom = Tokens.Spacing.s),
        ) {
            items(SearchFilter.choices) { choice ->
                QuickFilter(
                    stringResource(filterName(choice)),
                    filterIcon(choice),
                    selected = filter == choice,
                    onClick = { model.setFilter(choice) },
                    modifier = Modifier.tagged("search-filter-${choice.key}"),
                )
            }
        }
        val listing = state.listing
        when {
            state.error != null -> LoadErrorState(state.error, onRetry = model::retry)
            listing != null -> ItemList(
                drive,
                listing,
                ViewOptions(),
                EmptyText(
                    R.drawable.lucide_search,
                    R.string.welddrive_browser_no_results,
                    R.string.welddrive_browser_no_results_description.takeIf { query.isNotBlank() },
                ),
            )
            state.loading -> CenteredProgress()
        }
    }
}
