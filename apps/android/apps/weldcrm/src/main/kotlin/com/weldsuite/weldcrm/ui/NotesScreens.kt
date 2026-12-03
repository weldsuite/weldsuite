package com.weldsuite.weldcrm.ui

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.Star
import androidx.compose.material.icons.outlined.Add
import androidx.compose.material.icons.outlined.Delete
import androidx.compose.material.icons.outlined.StarOutline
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
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.unit.dp
import com.weldsuite.weldcrm.CrmLogic
import com.weldsuite.weldcrm.CrmRepository
import com.weldsuite.weldcrm.CrmRoute
import com.weldsuite.weldcrm.Note
import com.weldsuite.weldcrm.NoteParts
import com.weldsuite.weldcrm.R
import com.weldsuite.weldcrm.RecordKind
import com.weldsuite.weldcrm.RecordRef
import kotlinx.coroutines.launch
import org.weldsuite.ui.CenteredProgress
import org.weldsuite.ui.EmptyState
import org.weldsuite.ui.OutlinedButton
import org.weldsuite.ui.Tokens
import org.weldsuite.ui.tagged

/** A pinned note's star, as the platform's (amber). */
private val PIN_COLOR = Color(0xFFF59E0B)

private fun recordRoute(record: RecordRef): CrmRoute =
    if (record.kind == RecordKind.COMPANY) CrmRoute.Company(record.id, record.name) else CrmRoute.Person(record.id, record.name)

/**
 * Every note in the workspace (the Expo app's `app/notes/index.tsx`), pinned
 * first, then by day, like the web's Notes page; search, "New note", and a
 * long press to pin or unpin one.
 */
@Composable
fun NotesScreen(repository: CrmRepository, nav: CrmNav) {
    val list = rememberPagedList(repository) { search, cursor -> repository.notes(search, cursor = cursor, limit = 50) }
    val members = rememberWorkspaceMembers(repository)
    val resources = LocalContext.current.resources
    val scope = rememberCoroutineScope()
    var actionsFor by remember { mutableStateOf<Note?>(null) }

    fun setFavorite(note: Note, favorite: Boolean) {
        scope.launch {
            attemptCall { repository.setNoteFavorite(note.id, favorite) }
                .onFailure { nav.notify(resources.getString(R.string.weldcrm_notes_save_failed)) }
        }
    }

    Page(
        title = stringResource(R.string.weldcrm_notes_title),
        refreshing = list.state.refreshing,
        onRefresh = list::refresh,
        onBack = nav.back,
        actions = {
            IconButton(onClick = { nav.open(CrmRoute.Note(null)) }, modifier = Modifier.tagged("note-new")) {
                Icon(Icons.Outlined.Add, contentDescription = stringResource(R.string.weldcrm_notes_add))
            }
        },
        header = { SearchField(value = list.searchText, onChange = list::setSearch, placeholder = stringResource(R.string.weldcrm_notes_search), tag = "notes-search") },
    ) {
        val state = list.state
        when {
            state.items.isEmpty() && state.loading -> loading()
            state.items.isEmpty() && state.error != null -> failed(state.error, list::retry)
            state.items.isEmpty() -> empty(resources.getString(R.string.weldcrm_notes_empty_title), resources.getString(R.string.weldcrm_notes_empty_text))
            else -> {
                CrmLogic.groupNotes(state.items).forEach { (section, notes) ->
                    item("section-${section.name}") { SectionHeader(noteSectionLabel(section)) }
                    items(notes, key = { it.id }) { note ->
                        val preview = CrmLogic.htmlToText(note.html).split('\n').drop(1).joinToString(" ").trim()
                        val author = note.authorId?.let { id -> members?.firstOrNull { it.userId == id }?.name }
                        MetaRow(
                            title = note.subject,
                            subtitle = preview.ifEmpty { null },
                            meta = listOfNotNull(note.record?.name, author, timestampText(note.updatedAt).ifEmpty { null }).joinToString(" · "),
                            trailing = if (note.isFavorite) {
                                { Icon(Icons.Filled.Star, contentDescription = stringResource(R.string.weldcrm_notes_sections_pinned), tint = PIN_COLOR, modifier = Modifier.size(14.dp)) }
                            } else {
                                null
                            },
                            tag = "note-row",
                            onLongClick = { actionsFor = note },
                            onClick = { nav.open(CrmRoute.Note(note.id)) },
                        )
                    }
                }
                if (state.hasMore) {
                    item("more") {
                        Box(Modifier.fillMaxWidth().padding(Tokens.Spacing.m), contentAlignment = Alignment.Center) {
                            if (state.loadingMore) {
                                CircularProgressIndicator(Modifier.size(24.dp))
                            } else {
                                TextButton(onClick = list::loadMore, modifier = Modifier.tagged("load-more")) { Text(stringResource(R.string.weldcrm_common_load_more)) }
                            }
                        }
                    }
                }
            }
        }
    }

    actionsFor?.let { note ->
        ActionSheet(
            title = note.subject,
            actions = listOf(
                SheetAction(stringResource(if (note.isFavorite) R.string.weldcrm_notes_unpin else R.string.weldcrm_notes_pin), "note-pin") { setFavorite(note, !note.isFavorite) },
            ),
            onDismiss = { actionsFor = null },
        )
    }
}

