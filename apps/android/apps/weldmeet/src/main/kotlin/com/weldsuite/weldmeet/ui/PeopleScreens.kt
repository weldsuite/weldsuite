package com.weldsuite.weldmeet.ui

import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.WindowInsets
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.padding
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.ListItem
import androidx.compose.material3.Scaffold
import androidx.compose.material3.Text
import androidx.compose.material3.TopAppBar
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import com.weldsuite.weldmeet.MeetRepository
import com.weldsuite.weldmeet.R
import kotlinx.coroutines.delay
import org.weldsuite.ui.Avatar
import org.weldsuite.ui.EmptyState
import org.weldsuite.ui.clickable
import org.weldsuite.ui.tagged

/** The workspace's contacts (WeldCRM), as on the web's People page. */
@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun PeopleScreen(repository: MeetRepository, onOpen: (String) -> Unit) {
    val scope = rememberCoroutineScope()
    var search by rememberSaveable { mutableStateOf("") }
    val paged = remember {
        Paged(scope) { cursor ->
            val page = repository.people(search, cursor)
            Page(page.contacts, page.hasMore, page.cursor)
        }
    }
    LaunchedEffect(search) {
        if (search.isNotEmpty()) delay(300)
        paged.refresh()
    }
    Scaffold(
        topBar = { TopAppBar(title = { Text(stringResource(R.string.weldmeet_people_title)) }) },
        contentWindowInsets = WindowInsets(0, 0, 0, 0),
    ) { padding ->
        Column(Modifier.padding(padding).fillMaxSize()) {
            SearchField(
                value = search,
                onChange = { search = it },
                placeholder = stringResource(R.string.weldmeet_people_search_placeholder),
                clearLabel = stringResource(R.string.weldmeet_history_search_clear),
                tag = "people-search",
            )
            PagedList(
                paged = paged,
                tag = "people-list",
                empty = {
                    if (search.isNotBlank()) {
                        EmptyState(stringResource(R.string.weldmeet_people_no_results))
                    } else {
                        EmptyState(stringResource(R.string.weldmeet_people_empty), stringResource(R.string.weldmeet_people_empty_description))
                    }
                },
            ) { contacts ->
                contacts.forEach { contact ->
                    item(contact.id) {
                        ListItem(
                            headlineContent = { Text(contact.name, maxLines = 1, overflow = TextOverflow.Ellipsis) },
                            supportingContent = (contact.jobTitle ?: contact.email)?.let { line -> { Text(line, maxLines = 1, overflow = TextOverflow.Ellipsis) } },
                            leadingContent = { Avatar(contact.name, contact.avatar, size = 40.dp) },
                            modifier = Modifier.clickable { onOpen(contact.id) }.tagged("person-row"),
                        )
                    }
                }
            }
        }
    }
}
