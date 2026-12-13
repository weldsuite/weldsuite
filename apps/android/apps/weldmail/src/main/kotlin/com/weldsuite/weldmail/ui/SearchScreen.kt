package com.weldsuite.weldmail.ui

import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.WindowInsets
import androidx.compose.foundation.layout.asPaddingValues
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.navigationBars
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.statusBarsPadding
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.LazyRow
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.lazy.rememberLazyListState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.BasicTextField
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.outlined.ArrowBack
import androidx.compose.material.icons.outlined.Check
import androidx.compose.material.icons.outlined.Close
import androidx.compose.material.icons.outlined.Search
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.ListItem
import androidx.compose.material3.MaterialTheme
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.vector.rememberVectorPainter
import androidx.compose.ui.text.style.TextAlign
import org.weldsuite.ui.ModalBottomSheet
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.derivedStateOf
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.focus.FocusRequester
import androidx.compose.ui.focus.focusRequester
import androidx.compose.ui.graphics.SolidColor
import androidx.compose.ui.res.painterResource
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.text.input.ImeAction
import androidx.compose.ui.unit.dp
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import com.weldsuite.weldmail.MailLogic
import com.weldsuite.weldmail.MailMessage
import com.weldsuite.weldmail.MailStore
import com.weldsuite.weldmail.R
import com.weldsuite.weldmail.SearchFilters
import com.weldsuite.weldmail.SearchLogic
import com.weldsuite.weldmail.SystemLabel
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch
import org.weldsuite.ui.Tokens
import org.weldsuite.ui.tagged

/** The search filters' chips, in the Expo app's order, each with its icon. */
/** A search filter: its name and Lucide's icon, as the inbox's quick filters. */
private enum class FilterKind(val label: Int, val icon: Int) {
    LABEL(R.string.weldmail_search_filter_label, R.drawable.lucide_tag),
    FROM(R.string.weldmail_search_filter_from, R.drawable.lucide_user),
    TO(R.string.weldmail_search_filter_to, R.drawable.lucide_users),
    ATTACHMENT(R.string.weldmail_search_filter_attachment, R.drawable.lucide_paperclip),
    DATE(R.string.weldmail_search_filter_date, R.drawable.lucide_calendar),
    UNREAD(R.string.weldmail_search_filter_unread, R.drawable.lucide_mail),
}

