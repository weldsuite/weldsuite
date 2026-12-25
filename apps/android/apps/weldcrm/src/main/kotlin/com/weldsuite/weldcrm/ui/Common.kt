package com.weldsuite.weldcrm.ui

import androidx.compose.material3.TabRowDefaults.tabIndicatorOffset
import androidx.compose.material3.TabRowDefaults
import org.weldsuite.ui.ink
import androidx.compose.foundation.ExperimentalFoundationApi
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.interaction.MutableInteractionSource
import androidx.compose.foundation.interaction.collectIsFocusedAsState
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ColumnScope
import androidx.compose.foundation.layout.ExperimentalLayoutApi
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.imePadding
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.LazyListScope
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.text.BasicTextField
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.outlined.ArrowBack
import androidx.compose.material.icons.outlined.Add
import androidx.compose.material.icons.outlined.Check
import androidx.compose.material.icons.outlined.Close
import androidx.compose.material.icons.outlined.Delete
import androidx.compose.material.icons.outlined.Edit
import androidx.compose.material.icons.outlined.ExpandMore
import androidx.compose.material.icons.outlined.Search
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.ButtonDefaults
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.Icon
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.ScrollableTabRow
import androidx.compose.material3.Text
import androidx.compose.material3.TopAppBar
import androidx.compose.material3.pulltorefresh.PullToRefreshBox
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.SolidColor
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.selected
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.KeyboardCapitalization
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import com.weldsuite.weldcrm.R
import org.weldsuite.core.LoadState
import org.weldsuite.ui.Button
import org.weldsuite.ui.CircularProgressIndicator
import org.weldsuite.ui.EmptyState
import org.weldsuite.ui.FilterChip
import org.weldsuite.ui.IconButton
import org.weldsuite.ui.InputChip
import org.weldsuite.ui.LoadErrorState
import org.weldsuite.ui.ModalBottomSheet
import org.weldsuite.ui.OutlinedButton
import org.weldsuite.ui.Switch
import org.weldsuite.ui.Tab
import org.weldsuite.ui.TextButton
import org.weldsuite.ui.Tokens
import org.weldsuite.ui.clickable
import org.weldsuite.ui.combinedClickable
import org.weldsuite.ui.initialsOf
import org.weldsuite.ui.tagged

// ---------------------------------------------------------------------------
// Bars and pages
// ---------------------------------------------------------------------------

/** A tab's bar: its large title and actions. */
@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun TabBarTitle(title: String, actions: @Composable () -> Unit = {}) {
    TopAppBar(title = { Text(title, fontWeight = FontWeight.SemiBold) }, actions = { actions() })
}

/** A pushed screen's bar: the way back, its title and actions. */
@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun BackBar(title: String, onBack: () -> Unit, actions: @Composable () -> Unit = {}) {
    TopAppBar(
        title = { Text(title, maxLines = 1, overflow = TextOverflow.Ellipsis) },
        navigationIcon = {
            IconButton(onClick = onBack, modifier = Modifier.tagged("back")) {
                Icon(Icons.AutoMirrored.Outlined.ArrowBack, contentDescription = stringResource(R.string.weldcrm_common_back))
            }
        },
        actions = { actions() },
    )
}

/**
 * A screen of the app: its bar (a tab's title, or a pushed page's with the
 * way back), what sits under it (search, filters), and a list that pulls to
 * refresh.
 */
@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun Page(
    title: String,
    refreshing: Boolean,
    onRefresh: () -> Unit,
    onBack: (() -> Unit)? = null,
    actions: @Composable () -> Unit = {},
    header: @Composable ColumnScope.() -> Unit = {},
    floating: (@Composable () -> Unit)? = null,
    content: LazyListScope.() -> Unit,
) {
    Box(Modifier.fillMaxSize()) {
        Column(Modifier.fillMaxSize()) {
            if (onBack != null) BackBar(title, onBack, actions) else TabBarTitle(title, actions)
            header()
            PullToRefreshBox(isRefreshing = refreshing, onRefresh = onRefresh, modifier = Modifier.fillMaxSize()) {
                LazyColumn(Modifier.fillMaxSize(), contentPadding = PaddingValues(bottom = 96.dp)) { content() }
            }
        }
        if (floating != null) {
            Box(Modifier.align(Alignment.BottomEnd).padding(Tokens.Spacing.l)) { floating() }
        }
    }
}

