package com.weldsuite.weldchat.ui.screens

import android.content.Context
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.imePadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.statusBarsPadding
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.LazyRow
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.lazy.itemsIndexed
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.text.BasicTextField
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.filled.Chat
import androidx.compose.material.icons.filled.AttachFile
import androidx.compose.material.icons.filled.Cancel
import androidx.compose.material.icons.filled.Close
import androidx.compose.material.icons.filled.History
import androidx.compose.material.icons.filled.Search
import androidx.compose.material.icons.filled.Tag
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.focus.FocusRequester
import androidx.compose.ui.focus.focusRequester
import androidx.compose.ui.graphics.SolidColor
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.ImeAction
import androidx.compose.ui.text.input.KeyboardCapitalization
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import com.weldsuite.weldchat.ChatStore
import com.weldsuite.weldchat.MentionText
import com.weldsuite.weldchat.R
import com.weldsuite.weldchat.RecentSearches
import com.weldsuite.weldchat.SearchHitItem
import com.weldsuite.weldchat.SearchTab
import com.weldsuite.weldchat.TeamMember
import com.weldsuite.weldchat.text
import com.weldsuite.weldchat.ui.BackButton
import com.weldsuite.weldchat.ui.ChatAvatar
import com.weldsuite.weldchat.ui.ChatListDivider
import com.weldsuite.weldchat.ui.ChatNavigator
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.delay
import org.weldsuite.core.WeldDate
import org.weldsuite.ui.Tokens
import org.weldsuite.ui.tagged
import java.time.ZoneId
import java.time.format.DateTimeFormatter
import java.util.Locale

/**
 * Search: messages across the workspace (and people), laid out as WeldMail's
 * search: the field beside the back button, the tabs as chips under it,
 * quiet lines instead of pictures. The tabs narrow the results to photos,
 * videos, links, GIFs, audio or documents. Recent searches stay on the
 * device.
 */