/** Search across every mailbox, on the server, with filters. */
@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun SearchScreen(store: MailStore, onOpen: (String) -> Unit, onBack: () -> Unit) {
    var query by rememberSaveable { mutableStateOf("") }
    var filters by remember { mutableStateOf(SearchFilters()) }
    var results by remember { mutableStateOf<List<MailMessage>>(emptyList()) }
    var cursor by remember { mutableStateOf<String?>(null) }
    var searching by remember { mutableStateOf(false) }
    var loadingMore by remember { mutableStateOf(false) }
    var editing by remember { mutableStateOf<FilterKind?>(null) }
    val focus = remember { FocusRequester() }
    val scope = rememberCoroutineScope()
    val active = query.isNotBlank() || filters.isActive
    val shown = remember(results, filters) { SearchLogic.apply(results, filters, store.ownAddresses) }
    LaunchedEffect(shown) { store.visibleIds = shown.map { it.id } }
    LaunchedEffect(Unit) { runCatching { focus.requestFocus() } }

    LaunchedEffect(query, filters.label, filters.attachment, filters.unread) {
        cursor = null
        if (!active) {
            results = emptyList()
            return@LaunchedEffect
        }
        delay(250)
        searching = true
        try {
            val page = store.repository.messages(
                accountId = null,
                label = filters.label,
                search = query,
                unreadOnly = filters.unread,
                withAttachments = filters.attachment,
            )
            results = page.messages
            cursor = page.cursor
        } catch (_: Exception) {
            // Offline or refused: keep what was found.
        } finally {
            searching = false
        }
    }

    val listState = rememberLazyListState()
    val nearEnd by remember {
        derivedStateOf {
            val last = listState.layoutInfo.visibleItemsInfo.lastOrNull()?.index ?: 0
            last >= listState.layoutInfo.totalItemsCount - 8
        }
    }
    LaunchedEffect(nearEnd, cursor) {
        val next = cursor ?: return@LaunchedEffect
        if (!nearEnd || loadingMore) return@LaunchedEffect
        loadingMore = true
        try {
            val page = store.repository.messages(
                accountId = null,
                label = filters.label,
                search = query,
                unreadOnly = filters.unread,
                withAttachments = filters.attachment,
                cursor = next,
            )
            results = results + page.messages.filter { message -> results.none { it.id == message.id } }
            cursor = page.cursor
        } catch (_: Exception) {
            // The cursor stays: scrolling down again retries.
        } finally {
            loadingMore = false
        }
    }

    val labelState by store.labels.collectAsStateWithLifecycle()
    val labelColors = remember(labelState.custom) { labelState.custom.associate { it.name to it.color } }
    // No top bar to take the status bar: the column does. The back arrow sits beside the search box.
    Column(Modifier.fillMaxSize().statusBarsPadding()) {
        Row(
            verticalAlignment = Alignment.CenterVertically,
            modifier = Modifier.padding(end = Tokens.Spacing.l, top = Tokens.Spacing.s, bottom = Tokens.Spacing.s),
        ) {
            IconButton(onClick = onBack, modifier = Modifier.tagged("search-back")) {
                Icon(Icons.AutoMirrored.Outlined.ArrowBack, contentDescription = stringResource(org.weldsuite.core.R.string.core_common_close))
            }
            SearchInput(
                value = query,
                onValueChange = { query = it },
                modifier = Modifier
                    .weight(1f)
                    .focusRequester(focus)
                    .tagged("search-input"),
            )
        }
        // The filters as the inbox's quick filters: a capsule with an icon, black while set.
        LazyRow(
            horizontalArrangement = Arrangement.spacedBy(Tokens.Spacing.s),
            contentPadding = PaddingValues(horizontal = Tokens.Spacing.l),
            modifier = Modifier.padding(bottom = Tokens.Spacing.s),
        ) {
            items(FilterKind.entries) { kind ->
                val value = chosenLabel(kind, filters)
                QuickFilter(
                    text = value ?: stringResource(kind.label),
                    icon = painterResource(kind.icon),
                    selected = value != null,
                    onClick = { editing = kind },
                    modifier = Modifier.tagged("search-filter-${kind.name.lowercase()}"),
                )
            }
        }
        when {
            // Before a search: one quiet line, no picture.
            !active -> Text(
                stringResource(R.string.weldmail_search_hint),
                style = MaterialTheme.typography.bodySmall,
                color = MaterialTheme.colorScheme.onSurfaceVariant,
                textAlign = TextAlign.Center,
                modifier = Modifier.fillMaxWidth().padding(top = 48.dp, start = Tokens.Spacing.xl, end = Tokens.Spacing.xl),
            )
            searching && results.isEmpty() -> Box(Modifier.fillMaxWidth().padding(48.dp), contentAlignment = Alignment.Center) {
                CircularProgressIndicator(Modifier.size(24.dp), strokeWidth = 2.dp)
            }
            // Nothing found: one quiet line, as before a search. With a filter
            // on, the line says so and a button clears them.
            shown.isEmpty() -> Column(
                Modifier.fillMaxWidth().padding(top = 48.dp, start = Tokens.Spacing.xl, end = Tokens.Spacing.xl),
                horizontalAlignment = Alignment.CenterHorizontally,
                verticalArrangement = Arrangement.spacedBy(Tokens.Spacing.m),
            ) {
                Text(
                    if (filters.isActive) {
                        stringResource(R.string.weldmail_search_no_results_filters)
                    } else {
                        stringResource(R.string.weldmail_search_no_results_for, query.trim())
                    },
                    style = MaterialTheme.typography.bodySmall,
                    color = MaterialTheme.colorScheme.onSurfaceVariant,
                    textAlign = TextAlign.Center,
                )
                if (filters.isActive) {
                    QuickFilter(
                        text = stringResource(R.string.weldmail_search_clear_filters),
                        icon = rememberVectorPainter(Icons.Outlined.Close),
                        selected = false,
                        onClick = { filters = SearchFilters() },
                        modifier = Modifier.tagged("search-clear-filters"),
                        large = true,
                    )
                }
            }
            else -> LazyColumn(
                state = listState,
                contentPadding = WindowInsets.navigationBars.asPaddingValues(),
                modifier = Modifier.fillMaxSize().tagged("search-results"),
            ) {
                items(shown, key = { it.id }) { message ->
                    MessageRow(
                        message = message,
                        pinned = MailLogic.isPinned(message),
                        outgoing = false,
                        labelColors = labelColors,
                        query = query,
                        modifier = Modifier.clickable { onOpen(message.id) }.tagged("search-result"),
                    )
                    HorizontalDivider(color = rowLineColor())
                }
                if (loadingMore) {
                    item { Box(Modifier.fillMaxWidth().padding(Tokens.Spacing.l), contentAlignment = Alignment.Center) { CircularProgressIndicator(Modifier.size(24.dp), strokeWidth = 2.dp) } }
                }
            }
        }
    }

    editing?.let { kind ->
        ModalBottomSheet(onDismissRequest = { editing = null }) {
            Column(Modifier.navigationBarsPadding().padding(bottom = Tokens.Spacing.l)) {
                Row(Modifier.fillMaxWidth().padding(horizontal = Tokens.Spacing.l), verticalAlignment = Alignment.CenterVertically) {
                    Text(stringResource(kind.label), style = MaterialTheme.typography.titleMedium, modifier = Modifier.weight(1f))
                    if (chosenLabel(kind, filters) != null) {
                        TextButton(onClick = {
                            filters = clear(kind, filters)
                            editing = null
                        }) { Text(stringResource(R.string.weldmail_search_clear_filter)) }
                    }
                }
                options(kind).forEach { (label, change) ->
                    val chosen = chosenLabel(kind, filters) == label
                    ListItem(
                        headlineContent = { Text(label) },
                        trailingContent = { if (chosen) Icon(Icons.Outlined.Check, contentDescription = null) },
                        modifier = Modifier.clickable {
                            scope.launch {
                                filters = change(filters)
                                editing = null
                            }
                        },
                    )
                }
            }
        }
    }
}

