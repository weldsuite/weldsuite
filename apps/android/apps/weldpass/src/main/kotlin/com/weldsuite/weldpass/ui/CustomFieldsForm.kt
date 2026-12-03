package com.weldsuite.weldpass.ui

import androidx.annotation.StringRes
import androidx.compose.foundation.border
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.Add
import androidx.compose.material.icons.outlined.ArrowDownward
import androidx.compose.material.icons.outlined.ArrowUpward
import androidx.compose.material.icons.outlined.AutoFixHigh
import androidx.compose.material.icons.outlined.CalendarMonth
import androidx.compose.material.icons.outlined.Delete
import androidx.compose.material.icons.outlined.KeyboardArrowDown
import androidx.compose.material.icons.outlined.Visibility
import androidx.compose.material.icons.outlined.VisibilityOff
import androidx.compose.material3.DatePicker
import androidx.compose.material3.DatePickerDefaults
import androidx.compose.material3.DatePickerDialog
import androidx.compose.material3.DropdownMenuItem
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.ExposedDropdownMenuBox
import androidx.compose.material3.Icon
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.MenuAnchorType
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.material3.rememberDatePickerState
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.key
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.input.KeyboardCapitalization
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.text.input.PasswordVisualTransformation
import androidx.compose.ui.text.input.VisualTransformation
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import com.weldsuite.weldpass.CustomFieldKinds
import com.weldsuite.weldpass.CustomFieldProblems
import com.weldsuite.weldpass.FieldProblem
import com.weldsuite.weldpass.PassForms
import com.weldsuite.weldpass.R
import com.weldsuite.weldpass.TemplateChoice
import org.weldsuite.api.weldpass.models.CustomField
import org.weldsuite.ui.OutlinedButton
import org.weldsuite.ui.Tokens
import org.weldsuite.ui.tagged

/** A custom field kind's name, in the kind picker. A kind this build doesn't know is shown as text. */
@StringRes
fun customFieldKindLabel(kind: String): Int = when (CustomFieldKinds.shownAs(kind)) {
    CustomFieldKinds.MULTILINE -> R.string.weldpass_custom_fields_kinds_multiline
    CustomFieldKinds.HIDDEN -> R.string.weldpass_custom_fields_kinds_hidden
    CustomFieldKinds.URL -> R.string.weldpass_custom_fields_kinds_url
    CustomFieldKinds.EMAIL -> R.string.weldpass_custom_fields_kinds_email
    CustomFieldKinds.PHONE -> R.string.weldpass_custom_fields_kinds_phone
    CustomFieldKinds.DATE -> R.string.weldpass_custom_fields_kinds_date
    else -> R.string.weldpass_custom_fields_kinds_text
}

@StringRes
private fun problemMessage(problem: FieldProblem): Int = when (problem) {
    FieldProblem.LABEL_REQUIRED -> R.string.weldpass_custom_fields_label_required
    FieldProblem.DATE_INVALID -> R.string.weldpass_custom_fields_date_invalid
    // The inputs stop at the limits, so only a field saved elsewhere gets here.
    FieldProblem.LABEL_TOO_LONG, FieldProblem.VALUE_TOO_LONG -> R.string.weldpass_errors_generic
}

/**
 * The template a new item starts from, as the platform's select: "No
 * template", then the built-in templates and the workspace's own, each
 * under its heading.
 */
@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun TemplateSelect(templates: List<TemplateChoice>, selectedId: String?, onSelect: (TemplateChoice?) -> Unit) {
    var open by remember { mutableStateOf(false) }
    val selected = templates.firstOrNull { it.id == selectedId }
    val builtIn = templates.filter { it.builtIn }
    val workspace = templates.filterNot { it.builtIn }
    val pick: (TemplateChoice?) -> Unit = { choice ->
        onSelect(choice)
        open = false
    }
    ExposedDropdownMenuBox(expanded = open, onExpandedChange = { open = it }) {
        SelectAnchor(
            text = selected?.name ?: stringResource(R.string.weldpass_templates_blank),
            modifier = Modifier.menuAnchor(MenuAnchorType.PrimaryNotEditable).tagged("form-template"),
            leading = selected?.let { choice -> { TypeIcon(choice.type, size = 16.dp) } },
        )
        ExposedDropdownMenu(expanded = open, onDismissRequest = { open = false }) {
            DropdownMenuItem(
                text = { Text(stringResource(R.string.weldpass_templates_blank), style = MaterialTheme.typography.bodyMedium) },
                onClick = { pick(null) },
            )
            if (builtIn.isNotEmpty()) MenuHeading(stringResource(R.string.weldpass_templates_built_in))
            builtIn.forEach { choice -> TemplateMenuItem(choice) { pick(choice) } }
            if (workspace.isNotEmpty()) MenuHeading(stringResource(R.string.weldpass_templates_workspace))
            workspace.forEach { choice -> TemplateMenuItem(choice) { pick(choice) } }
        }
    }
}