@Composable
fun SearchScreen(store: ChatStore, nav: ChatNavigator) {
    val context = LocalContext.current
    val preferences = remember { context.getSharedPreferences(RecentSearchStore.PREFERENCES, Context.MODE_PRIVATE) }
    var query by rememberSaveable { mutableStateOf("") }
    var tab by rememberSaveable { mutableStateOf(SearchTab.ALL) }
    var hits by remember { mutableStateOf<List<SearchHitItem>>(emptyList()) }
    var people by remember { mutableStateOf<List<TeamMember>>(emptyList()) }
    var searched by remember { mutableStateOf(false) }
    var loading by remember { mutableStateOf(false) }
    var recent by remember { mutableStateOf(RecentSearchStore.load(preferences)) }
    val focus = remember { FocusRequester() }
    val names = store.memberNames

    fun setRecent(list: List<String>) {
        recent = list
        RecentSearchStore.save(preferences, list)
    }

    // Typing pauses 400 ms before the search runs; a search that answered goes to the recent searches.
    LaunchedEffect(query, tab) {
        val text = query.trim()
        if (text.isEmpty()) {
            hits = emptyList()
            people = emptyList()
            searched = false
            loading = false
            return@LaunchedEffect
        }
        delay(SearchRules.DEBOUNCE_MS)
        loading = true
        var succeeded = true
        if (tab == SearchTab.PEOPLE) {
            store.loadRosterIfNeeded()
            people = SearchRules.people(store.roster, text)
            hits = emptyList()
            succeeded = store.roster.isNotEmpty()
        } else {
            try {
                hits = store.repository.search(text)
            } catch (cancelled: CancellationException) {
                throw cancelled
            } catch (_: Exception) {
                hits = emptyList()
                succeeded = false
            }
            people = emptyList()
        }
        loading = false
        searched = true
        if (succeeded) setRecent(RecentSearches.adding(text, recent))
    }
    LaunchedEffect(Unit) { runCatching { focus.requestFocus() } }

    val trimmed = query.trim()
    val results = SearchRules.results(hits, tab)
    val hasResults = if (tab == SearchTab.PEOPLE) people.isNotEmpty() else results.isNotEmpty()
    val showEmpty = searched && !loading && !hasResults && trimmed.isNotEmpty()

    // No top bar to take the status bar: the column does. The back arrow sits beside the search box.
    Column(Modifier.fillMaxSize().statusBarsPadding().imePadding()) {
        Row(
            verticalAlignment = Alignment.CenterVertically,
            modifier = Modifier.padding(end = Tokens.Spacing.l, top = Tokens.Spacing.s, bottom = Tokens.Spacing.s),
        ) {
            BackButton(onClick = { nav.back() })
            SearchField(query, { query = it }, Modifier.weight(1f).focusRequester(focus))
        }
        // The tabs as WeldMail's filters: a capsule with a Lucide icon, black while chosen.
        LazyRow(
            horizontalArrangement = Arrangement.spacedBy(Tokens.Spacing.s),
            contentPadding = PaddingValues(start = Tokens.Spacing.l, end = Tokens.Spacing.l, bottom = Tokens.Spacing.s),
        ) {
            items(SearchTab.entries) { option ->
                QuickFilter(
                    stringResource(option.label),
                    option.icon,
                    selected = tab == option,
                    onClick = {
                        tab = option
                        searched = false
                    },
                    modifier = Modifier.tagged("search-tab-${option.key}"),
                )
            }
        }
        LazyColumn(Modifier.fillMaxSize().tagged("search-results")) {
            when {
                !searched && trimmed.isEmpty() -> {
                    if (recent.isEmpty()) {
                        // Before a search: one quiet line, no picture, as WeldMail's.
                        item("idle") { SearchQuietLine(stringResource(R.string.weldchat_search_idle_hint)) }
                    } else {
                        item("recent-header") {
                            Row(
                                Modifier.fillMaxWidth().padding(start = Tokens.Spacing.l, end = Tokens.Spacing.xs, top = Tokens.Spacing.s),
                                verticalAlignment = Alignment.CenterVertically,
                            ) {
                                Text(
                                    stringResource(R.string.weldchat_search_recent_searches),
                                    style = MaterialTheme.typography.labelMedium,
                                    color = MaterialTheme.colorScheme.onSurfaceVariant,
                                    modifier = Modifier.weight(1f),
                                )
                                TextButton(onClick = { setRecent(emptyList()) }, modifier = Modifier.tagged("search-clear-recent")) {
                                    Text(stringResource(R.string.weldchat_search_clear_all), fontSize = 13.sp)
                                }
                            }
                        }
                        itemsIndexed(recent, key = { _, term -> "recent-$term" }) { index, term ->
                            Column {
                                Row(
                                    Modifier.fillMaxWidth().padding(start = Tokens.Spacing.l),
                                    verticalAlignment = Alignment.CenterVertically,
                                    horizontalArrangement = Arrangement.spacedBy(Tokens.Spacing.m),
                                ) {
                                    Row(
                                        Modifier.weight(1f).clickable { query = term }.tagged("search-recent-$index").padding(vertical = Tokens.Spacing.m),
                                        verticalAlignment = Alignment.CenterVertically,
                                        horizontalArrangement = Arrangement.spacedBy(Tokens.Spacing.m),
                                    ) {
                                        Icon(Icons.Filled.History, contentDescription = null, tint = MaterialTheme.colorScheme.onSurfaceVariant, modifier = Modifier.size(20.dp))
                                        Text(term, maxLines = 1, overflow = TextOverflow.Ellipsis)
                                    }
                                    IconButton(onClick = { setRecent(recent.filter { it != term }) }) {
                                        Icon(
                                            Icons.Filled.Close,
                                            contentDescription = stringResource(R.string.weldchat_search_remove_recent, term),
                                            tint = MaterialTheme.colorScheme.onSurfaceVariant,
                                            modifier = Modifier.size(14.dp),
                                        )
                                    }
                                }
                                ChatListDivider()
                            }
                        }
                    }
                }
                loading && !hasResults -> item("loading") {
                    Box(Modifier.fillMaxWidth().padding(48.dp), contentAlignment = Alignment.Center) { CircularProgressIndicator() }
                }
                tab == SearchTab.PEOPLE -> {
                    itemsIndexed(people, key = { _, member -> "person-${member.userId}" }) { index, member ->
                        // No line over the first result, under the chips.
                        if (index > 0) ChatListDivider()
                        PersonResult(member) { nav.openMember(member.userId) }
                    }
                    if (showEmpty) item("empty") { SearchQuietLine(stringResource(R.string.weldchat_search_no_people)) }
                }
                else -> {
                    itemsIndexed(results, key = { _, hit -> "hit-${hit.id}" }) { index, hit ->
                        if (index > 0) ChatListDivider()
                        MessageResult(hit, names) { nav.openConversation(hit.channelId, hit.channelName, hit.channelType) }
                    }
                    if (showEmpty) item("empty") { SearchQuietLine(stringResource(R.string.weldchat_search_no_results)) }
                }
            }
        }
    }
}

/**
 * The search input beside the back button, as WeldMail's: a grey capsule
 * with the icon inside and a clear button once there is text. It takes the
 * keyboard when the screen opens.
 */