/**
 * A create or edit form: the bar with the way back, a scrolling body and the
 * submit button pinned under it.
 */
@Composable
fun FormScreen(
    title: String,
    onBack: () -> Unit,
    submitLabel: String,
    submitting: Boolean,
    onSubmit: () -> Unit,
    actions: @Composable () -> Unit = {},
    submitTag: String = "form-submit",
    content: @Composable ColumnScope.() -> Unit,
) {
    Column(Modifier.fillMaxSize().imePadding()) {
        BackBar(title, onBack, actions)
        Column(
            Modifier.weight(1f).fillMaxWidth().verticalScroll(rememberScrollState()).padding(horizontal = Tokens.Spacing.l),
            content = content,
        )
        HorizontalDivider(color = MaterialTheme.colorScheme.outlineVariant)
        Button(
            onClick = onSubmit,
            enabled = !submitting,
            modifier = Modifier.fillMaxWidth().navigationBarsPadding().padding(Tokens.Spacing.l).heightIn(min = 44.dp).tagged(submitTag),
        ) {
            if (submitting) {
                CircularProgressIndicator(Modifier.size(18.dp), strokeWidth = 2.dp, color = MaterialTheme.colorScheme.onPrimary)
            } else {
                Text(submitLabel)
            }
        }
    }
}

/**
 * A record's bar actions: edit and delete while reading, cancel and save
 * while editing (tags `record-edit`, `record-delete`, `record-cancel`,
 * `record-save`).
 */
@Composable
fun RecordHeaderActions(editing: Boolean, saving: Boolean, onCancel: () -> Unit, onSave: () -> Unit, onEdit: () -> Unit, onDelete: () -> Unit) {
    if (editing) {
        IconButton(onClick = onCancel, modifier = Modifier.tagged("record-cancel")) {
            Icon(Icons.Outlined.Close, contentDescription = stringResource(R.string.weldcrm_common_cancel))
        }
        IconButton(onClick = onSave, enabled = !saving, modifier = Modifier.tagged("record-save")) {
            if (saving) {
                CircularProgressIndicator(Modifier.size(18.dp), strokeWidth = 2.dp)
            } else {
                Icon(Icons.Outlined.Check, contentDescription = stringResource(R.string.weldcrm_common_save), tint = MaterialTheme.colorScheme.ink)
            }
        }
    } else {
        IconButton(onClick = onEdit, modifier = Modifier.tagged("record-edit")) {
            Icon(Icons.Outlined.Edit, contentDescription = stringResource(R.string.weldcrm_common_edit))
        }
        IconButton(onClick = onDelete, modifier = Modifier.tagged("record-delete")) {
            Icon(Icons.Outlined.Delete, contentDescription = stringResource(R.string.weldcrm_common_delete), tint = Tokens.Status.danger.current())
        }
    }
}

// ---------------------------------------------------------------------------
// List states
// ---------------------------------------------------------------------------

/** A spinner as a list item. */
fun LazyListScope.loading(key: String = "loading") {
    item(key) {
        Box(Modifier.fillMaxWidth().padding(Tokens.Spacing.xl), contentAlignment = Alignment.Center) { CircularProgressIndicator() }
    }
}

/** A list item that says there is nothing. */
fun LazyListScope.empty(title: String, description: String? = null, key: String = "empty") {
    item(key) { EmptyState(title, description) }
}

/** A list item that says loading failed, with "Try again". */
fun LazyListScope.failed(error: Throwable?, onRetry: () -> Unit, key: String = "failed") {
    item(key) { Box(Modifier.fillMaxWidth().padding(vertical = 48.dp)) { LoadErrorState(error, onRetry) } }
}