@Composable
private fun TemplateMenuItem(choice: TemplateChoice, onClick: () -> Unit) {
    DropdownMenuItem(
        text = { Text(choice.name, style = MaterialTheme.typography.bodyMedium, maxLines = 1, overflow = TextOverflow.Ellipsis) },
        leadingIcon = { TypeIcon(choice.type, size = 16.dp) },
        onClick = onClick,
    )
}

/** A group's heading in a menu: small, muted, not a choice. */
@Composable
private fun MenuHeading(text: String) {
    Text(
        text,
        style = MaterialTheme.typography.labelMedium,
        color = MaterialTheme.colorScheme.onSurfaceVariant,
        modifier = Modifier
            .padding(horizontal = Tokens.Spacing.l, vertical = Tokens.Spacing.s)
            .semantics { heading() },
    )
}

/** A select's closed state, as the vault select draws it: the choice and a chevron in a bordered box. */
@Composable
private fun SelectAnchor(text: String, modifier: Modifier, leading: (@Composable () -> Unit)? = null) {
    Row(
        modifier
            .fillMaxWidth()
            .heightIn(min = 40.dp)
            .border(1.dp, MaterialTheme.colorScheme.outline, MaterialTheme.shapes.small)
            .padding(horizontal = Tokens.Spacing.m),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(Tokens.Spacing.s),
    ) {
        leading?.invoke()
        Text(
            text,
            style = MaterialTheme.typography.bodyMedium,
            maxLines = 1,
            overflow = TextOverflow.Ellipsis,
            modifier = Modifier.weight(1f),
        )
        Icon(
            Icons.Outlined.KeyboardArrowDown,
            contentDescription = null,
            tint = MaterialTheme.colorScheme.onSurfaceVariant,
            modifier = Modifier.size(18.dp),
        )
    }
}

/**
 * The item's custom fields, for every type: one block per field with its
 * label, kind and value, moved up or down or removed there, and "Add field"
 * under them, up to 50. [onUpdate] gets a change to apply to the current
 * list, so two quick edits never undo each other.
 */
@Composable
fun CustomFieldsEditor(
    fields: List<CustomField>,
    errors: Map<String, CustomFieldProblems>,
    onUpdate: ((List<CustomField>) -> List<CustomField>) -> Unit,
) {
    var shown by remember { mutableStateOf(emptySet<String>()) }
    var generatingFor by remember { mutableStateOf<String?>(null) }
    val full = fields.size >= PassForms.MAX_CUSTOM_FIELDS

    Column(Modifier.fillMaxWidth(), verticalArrangement = Arrangement.spacedBy(Tokens.Spacing.m)) {
        FieldLabel(stringResource(R.string.weldpass_custom_fields_title))
        fields.forEachIndexed { index, field ->
            key(field.id) {
                val id = field.id
                val edit: ((CustomField) -> CustomField) -> Unit = { change ->
                    onUpdate { list -> list.map { if (it.id == id) change(it) else it } }
                }
                CustomFieldBlock(
                    index = index,
                    count = fields.size,
                    field = field,
                    problems = errors[id],
                    shown = id in shown,
                    generating = generatingFor == id,
                    onToggleShown = { shown = if (id in shown) shown - id else shown + id },
                    onToggleGenerate = { generatingFor = if (generatingFor == id) null else id },
                    onGenerated = { generated ->
                        edit { it.copy(value = generated) }
                        shown = shown + id
                        generatingFor = null
                    },
                    onEdit = edit,
                    onMove = { offset -> onUpdate { list -> PassForms.moveCustomField(list, list.indexOfFirst { it.id == id }, offset) } },
                    onRemove = { onUpdate { list -> list.filterNot { it.id == id } } },
                )
            }
        }
        OutlinedButton(
            onClick = { onUpdate { PassForms.addCustomField(it) } },
            enabled = !full,
            contentPadding = PaddingValues(horizontal = Tokens.Spacing.m),
            modifier = Modifier.heightIn(min = 40.dp).tagged("form-add-field"),
        ) {
            Icon(Icons.Filled.Add, contentDescription = null, modifier = Modifier.size(16.dp))
            Text(stringResource(R.string.weldpass_custom_fields_add), modifier = Modifier.padding(start = 6.dp))
        }
        if (full) FieldHint(stringResource(R.string.weldpass_custom_fields_limit))
    }
}