@Composable
private fun SearchField(query: String, onQueryChange: (String) -> Unit, modifier: Modifier = Modifier) {
    val muted = MaterialTheme.colorScheme.onSurfaceVariant
    val textStyle = MaterialTheme.typography.bodyMedium.copy(fontSize = 15.sp, lineHeight = 20.sp)
    BasicTextField(
        value = query,
        onValueChange = onQueryChange,
        singleLine = true,
        textStyle = textStyle.copy(color = MaterialTheme.colorScheme.onSurface),
        cursorBrush = SolidColor(MaterialTheme.colorScheme.onSurface),
        keyboardOptions = KeyboardOptions(capitalization = KeyboardCapitalization.None, autoCorrectEnabled = false, imeAction = ImeAction.Search),
        modifier = modifier.fillMaxWidth().tagged("search-input"),
        decorationBox = { field ->
            Row(
                Modifier
                    .fillMaxWidth()
                    .height(44.dp)
                    .clip(CircleShape)
                    .background(Tokens.Palette.secondary.current())
                    .padding(start = 14.dp, end = if (query.isEmpty()) 12.dp else 0.dp),
                verticalAlignment = Alignment.CenterVertically,
                horizontalArrangement = Arrangement.spacedBy(Tokens.Spacing.s),
            ) {
                Icon(Icons.Filled.Search, contentDescription = null, tint = muted, modifier = Modifier.size(16.dp))
                Box(Modifier.weight(1f)) {
                    if (query.isEmpty()) Text(stringResource(R.string.weldchat_search_placeholder), style = textStyle, color = muted, maxLines = 1)
                    field()
                }
                if (query.isNotEmpty()) {
                    IconButton(onClick = { onQueryChange("") }, modifier = Modifier.size(44.dp)) {
                        Icon(Icons.Filled.Cancel, contentDescription = stringResource(R.string.weldchat_search_clear_all), tint = muted, modifier = Modifier.size(18.dp))
                    }
                }
            }
        },
    )
}

/** One muted line in the middle, where a picture was: before a search and when nothing is found, as WeldMail's. */
@Composable
private fun SearchQuietLine(text: String) {
    Text(
        text,
        style = MaterialTheme.typography.bodySmall.copy(fontSize = 13.sp, lineHeight = 18.sp),
        color = MaterialTheme.colorScheme.onSurfaceVariant,
        textAlign = TextAlign.Center,
        modifier = Modifier.fillMaxWidth().padding(top = 48.dp, start = Tokens.Spacing.xl, end = Tokens.Spacing.xl),
    )
}

@Composable
private fun PersonResult(member: TeamMember, onClick: () -> Unit) {
    Row(
        Modifier
            .fillMaxWidth()
            .clickable(onClick = onClick)
            .tagged("search-person-${member.userId}")
            .padding(horizontal = Tokens.Spacing.l, vertical = 10.dp),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(Tokens.Spacing.m),
    ) {
        ChatAvatar(member.displayName, member.picture, 36.dp)
        Column(Modifier.weight(1f)) {
            Text(member.displayName, maxLines = 1, overflow = TextOverflow.Ellipsis)
            val email = member.email
            if (!email.isNullOrEmpty() && member.name != null) {
                Text(email, style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.onSurfaceVariant, maxLines = 1, overflow = TextOverflow.Ellipsis)
            }
        }
    }
}

@Composable
private fun MessageResult(hit: SearchHitItem, names: Map<String, String>, onClick: () -> Unit) {
    Column(
        Modifier
            .fillMaxWidth()
            .clickable(onClick = onClick)
            .tagged("search-result-${hit.id}")
            .padding(horizontal = Tokens.Spacing.l, vertical = 10.dp),
    ) {
        val quiet = MaterialTheme.colorScheme.onSurfaceVariant
        Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(4.dp)) {
            Icon(if (hit.channelType == "dm") Icons.AutoMirrored.Filled.Chat else Icons.Filled.Tag, contentDescription = null, tint = quiet, modifier = Modifier.size(12.dp))
            Text(
                hit.channelName?.takeIf { it.isNotEmpty() } ?: stringResource(R.string.weldchat_search_unknown_channel),
                style = MaterialTheme.typography.labelSmall,
                color = quiet,
                maxLines = 1,
                overflow = TextOverflow.Ellipsis,
                modifier = Modifier.weight(1f),
            )
            WeldDate.parse(hit.createdAt)?.let { instant ->
                Text(
                    instant.atZone(ZoneId.systemDefault()).format(DateTimeFormatter.ofPattern("d MMM", Locale.getDefault())),
                    style = MaterialTheme.typography.labelSmall,
                    color = quiet,
                )
            }
        }
        Text(
            hit.authorName ?: stringResource(R.string.weldchat_saved_unknown_author),
            style = MaterialTheme.typography.bodyMedium,
            fontWeight = FontWeight.SemiBold,
            maxLines = 1,
            overflow = TextOverflow.Ellipsis,
        )
        val text = MentionText.plainText(hit.content, names).trim()
        if (text.isNotEmpty()) {
            Text(text, style = MaterialTheme.typography.bodyMedium, maxLines = 2, overflow = TextOverflow.Ellipsis)
        }
        SearchRules.attachmentLabel(hit)?.let { label ->
            Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(4.dp)) {
                Icon(Icons.Filled.AttachFile, contentDescription = null, tint = quiet, modifier = Modifier.size(12.dp))
                Text(label.text(), style = MaterialTheme.typography.labelSmall, color = quiet, maxLines = 1, overflow = TextOverflow.Ellipsis)
            }
        }
    }
}