/** What a filter is set to, as its chip shows it; null when unset. */
@Composable
private fun chosenLabel(kind: FilterKind, filters: SearchFilters): String? = when (kind) {
    FilterKind.LABEL -> filters.label?.let { slug -> SystemLabel.of(slug)?.let { stringResource(if (it == SystemLabel.ALL) R.string.weldmail_search_all_emails else systemLabelName(it)) } }
    FilterKind.FROM -> filters.fromMe?.let { stringResource(if (it) R.string.weldmail_search_me else R.string.weldmail_search_anyone) }
    FilterKind.TO -> filters.toMe?.let { stringResource(if (it) R.string.weldmail_search_me else R.string.weldmail_search_anyone) }
    FilterKind.ATTACHMENT -> filters.attachment?.let { stringResource(if (it) R.string.weldmail_search_has_attachment else R.string.weldmail_search_no_attachment) }
    FilterKind.DATE -> filters.date?.let { stringResource(dateLabel(it)) }
    FilterKind.UNREAD -> filters.unread?.let { stringResource(if (it) R.string.weldmail_search_unread else R.string.weldmail_search_read) }
}

private fun dateLabel(range: SearchLogic.DateRange): Int = when (range) {
    SearchLogic.DateRange.TODAY -> R.string.weldmail_search_today
    SearchLogic.DateRange.YESTERDAY -> R.string.weldmail_search_yesterday
    SearchLogic.DateRange.THIS_WEEK -> R.string.weldmail_search_this_week
    SearchLogic.DateRange.THIS_MONTH -> R.string.weldmail_search_this_month
    SearchLogic.DateRange.THIS_YEAR -> R.string.weldmail_search_this_year
}