/** One custom field in the form: its label, then its kind with the move and remove buttons, then its value. */
@Composable
private fun CustomFieldBlock(
    index: Int,
    count: Int,
    field: CustomField,
    problems: CustomFieldProblems?,
    shown: Boolean,
    generating: Boolean,
    onToggleShown: () -> Unit,
    onToggleGenerate: () -> Unit,
    onGenerated: (String) -> Unit,
    onEdit: ((CustomField) -> CustomField) -> Unit,
    onMove: (Int) -> Unit,
    onRemove: () -> Unit,
) {
    val tag = "form-field-$index"
    Column(
        Modifier
            .fillMaxWidth()
            .border(1.dp, MaterialTheme.colorScheme.outlineVariant, MaterialTheme.shapes.small)
            .padding(Tokens.Spacing.m),
        verticalArrangement = Arrangement.spacedBy(Tokens.Spacing.s),
    ) {
        LabeledField(
            stringResource(R.string.weldpass_custom_fields_label),
            error = problems?.label?.let { stringResource(problemMessage(it)) },
        ) {
            PlatformTextField(
                field.label,
                { text -> onEdit { it.copy(label = text.take(PassForms.MAX_CUSTOM_FIELD_LABEL)) } },
                placeholder = stringResource(R.string.weldpass_custom_fields_label_placeholder),
                isError = problems?.label != null,
                keyboardOptions = KeyboardOptions(capitalization = KeyboardCapitalization.Sentences),
                modifier = Modifier.tagged("$tag-label"),
            )
        }
        Row(verticalAlignment = Alignment.Bottom, horizontalArrangement = Arrangement.spacedBy(Tokens.Spacing.xs)) {
            LabeledField(stringResource(R.string.weldpass_custom_fields_kind), Modifier.weight(1f)) {
                KindSelect(
                    kind = field.kind,
                    onSelect = { picked -> onEdit { it.copy(kind = picked) } },
                    modifier = Modifier.fillMaxWidth(),
                    tag = "$tag-kind",
                )
            }
            // The select is 40 high; the buttons sit in a row of that height, level with it.
            Row(Modifier.heightIn(min = 40.dp), verticalAlignment = Alignment.CenterVertically) {
                CustomFieldMoveButtons(index, count, tag, onMove, onRemove)
            }
        }
        LabeledField(
            stringResource(R.string.weldpass_custom_fields_value),
            error = problems?.value?.let { stringResource(problemMessage(it)) },
        ) {
            CustomFieldValueInput(
                kind = CustomFieldKinds.shownAs(field.kind),
                value = field.value,
                tag = "$tag-value",
                isError = problems?.value != null,
                shown = shown,
                onToggleShown = onToggleShown,
                onToggleGenerate = onToggleGenerate,
                onValue = { text -> onEdit { it.copy(value = text.take(PassForms.MAX_CUSTOM_FIELD_VALUE)) } },
            )
        }
        if (generating) GeneratorPanel(onUse = onGenerated, onCancel = onToggleGenerate)
    }
}

/** Move a field up or down, or remove it: icon buttons, the first and last moves turned off at the ends. */
@Composable
private fun CustomFieldMoveButtons(index: Int, count: Int, tag: String, onMove: (Int) -> Unit, onRemove: () -> Unit) {
    FieldIconButton(
        Icons.Outlined.ArrowUpward,
        stringResource(R.string.weldpass_custom_fields_move_up),
        onClick = { onMove(-1) },
        enabled = index > 0,
        modifier = Modifier.tagged("$tag-up"),
    )
    FieldIconButton(
        Icons.Outlined.ArrowDownward,
        stringResource(R.string.weldpass_custom_fields_move_down),
        onClick = { onMove(1) },
        enabled = index < count - 1,
        modifier = Modifier.tagged("$tag-down"),
    )
    FieldIconButton(
        Icons.Outlined.Delete,
        stringResource(R.string.weldpass_custom_fields_remove),
        onClick = onRemove,
        modifier = Modifier.tagged("$tag-remove"),
    )
}

/**
 * The kind, as a select of the seven. A kind this build doesn't know shows
 * as text, and is kept as it is until another one is picked.
 */
@OptIn(ExperimentalMaterial3Api::class)
@Composable
private fun KindSelect(kind: String, onSelect: (String) -> Unit, modifier: Modifier, tag: String) {
    var open by remember { mutableStateOf(false) }
    ExposedDropdownMenuBox(expanded = open, onExpandedChange = { open = it }, modifier = modifier) {
        SelectAnchor(
            text = stringResource(customFieldKindLabel(kind)),
            modifier = Modifier.menuAnchor(MenuAnchorType.PrimaryNotEditable).tagged(tag),
        )
        ExposedDropdownMenu(expanded = open, onDismissRequest = { open = false }) {
            CustomFieldKinds.all.forEach { option ->
                DropdownMenuItem(
                    text = { Text(stringResource(customFieldKindLabel(option)), style = MaterialTheme.typography.bodyMedium) },
                    onClick = {
                        onSelect(option)
                        open = false
                    },
                )
            }
        }
    }
}