/**
 * A note (the Expo app's `app/note/[id].tsx`): `id == null` writes a new one
 * for [record]. A title and the text; pin, delete, and the company or person
 * it belongs to (fixed once written; tap to open it). A note the web
 * formatted is shown, not edited, so saving can't strip it.
 */
@Composable
fun NoteScreen(repository: CrmRepository, id: String?, record: RecordRef?, nav: CrmNav) {
    val isNew = id == null
    val loader = rememberLoader(repository, id) { id?.let { repository.note(it) } }
    val resources = LocalContext.current.resources
    val scope = rememberCoroutineScope()

    var title by rememberSaveable { mutableStateOf("") }
    var body by rememberSaveable { mutableStateOf("") }
    var filled by rememberSaveable { mutableStateOf(false) }
    var linked by remember { mutableStateOf(record) }
    var favorite by remember { mutableStateOf<Boolean?>(null) }
    var error by remember { mutableStateOf<String?>(null) }
    var saving by remember { mutableStateOf(false) }
    var confirmDelete by remember { mutableStateOf(false) }

    val note = if (isNew) null else loader.state.data
    // The editor's text comes from the note once; a later quiet reload leaves what is being typed.
    LaunchedEffect(note) {
        if (note == null || filled) return@LaunchedEffect
        val parts = CrmLogic.splitNote(note.html)
        title = parts.title.ifEmpty { if (parts.text.isEmpty()) note.subject else "" }
        body = parts.text
        filled = true
    }

    if (!isNew && note == null) {
        Column(Modifier.fillMaxSize()) {
            BackBar(stringResource(R.string.weldcrm_notes_title), nav.back)
            if (loader.state.error != null) {
                Column(Modifier.fillMaxSize().padding(Tokens.Spacing.xl), horizontalAlignment = Alignment.CenterHorizontally, verticalArrangement = Arrangement.Center) {
                    EmptyState(stringResource(R.string.weldcrm_notes_load_note_failed))
                    OutlinedButton(onClick = loader::retry, modifier = Modifier.tagged("note-retry")) { Text(stringResource(R.string.weldcrm_common_try_again)) }
                }
            } else {
                CenteredProgress()
            }
        }
        return
    }

    val pinned = favorite ?: note?.isFavorite ?: false

    fun toggleFavorite() {
        val current = note ?: return
        val next = !pinned
        favorite = next
        scope.launch {
            attemptCall { repository.setNoteFavorite(current.id, next) }
                .onFailure {
                    favorite = !next
                    nav.notify(resources.getString(R.string.weldcrm_notes_save_failed))
                }
        }
    }

    fun save() {
        if (!isNew && note == null) return
        if (title.isBlank() && body.isBlank()) {
            error = resources.getString(R.string.weldcrm_notes_empty_error)
            return
        }
        error = null
        saving = true
        val parts = NoteParts(title, body)
        scope.launch {
            attemptCall { if (id == null) repository.createNote(parts, linked) else repository.updateNote(id, parts) }
                .onSuccess {
                    nav.notify(resources.getString(if (isNew) R.string.weldcrm_notes_created_toast else R.string.weldcrm_notes_saved_toast))
                    nav.back()
                }
                .onFailure { nav.notify(failureText(it, resources.getString(R.string.weldcrm_notes_save_failed))) }
            saving = false
        }
    }

    val actions: @Composable () -> Unit = {
        if (note != null) {
            IconButton(onClick = ::toggleFavorite, modifier = Modifier.tagged("note-pin")) {
                Icon(
                    if (pinned) Icons.Filled.Star else Icons.Outlined.StarOutline,
                    contentDescription = stringResource(if (pinned) R.string.weldcrm_notes_unpin else R.string.weldcrm_notes_pin),
                    tint = if (pinned) PIN_COLOR else MaterialTheme.colorScheme.onSurface,
                )
            }
            IconButton(onClick = { confirmDelete = true }, modifier = Modifier.tagged("note-delete")) {
                Icon(Icons.Outlined.Delete, contentDescription = stringResource(R.string.weldcrm_common_delete), tint = MaterialTheme.colorScheme.error)
            }
        }
    }

    if (note != null && !CrmLogic.isPlainNoteHtml(note.html)) {
        Column(Modifier.fillMaxSize()) {
            BackBar(note.subject, nav.back, actions)
            Column(Modifier.fillMaxSize().verticalScroll(rememberScrollState()).padding(Tokens.Spacing.l), verticalArrangement = Arrangement.spacedBy(Tokens.Spacing.m)) {
                Text(stringResource(R.string.weldcrm_notes_formatted_hint), style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.onSurfaceVariant)
                Text(CrmLogic.htmlToText(note.html), style = MaterialTheme.typography.bodyLarge, modifier = Modifier.tagged("note-text"))
                note.record?.let { owner ->
                    DetailRow(stringResource(R.string.weldcrm_notes_field_record), owner.name, onClick = { nav.open(recordRoute(owner)) }, tag = "note-record")
                }
            }
        }
    } else {
        FormScreen(
            title = stringResource(if (isNew) R.string.weldcrm_notes_new_title else R.string.weldcrm_notes_edit_title),
            onBack = nav.back,
            submitLabel = stringResource(R.string.weldcrm_common_save),
            submitting = saving,
            onSubmit = ::save,
            actions = actions,
            submitTag = "note-save",
        ) {
            FormField(
                label = stringResource(R.string.weldcrm_notes_field_title),
                value = title,
                onChange = { title = it },
                placeholder = stringResource(R.string.weldcrm_notes_title_placeholder),
                error = error,
                tag = "note-title",
            )
            FormField(
                label = stringResource(R.string.weldcrm_notes_field_body),
                value = body,
                onChange = { body = it },
                placeholder = stringResource(R.string.weldcrm_notes_body_placeholder),
                multiline = true,
                tag = "note-body",
            )
            if (isNew) {
                RecordRefField(
                    repository = repository,
                    label = stringResource(R.string.weldcrm_notes_field_record),
                    value = linked,
                    onChange = { linked = it },
                    tag = "note-record-field",
                )
            } else {
                // The record a note belongs to is set when it is written; the web doesn't move notes either.
                val owner = note?.record
                DetailRow(
                    stringResource(R.string.weldcrm_notes_field_record),
                    owner?.name,
                    onClick = owner?.let { { nav.open(recordRoute(it)) } },
                    tag = "note-record",
                )
            }
            BottomSpace()
        }
    }

    if (confirmDelete && note != null) {
        ConfirmDialog(
            title = stringResource(R.string.weldcrm_notes_delete_title),
            message = stringResource(R.string.weldcrm_notes_delete_message, note.subject),
            confirm = stringResource(R.string.weldcrm_common_delete),
            destructive = true,
            onConfirm = {
                confirmDelete = false
                scope.launch {
                    attemptCall { repository.deleteActivity(note.id) }
                        .onSuccess {
                            nav.notify(resources.getString(R.string.weldcrm_notes_deleted_toast))
                            nav.back()
                        }
                        .onFailure { nav.notify(resources.getString(R.string.weldcrm_notes_delete_failed)) }
                }
            },
            onDismiss = { confirmDelete = false },
        )
    }
}