/** The first load of [state] as list items: a spinner, the error, or [content]. A failed reload keeps the data. */
fun <T> LazyListScope.query(state: LoadState<T>, onRetry: () -> Unit, content: LazyListScope.(T) -> Unit) {
    val data = state.data
    when {
        data != null -> content(data)
        state.error != null -> failed(state.error, onRetry)
        else -> loading()
    }
}

/** A paged list's rows, its empty state, and "Load more" at the end. */
fun <T> LazyListScope.paged(
    list: PagedList<T>,
    key: (T) -> Any,
    emptyTitle: String,
    emptyDescription: String? = null,
    row: @Composable (T) -> Unit,
) {
    val state = list.state
    when {
        state.items.isEmpty() && state.loading -> loading()
        state.items.isEmpty() && state.error != null -> failed(state.error, list::retry)
        state.items.isEmpty() -> empty(emptyTitle, emptyDescription)
        else -> {
            items(state.items, key = key) { row(it) }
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

// ---------------------------------------------------------------------------
// Fields
// ---------------------------------------------------------------------------

/** A field's label: the platform's `Label`, with a red asterisk when required. */
@Composable
fun FieldLabel(text: String, required: Boolean = false) {
    Row {
        Text(text, style = MaterialTheme.typography.labelLarge, color = MaterialTheme.colorScheme.onSurface)
        if (required) Text(" *", style = MaterialTheme.typography.labelLarge, color = MaterialTheme.colorScheme.error)
    }
}

/** The platform's input: a bordered `rounded-md` box, the ring colour with focus, the danger colour with an error. */
@Composable
fun PlatformInput(
    value: String,
    onValueChange: (String) -> Unit,
    modifier: Modifier = Modifier,
    placeholder: String? = null,
    isError: Boolean = false,
    keyboard: KeyboardType = KeyboardType.Text,
    capitalization: KeyboardCapitalization = KeyboardCapitalization.Sentences,
    singleLine: Boolean = true,
    minLines: Int = 1,
    leading: (@Composable () -> Unit)? = null,
    trailing: (@Composable () -> Unit)? = null,
) {
    val interaction = remember { MutableInteractionSource() }
    val focused by interaction.collectIsFocusedAsState()
    val border = when {
        isError -> MaterialTheme.colorScheme.error
        focused -> Tokens.Palette.ring.current()
        else -> MaterialTheme.colorScheme.outline
    }
    val shape = MaterialTheme.shapes.small
    val textStyle = MaterialTheme.typography.bodyMedium.copy(color = MaterialTheme.colorScheme.onSurface)
    BasicTextField(
        value = value,
        onValueChange = onValueChange,
        textStyle = textStyle,
        singleLine = singleLine,
        minLines = if (singleLine) 1 else minLines,
        keyboardOptions = KeyboardOptions(keyboardType = keyboard, capitalization = capitalization),
        interactionSource = interaction,
        cursorBrush = SolidColor(MaterialTheme.colorScheme.onSurface),
        modifier = modifier.fillMaxWidth(),
        decorationBox = { inner ->
            Row(
                Modifier.fillMaxWidth().heightIn(min = 44.dp)
                    .background(MaterialTheme.colorScheme.background, shape)
                    .border(1.dp, border, shape)
                    .padding(horizontal = Tokens.Spacing.m, vertical = 10.dp),
                verticalAlignment = if (singleLine) Alignment.CenterVertically else Alignment.Top,
                horizontalArrangement = Arrangement.spacedBy(Tokens.Spacing.s),
            ) {
                leading?.invoke()
                Box(Modifier.weight(1f)) {
                    if (value.isEmpty() && placeholder != null) {
                        Text(placeholder, style = textStyle, color = MaterialTheme.colorScheme.onSurfaceVariant, maxLines = if (singleLine) 1 else Int.MAX_VALUE)
                    }
                    inner()
                }
                trailing?.invoke()
            }
        },
    )
}

@Composable
private fun FieldNote(error: String?) {
    if (error != null) Text(error, style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.error, modifier = Modifier.semantics { contentDescription = error })
}

/** A text field that fills the width: the label above, the validation message under it. */
@Composable
fun FormField(
    label: String,
    value: String,
    onChange: (String) -> Unit,
    modifier: Modifier = Modifier,
    placeholder: String? = null,
    required: Boolean = false,
    error: String? = null,
    keyboard: KeyboardType = KeyboardType.Text,
    capitalization: KeyboardCapitalization = KeyboardCapitalization.Sentences,
    multiline: Boolean = false,
    tag: String? = null,
) {
    Column(modifier.fillMaxWidth().padding(vertical = 6.dp), verticalArrangement = Arrangement.spacedBy(6.dp)) {
        FieldLabel(label, required)
        PlatformInput(
            value = value,
            onValueChange = onChange,
            placeholder = placeholder,
            isError = error != null,
            keyboard = keyboard,
            capitalization = if (keyboard == KeyboardType.Email || keyboard == KeyboardType.Uri) KeyboardCapitalization.None else capitalization,
            singleLine = !multiline,
            minLines = if (multiline) 4 else 1,
            modifier = Modifier.tagged(tag).semantics { contentDescription = label },
        )
        FieldNote(error)
    }
}

/** A form row that shows the chosen value and opens a picker; a clear button while it has one. */
@Composable
fun SelectField(
    label: String,
    value: String?,
    onClick: () -> Unit,
    placeholder: String? = null,
    color: Color? = null,
    required: Boolean = false,
    error: String? = null,
    enabled: Boolean = true,
    onClear: (() -> Unit)? = null,
    tag: String? = null,
) {
    val shape = MaterialTheme.shapes.small
    Column(Modifier.fillMaxWidth().padding(vertical = 6.dp), verticalArrangement = Arrangement.spacedBy(6.dp)) {
        FieldLabel(label, required)
        Row(
            Modifier.fillMaxWidth().heightIn(min = 44.dp)
                .background(MaterialTheme.colorScheme.background, shape)
                .border(1.dp, if (error != null) MaterialTheme.colorScheme.error else MaterialTheme.colorScheme.outline, shape)
                .clickable(enabled = enabled, onClick = onClick)
                .padding(horizontal = Tokens.Spacing.m, vertical = 10.dp)
                .tagged(tag)
                .semantics { contentDescription = listOfNotNull(label, value).joinToString(": ") },
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.spacedBy(Tokens.Spacing.s),
        ) {
            if (color != null) Dot(color)
            Text(
                value?.takeIf { it.isNotEmpty() } ?: placeholder ?: stringResource(R.string.weldcrm_common_select),
                style = MaterialTheme.typography.bodyMedium,
                color = if (value.isNullOrEmpty()) MaterialTheme.colorScheme.onSurfaceVariant else MaterialTheme.colorScheme.onSurface,
                maxLines = 1,
                overflow = TextOverflow.Ellipsis,
                modifier = Modifier.weight(1f),
            )
            if (!value.isNullOrEmpty() && onClear != null && enabled) {
                Icon(
                    Icons.Outlined.Close,
                    contentDescription = stringResource(R.string.weldcrm_common_clear),
                    tint = MaterialTheme.colorScheme.onSurfaceVariant,
                    modifier = Modifier.size(18.dp).clickable(onClick = onClear),
                )
            } else {
                Icon(Icons.Outlined.ExpandMore, contentDescription = null, tint = MaterialTheme.colorScheme.onSurfaceVariant, modifier = Modifier.size(18.dp))
            }
        }
        FieldNote(error)
    }
}

/** A labelled switch row. */
@Composable
fun SwitchRow(label: String, checked: Boolean, onChange: (Boolean) -> Unit, tag: String? = null) {
    Row(
        Modifier.fillMaxWidth().padding(vertical = 6.dp).tagged(tag),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        Text(label, style = MaterialTheme.typography.bodyMedium, modifier = Modifier.weight(1f))
        Switch(checked = checked, onCheckedChange = onChange)
    }
}

/** A tag editor: the tags as chips (tap to remove), a field to add one. */
@OptIn(ExperimentalLayoutApi::class)
@Composable
fun TagInput(label: String, value: List<String>, placeholder: String, onChange: (List<String>) -> Unit) {
    var text by remember { mutableStateOf("") }
    val add = {
        val tag = text.trim()
        if (tag.isNotEmpty() && tag !in value) onChange(value + tag)
        text = ""
    }
    Column(Modifier.fillMaxWidth().padding(vertical = 6.dp), verticalArrangement = Arrangement.spacedBy(6.dp)) {
        FieldLabel(label)
        if (value.isNotEmpty()) {
            FlowRow(horizontalArrangement = Arrangement.spacedBy(6.dp), verticalArrangement = Arrangement.spacedBy(6.dp)) {
                val remove = stringResource(R.string.weldcrm_common_remove)
                value.forEach { tag ->
                    InputChip(
                        selected = false,
                        onClick = { onChange(value - tag) },
                        label = { Text(tag) },
                        trailingIcon = { Icon(Icons.Outlined.Close, contentDescription = "$remove $tag", modifier = Modifier.size(14.dp)) },
                    )
                }
            }
        }
        PlatformInput(
            value = text,
            onValueChange = { input ->
                if (input.endsWith(",") || input.endsWith("\n")) {
                    text = input.dropLast(1)
                    add()
                } else {
                    text = input
                }
            },
            placeholder = placeholder,
            trailing = if (text.isNotBlank()) {
                { Icon(Icons.Outlined.Add, contentDescription = label, modifier = Modifier.size(18.dp).clickable(onClick = add)) }
            } else {
                null
            },
            modifier = Modifier.semantics { contentDescription = label },
        )
    }
}

/** The search box under a list's bar. */
@Composable
fun SearchField(value: String, onChange: (String) -> Unit, placeholder: String, tag: String = "search") {
    PlatformInput(
        value = value,
        onValueChange = onChange,
        placeholder = placeholder,
        leading = { Icon(Icons.Outlined.Search, contentDescription = null, tint = MaterialTheme.colorScheme.onSurfaceVariant, modifier = Modifier.size(18.dp)) },
        trailing = if (value.isNotEmpty()) {
            { Icon(Icons.Outlined.Close, contentDescription = stringResource(R.string.weldcrm_common_clear), modifier = Modifier.size(18.dp).clickable { onChange("") }) }
        } else {
            null
        },
        modifier = Modifier.padding(horizontal = Tokens.Spacing.l, vertical = Tokens.Spacing.xs).tagged(tag).semantics { contentDescription = placeholder },
    )
}

/** One choice of a few, as chips in a row that scrolls. */
@Composable
fun <K> FilterChips(options: List<Pair<K, String>>, selected: K, onSelect: (K) -> Unit, tagPrefix: String = "filter") {
    Row(
        Modifier.fillMaxWidth().horizontalScroll(rememberScrollState()).padding(horizontal = Tokens.Spacing.l, vertical = Tokens.Spacing.xs),
        horizontalArrangement = Arrangement.spacedBy(Tokens.Spacing.s),
    ) {
        options.forEach { (key, label) ->
            FilterChip(
                selected = key == selected,
                onClick = { onSelect(key) },
                label = { Text(label) },
                modifier = Modifier.tagged("$tagPrefix-$key"),
            )
        }
    }
}

/** A record's tabs: a row that scrolls. */
@Composable
fun <K> ScrollTabs(tabs: List<Pair<K, String>>, active: K, onChange: (K) -> Unit) {
    val index = tabs.indexOfFirst { it.first == active }.coerceAtLeast(0)
    val tabInk = MaterialTheme.colorScheme.ink
    ScrollableTabRow(
        selectedTabIndex = index,
        edgePadding = Tokens.Spacing.l,
        contentColor = tabInk,
        indicator = { positions -> TabRowDefaults.SecondaryIndicator(Modifier.tabIndicatorOffset(positions[index]), color = tabInk) },
        divider = { HorizontalDivider(color = MaterialTheme.colorScheme.outlineVariant) },
    ) {
        tabs.forEachIndexed { position, (key, label) ->
            Tab(
                selected = position == index,
                onClick = { onChange(key) },
                text = { Text(label, maxLines = 1) },
                modifier = Modifier.tagged("tab-$key"),
            )
        }
    }
}

// ---------------------------------------------------------------------------
// Sheets and dialogs
// ---------------------------------------------------------------------------

/** One row of an [OptionSheet]. */
data class SheetOption(val value: String, val label: String, val color: Color? = null, val hint: String? = null)

/** A bottom sheet with a list of options (a check on the chosen ones); "None" first when [allowNone]. */
@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun OptionSheet(
    title: String,
    options: List<SheetOption>,
    selected: Set<String>,
    onSelect: (String?) -> Unit,
    onDismiss: () -> Unit,
    allowNone: Boolean = false,
) {
    ModalBottomSheet(onDismissRequest = onDismiss) {
        Text(title, style = MaterialTheme.typography.titleMedium, modifier = Modifier.padding(horizontal = Tokens.Spacing.l, vertical = Tokens.Spacing.s))
        LazyColumn(Modifier.fillMaxWidth().padding(bottom = Tokens.Spacing.l)) {
            if (allowNone) {
                item("none") { OptionRow(SheetOption("", stringResource(R.string.weldcrm_common_none)), selected.isEmpty()) { onSelect(null) } }
            }
            items(options, key = { it.value }) { option -> OptionRow(option, option.value in selected) { onSelect(option.value) } }
        }
    }
}

@Composable
private fun OptionRow(option: SheetOption, isSelected: Boolean, onClick: () -> Unit) {
    Row(
        Modifier.fillMaxWidth().clickable(onClick = onClick).padding(horizontal = Tokens.Spacing.l, vertical = Tokens.Spacing.m)
            .tagged("option-${option.value.ifEmpty { "none" }}")
            .semantics { selected = isSelected },
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(Tokens.Spacing.m),
    ) {
        if (option.color != null) Dot(option.color)
        Column(Modifier.weight(1f)) {
            Text(option.label, style = MaterialTheme.typography.bodyLarge, maxLines = 1, overflow = TextOverflow.Ellipsis)
            if (option.hint != null) Text(option.hint, style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.onSurfaceVariant, maxLines = 1)
        }
        if (isSelected) Icon(Icons.Outlined.Check, contentDescription = null)
    }
}

/** An action menu as a bottom sheet: one row per action, a destructive one in red. */
data class SheetAction(val label: String, val tag: String, val destructive: Boolean = false, val onClick: () -> Unit)

@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun ActionSheet(title: String?, actions: List<SheetAction>, onDismiss: () -> Unit) {
    ModalBottomSheet(onDismissRequest = onDismiss) {
        if (title != null) {
            Text(title, style = MaterialTheme.typography.titleMedium, maxLines = 1, overflow = TextOverflow.Ellipsis, modifier = Modifier.padding(horizontal = Tokens.Spacing.l, vertical = Tokens.Spacing.s))
        }
        Column(Modifier.fillMaxWidth().padding(bottom = Tokens.Spacing.l)) {
            actions.forEach { action ->
                Text(
                    action.label,
                    style = MaterialTheme.typography.bodyLarge,
                    color = if (action.destructive) MaterialTheme.colorScheme.error else MaterialTheme.colorScheme.onSurface,
                    modifier = Modifier.fillMaxWidth().clickable {
                        onDismiss()
                        action.onClick()
                    }.padding(horizontal = Tokens.Spacing.l, vertical = Tokens.Spacing.m).tagged(action.tag),
                )
            }
        }
    }
}

/** An "are you sure" dialog, with the platform's buttons: cancel outlined, the action filled (red when destructive). */
@Composable
fun ConfirmDialog(
    title: String,
    message: String?,
    confirm: String,
    destructive: Boolean = false,
    onConfirm: () -> Unit,
    onDismiss: () -> Unit,
) {
    AlertDialog(
        onDismissRequest = onDismiss,
        title = { Text(title, style = MaterialTheme.typography.titleMedium) },
        text = message?.let { { Text(it, style = MaterialTheme.typography.bodyMedium, color = MaterialTheme.colorScheme.onSurfaceVariant) } },
        confirmButton = {
            Button(
                onClick = onConfirm,
                colors = if (destructive) {
                    ButtonDefaults.buttonColors(containerColor = Tokens.Status.danger.current(), contentColor = Color.White)
                } else {
                    ButtonDefaults.buttonColors()
                },
                modifier = Modifier.tagged("confirm"),
            ) { Text(confirm) }
        },
        dismissButton = { OutlinedButton(onClick = onDismiss, modifier = Modifier.tagged("cancel")) { Text(stringResource(R.string.weldcrm_common_cancel)) } },
    )
}

/** A one-field dialog: a name for a new list, a new name. */
@Composable
fun TextPromptDialog(
    title: String,
    label: String,
    initial: String,
    placeholder: String?,
    confirm: String,
    onConfirm: (String) -> Unit,
    onDismiss: () -> Unit,
    extra: @Composable ColumnScope.() -> Unit = {},
) {
    var text by remember { mutableStateOf(initial) }
    AlertDialog(
        onDismissRequest = onDismiss,
        title = { Text(title, style = MaterialTheme.typography.titleMedium) },
        text = {
            Column {
                FormField(label = label, value = text, onChange = { text = it }, placeholder = placeholder, tag = "prompt-field")
                extra()
            }
        },
        confirmButton = {
            Button(onClick = { onConfirm(text.trim()) }, enabled = text.isNotBlank(), modifier = Modifier.tagged("confirm")) { Text(confirm) }
        },
        dismissButton = { OutlinedButton(onClick = onDismiss, modifier = Modifier.tagged("cancel")) { Text(stringResource(R.string.weldcrm_common_cancel)) } },
    )
}

// ---------------------------------------------------------------------------
// Rows and small parts
// ---------------------------------------------------------------------------

/** A coloured dot: a stage's, a status's. */
@Composable
fun Dot(color: Color, size: Dp = 8.dp) {
    Box(Modifier.size(size).background(color, CircleShape))
}

/** A rounded square with initials (a company), or a circle (a person). */
@Composable
fun InitialsTile(name: String, round: Boolean = false, size: Dp = 38.dp) {
    val shape = if (round) CircleShape else MaterialTheme.shapes.small
    Box(
        Modifier.size(size).background(MaterialTheme.colorScheme.surfaceContainerHighest, shape),
        contentAlignment = Alignment.Center,
    ) {
        Text(initialsOf(name), style = MaterialTheme.typography.labelLarge, color = MaterialTheme.colorScheme.onSurfaceVariant)
    }
}

/** A small tinted label: a status, a stage. */
@Composable
fun Pill(label: String, color: Color) {
    Text(
        label,
        style = MaterialTheme.typography.labelSmall,
        color = color,
        maxLines = 1,
        modifier = Modifier.background(color.copy(alpha = 0.12f), MaterialTheme.shapes.small).padding(horizontal = 8.dp, vertical = 2.dp),
    )
}

/** A list row: a leading tile, a title, a muted line under it and an amount or pill on the right; a hairline under it. */
@OptIn(ExperimentalFoundationApi::class)
@Composable
fun RecordRow(
    title: String,
    subtitle: String? = null,
    amount: String? = null,
    trailing: (@Composable () -> Unit)? = null,
    leading: (@Composable () -> Unit)? = null,
    tag: String? = null,
    divider: Boolean = true,
    onLongClick: (() -> Unit)? = null,
    onClick: (() -> Unit)? = null,
) {
    Column {
        Row(
            Modifier.fillMaxWidth()
                .let { modifier ->
                    if (onClick != null || onLongClick != null) modifier.combinedClickable(onClick = { onClick?.invoke() }, onLongClick = onLongClick) else modifier
                }
                .padding(horizontal = Tokens.Spacing.l, vertical = Tokens.Spacing.m)
                .tagged(tag)
                .semantics(mergeDescendants = true) { contentDescription = listOfNotNull(title, subtitle, amount).joinToString(", ") },
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.spacedBy(Tokens.Spacing.m),
        ) {
            leading?.invoke()
            Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(2.dp)) {
                Text(title, style = MaterialTheme.typography.titleSmall, maxLines = 1, overflow = TextOverflow.Ellipsis)
                if (!subtitle.isNullOrEmpty()) {
                    Text(subtitle, style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.onSurfaceVariant, maxLines = 1, overflow = TextOverflow.Ellipsis)
                }
            }
            if (amount != null) Text(amount, style = MaterialTheme.typography.titleSmall, maxLines = 1)
            trailing?.invoke()
        }
        if (divider) HorizontalDivider(color = MaterialTheme.colorScheme.outlineVariant)
    }
}

/** The label over a group of rows: small, medium and muted. */
@Composable
fun SectionHeader(text: String, count: Int? = null) {
    Row(
        Modifier.fillMaxWidth().background(MaterialTheme.colorScheme.surfaceContainerLow).padding(horizontal = Tokens.Spacing.l, vertical = Tokens.Spacing.s),
        horizontalArrangement = Arrangement.spacedBy(Tokens.Spacing.s),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        Text(text, style = MaterialTheme.typography.labelMedium, color = MaterialTheme.colorScheme.onSurfaceVariant)
        if (count != null) Text(count.toString(), style = MaterialTheme.typography.labelSmall, color = MaterialTheme.colorScheme.onSurfaceVariant)
    }
}

/** A label and its value, one row of a details card. */
@Composable
fun DetailRow(label: String, value: String?, onClick: (() -> Unit)? = null, tag: String? = null) {
    Row(
        Modifier.fillMaxWidth()
            .let { if (onClick != null) it.clickable(onClick = onClick) else it }
            .padding(vertical = Tokens.Spacing.s)
            .tagged(tag),
        horizontalArrangement = Arrangement.spacedBy(Tokens.Spacing.m),
    ) {
        Text(label, style = MaterialTheme.typography.bodyMedium, color = MaterialTheme.colorScheme.onSurfaceVariant, modifier = Modifier.weight(0.4f))
        Text(
            value?.takeIf { it.isNotEmpty() } ?: stringResource(R.string.weldcrm_common_dash),
            style = MaterialTheme.typography.bodyMedium,
            color = if (onClick != null && !value.isNullOrEmpty()) Tokens.Palette.link.current() else MaterialTheme.colorScheme.onSurface,
            modifier = Modifier.weight(0.6f),
        )
    }
}

/** A dashed "+ Add …" row at the top of a record's panel. */
@Composable
fun AddRow(label: String, onClick: () -> Unit, tag: String? = null) {
    Row(
        Modifier.fillMaxWidth().clickable(onClick = onClick).padding(horizontal = Tokens.Spacing.l, vertical = Tokens.Spacing.m).tagged(tag),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(Tokens.Spacing.s),
    ) {
        Icon(Icons.Outlined.Add, contentDescription = null, tint = Tokens.Palette.link.current(), modifier = Modifier.size(18.dp))
        Text(label, style = MaterialTheme.typography.bodyMedium, color = Tokens.Palette.link.current())
    }
}

/** Space at the bottom of a form. */
@Composable
fun BottomSpace() = Spacer(Modifier.size(Tokens.Spacing.xl))