/**
 * A custom field's value, edited as its kind asks: a hidden one as a
 * password with show and Generate (and its line breaks, so a private key
 * pastes whole), several lines, a link, an email address or a phone number
 * on the matching keyboard, or a date from the date picker (or typed as
 * YYYY-MM-DD).
 */
@Composable
private fun CustomFieldValueInput(
    kind: String,
    value: String,
    tag: String,
    isError: Boolean,
    shown: Boolean,
    onToggleShown: () -> Unit,
    onToggleGenerate: () -> Unit,
    onValue: (String) -> Unit,
) {
    fun typed(type: KeyboardType) = KeyboardOptions(
        capitalization = KeyboardCapitalization.None,
        autoCorrectEnabled = false,
        keyboardType = type,
    )
    when (kind) {
        CustomFieldKinds.HIDDEN -> Row(horizontalArrangement = Arrangement.spacedBy(Tokens.Spacing.s)) {
            PlatformTextField(
                value,
                onValue,
                singleLine = false,
                monospace = true,
                isError = isError,
                visualTransformation = if (shown) VisualTransformation.None else PasswordVisualTransformation(),
                keyboardOptions = typed(KeyboardType.Password),
                modifier = Modifier.weight(1f).tagged(tag),
            )
            OutlinedButton(
                onClick = onToggleShown,
                contentPadding = PaddingValues(0.dp),
                modifier = Modifier.size(40.dp),
            ) {
                Icon(
                    if (shown) Icons.Outlined.VisibilityOff else Icons.Outlined.Visibility,
                    contentDescription = stringResource(if (shown) R.string.weldpass_item_hide else R.string.weldpass_item_show),
                    modifier = Modifier.size(18.dp),
                )
            }
            OutlinedButton(
                onClick = onToggleGenerate,
                contentPadding = PaddingValues(horizontal = Tokens.Spacing.m),
                modifier = Modifier.heightIn(min = 40.dp),
            ) {
                Icon(Icons.Outlined.AutoFixHigh, contentDescription = null, modifier = Modifier.size(16.dp))
                Text(stringResource(R.string.weldpass_form_generate), modifier = Modifier.padding(start = 6.dp))
            }
        }
        CustomFieldKinds.MULTILINE -> PlatformTextField(
            value,
            onValue,
            singleLine = false,
            minLines = 3,
            isError = isError,
            modifier = Modifier.tagged(tag),
        )
        CustomFieldKinds.URL, CustomFieldKinds.EMAIL, CustomFieldKinds.PHONE -> PlatformTextField(
            value,
            onValue,
            isError = isError,
            keyboardOptions = typed(
                when (kind) {
                    CustomFieldKinds.URL -> KeyboardType.Uri
                    CustomFieldKinds.EMAIL -> KeyboardType.Email
                    else -> KeyboardType.Phone
                },
            ),
            modifier = Modifier.tagged(tag),
        )
        CustomFieldKinds.DATE -> DateValueInput(value, onValue, isError, Modifier.tagged(tag))
        else -> PlatformTextField(value, onValue, isError = isError, modifier = Modifier.tagged(tag))
    }
}

/** A date field: YYYY-MM-DD typed, or picked from the date picker behind the calendar button. */
@OptIn(ExperimentalMaterial3Api::class)
@Composable
private fun DateValueInput(value: String, onValue: (String) -> Unit, isError: Boolean, modifier: Modifier) {
    var picking by remember { mutableStateOf(false) }
    val dateLabel = stringResource(R.string.weldpass_custom_fields_kinds_date)
    PlatformTextField(
        value,
        onValue,
        placeholder = stringResource(R.string.weldpass_custom_fields_date_placeholder),
        monospace = true,
        isError = isError,
        keyboardOptions = KeyboardOptions(autoCorrectEnabled = false, keyboardType = KeyboardType.Ascii),
        modifier = modifier,
        trailing = { FieldIconButton(Icons.Outlined.CalendarMonth, dateLabel, onClick = { picking = true }) },
    )
    if (picking) {
        // The picker only knows its own years; a date outside them opens on today.
        val initial = PassForms.fieldDateMillis(value)
            ?.takeIf { value.take(4).toIntOrNull() in DatePickerDefaults.YearRange }
        val state = rememberDatePickerState(initialSelectedDateMillis = initial)
        DatePickerDialog(
            onDismissRequest = { picking = false },
            confirmButton = {
                TextButton(
                    onClick = {
                        state.selectedDateMillis?.let { onValue(PassForms.fieldDateOf(it)) }
                        picking = false
                    },
                ) { Text(stringResource(R.string.weldpass_common_done)) }
            },
            dismissButton = {
                TextButton(onClick = { picking = false }) {
                    Text(stringResource(R.string.weldpass_common_cancel), color = MaterialTheme.colorScheme.onSurface)
                }
            },
        ) {
            DatePicker(state = state)
        }
    }
}