private fun clear(kind: FilterKind, filters: SearchFilters): SearchFilters = when (kind) {
    FilterKind.LABEL -> filters.copy(label = null)
    FilterKind.FROM -> filters.copy(fromMe = null)
    FilterKind.TO -> filters.copy(toMe = null)
    FilterKind.ATTACHMENT -> filters.copy(attachment = null)
    FilterKind.DATE -> filters.copy(date = null)
    FilterKind.UNREAD -> filters.copy(unread = null)
}

/** A filter's choices: their label and what choosing one does. */
@Composable
private fun options(kind: FilterKind): List<Pair<String, (SearchFilters) -> SearchFilters>> = when (kind) {
    FilterKind.LABEL -> SearchLogic.LABELS.map { system ->
        stringResource(if (system == SystemLabel.ALL) R.string.weldmail_search_all_emails else systemLabelName(system)) to { f: SearchFilters -> f.copy(label = system.slug) }
    }
    FilterKind.FROM -> listOf(
        stringResource(R.string.weldmail_search_me) to { f: SearchFilters -> f.copy(fromMe = true) },
        stringResource(R.string.weldmail_search_anyone) to { f: SearchFilters -> f.copy(fromMe = false) },
    )
    FilterKind.TO -> listOf(
        stringResource(R.string.weldmail_search_me) to { f: SearchFilters -> f.copy(toMe = true) },
        stringResource(R.string.weldmail_search_anyone) to { f: SearchFilters -> f.copy(toMe = false) },
    )
    FilterKind.ATTACHMENT -> listOf(
        stringResource(R.string.weldmail_search_has_attachment) to { f: SearchFilters -> f.copy(attachment = true) },
        stringResource(R.string.weldmail_search_no_attachment) to { f: SearchFilters -> f.copy(attachment = false) },
    )
    FilterKind.DATE -> SearchLogic.DateRange.entries.map { range -> stringResource(dateLabel(range)) to { f: SearchFilters -> f.copy(date = range) } }
    FilterKind.UNREAD -> listOf(
        stringResource(R.string.weldmail_search_unread) to { f: SearchFilters -> f.copy(unread = true) },
        stringResource(R.string.weldmail_search_read) to { f: SearchFilters -> f.copy(unread = false) },
    )
}

/** The search input: a grey capsule with the icon inside and a clear button once there is text. */
@Composable
private fun SearchInput(value: String, onValueChange: (String) -> Unit, modifier: Modifier = Modifier) {
    val shape = RoundedCornerShape(percent = 50)
    val muted = MaterialTheme.colorScheme.onSurfaceVariant
    BasicTextField(
        value = value,
        onValueChange = onValueChange,
        singleLine = true,
        textStyle = MaterialTheme.typography.bodyMedium.copy(color = MaterialTheme.colorScheme.onSurface),
        cursorBrush = SolidColor(MaterialTheme.colorScheme.onSurface),
        keyboardOptions = KeyboardOptions(imeAction = ImeAction.Search),
        modifier = modifier.fillMaxWidth(),
        decorationBox = { field ->
            Row(
                Modifier
                    .fillMaxWidth()
                    .height(40.dp)
                    .clip(shape)
                    .background(MaterialTheme.colorScheme.surfaceVariant)
                    .padding(start = 12.dp),
                verticalAlignment = Alignment.CenterVertically,
            ) {
                Icon(Icons.Outlined.Search, contentDescription = null, tint = muted, modifier = Modifier.size(16.dp))
                Box(Modifier.weight(1f).padding(horizontal = Tokens.Spacing.s)) {
                    if (value.isEmpty()) Text(stringResource(R.string.weldmail_search_placeholder), style = MaterialTheme.typography.bodyMedium, color = muted)
                    field()
                }
                if (value.isNotEmpty()) {
                    IconButton(onClick = { onValueChange("") }, modifier = Modifier.size(40.dp)) {
                        Icon(Icons.Outlined.Close, contentDescription = stringResource(R.string.weldmail_search_clear), tint = muted, modifier = Modifier.size(16.dp))
                    }
                }
            }
        },
    )
}
