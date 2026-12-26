package com.weldsuite.weldpass.ui

import androidx.annotation.DrawableRes
import androidx.annotation.StringRes
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.text.BasicTextField
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.material3.DatePickerDefaults
import androidx.compose.material3.DatePickerDialog
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.Icon
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.material3.rememberDatePickerState
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.key
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.focus.FocusRequester
import androidx.compose.ui.focus.focusRequester
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.SolidColor
import androidx.compose.ui.res.painterResource
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.input.KeyboardCapitalization
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.text.input.PasswordVisualTransformation
import androidx.compose.ui.text.input.VisualTransformation
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import com.weldsuite.weldpass.CustomFieldKinds
import com.weldsuite.weldpass.CustomFieldProblems
import com.weldsuite.weldpass.FieldProblem
import com.weldsuite.weldpass.NewItem
import com.weldsuite.weldpass.PassForms
import com.weldsuite.weldpass.R
import org.weldsuite.api.weldpass.models.CustomField
import org.weldsuite.ui.DatePicker
import org.weldsuite.ui.DropdownMenuItem
import org.weldsuite.ui.FormAddButton
import org.weldsuite.ui.FormField
import org.weldsuite.ui.FormIconButton
import org.weldsuite.ui.TextButton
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

/** One choice in a menu, checked when it's the chosen one. */
@Composable
internal fun ChoiceItem(name: String, chosen: Boolean, onClick: () -> Unit) {
    DropdownMenuItem(
        text = { Text(name, maxLines = 1, overflow = TextOverflow.Ellipsis) },
        trailingIcon = if (chosen) ({ Icon(painterResource(R.drawable.lucide_check), null, Modifier.size(18.dp)) }) else null,
        onClick = onClick,
    )
}

/** The fields that come with the kind of item (a passport's number, an address): their names stay. */
@Composable
fun OwnFields(
    fields: List<CustomField>,
    errors: Map<String, CustomFieldProblems>,
    onUpdate: ((List<CustomField>) -> List<CustomField>) -> Unit,
) {
    fields.forEachIndexed { index, field ->
        if (field.id in NewItem.ownFieldIds) {
            key(field.id) { CustomFieldRow("form-field-$index", field, errors[field.id], edits(field.id, onUpdate)) }
        }
    }
}

/**
 * The fields the person added, for every type: then "Add field" (up to 50),
 * which asks for the kind first. [onUpdate] gets a change to apply to the
 * current list, so two quick edits never undo each other.
 */
@Composable
fun CustomFieldsEditor(
    fields: List<CustomField>,
    errors: Map<String, CustomFieldProblems>,
    onUpdate: ((List<CustomField>) -> List<CustomField>) -> Unit,
) {
    val places = fields.indices.filter { fields[it].id !in NewItem.ownFieldIds }
    places.forEachIndexed { position, index ->
        val field = fields[index]
        key(field.id) {
            // Past the kind's own fields, which are shown elsewhere.
            fun move(to: Int?): (() -> Unit)? = to?.let { target ->
                { onUpdate { list -> PassForms.moveCustomField(list, list.indexOfFirst { it.id == field.id }, target - index) } }
            }
            CustomFieldRow(
                "form-field-$index",
                field,
                errors[field.id],
                edits(field.id, onUpdate),
                CustomFieldOptions(
                    moveUp = move(places.getOrNull(position - 1)),
                    moveDown = move(places.getOrNull(position + 1)),
                    remove = { onUpdate { list -> list.filterNot { it.id == field.id } } },
                ),
            )
        }
    }
    if (fields.size >= PassForms.MAX_CUSTOM_FIELDS) {
        FieldHint(stringResource(R.string.weldpass_custom_fields_limit))
    } else {
        AddFieldButton { kind -> onUpdate { PassForms.addCustomField(it, kind) } }
    }
}

/** Changes the field [id] in the current list. */
private fun edits(id: String, onUpdate: ((List<CustomField>) -> List<CustomField>) -> Unit): ((CustomField) -> CustomField) -> Unit =
    { change -> onUpdate { list -> list.map { if (it.id == id) change(it) else it } } }

@Composable
private fun AddFieldButton(onAdd: (kind: String) -> Unit) {
    var open by remember { mutableStateOf(false) }
    Box {
        FormAddButton(stringResource(R.string.weldpass_custom_fields_add), "form-add-field") { open = true }
        FormMenu(open, { open = false }) {
            CustomFieldKinds.all.forEach { kind ->
                ChoiceItem(stringResource(customFieldKindLabel(kind)), chosen = false) {
                    open = false
                    onAdd(kind)
                }
            }
        }
    }
}

/** What the menu of a field the person added can do; moving is null at either end. */
private class CustomFieldOptions(val moveUp: (() -> Unit)?, val moveDown: (() -> Unit)?, val remove: () -> Unit)

/**
 * One custom field, edited as its kind asks (a hidden one as a password with
 * show and Generate, and its line breaks, so a private key pastes whole; a
 * date typed as YYYY-MM-DD or picked from the calendar). A field the person
 * added has its name typed over its value, and [options]: a menu with its
 * kind, moving it and removing it.
 */
@Composable
private fun CustomFieldRow(
    tag: String,
    field: CustomField,
    problems: CustomFieldProblems?,
    onEdit: ((CustomField) -> CustomField) -> Unit,
    options: CustomFieldOptions? = null,
) {
    val kind = CustomFieldKinds.shownAs(field.kind)
    val hidden = kind == CustomFieldKinds.HIDDEN
    val valueLabel = stringResource(R.string.weldpass_custom_fields_value)
    var shown by remember { mutableStateOf(false) }
    var generating by remember { mutableStateOf(false) }
    val setValue: (String) -> Unit = { text -> onEdit { it.copy(value = text.take(PassForms.MAX_CUSTOM_FIELD_VALUE)) } }
    FormField(
        label = field.label.ifBlank { valueLabel },
        value = field.value,
        onValueChange = setValue,
        tag = "$tag-value",
        placeholder = when {
            kind == CustomFieldKinds.DATE -> stringResource(R.string.weldpass_custom_fields_date_placeholder)
            options != null -> valueLabel
            else -> ""
        },
        error = (problems?.label ?: problems?.value)?.let { stringResource(problemMessage(it)) },
        singleLine = !hidden && kind != CustomFieldKinds.MULTILINE,
        minLines = if (kind == CustomFieldKinds.MULTILINE) 2 else 1,
        monospace = hidden || kind == CustomFieldKinds.DATE,
        visualTransformation = if (hidden && !shown) PasswordVisualTransformation() else VisualTransformation.None,
        keyboardOptions = when (kind) {
            CustomFieldKinds.HIDDEN -> typed(KeyboardType.Password)
            CustomFieldKinds.URL -> typed(KeyboardType.Uri)
            CustomFieldKinds.EMAIL -> typed(KeyboardType.Email)
            CustomFieldKinds.PHONE -> typed(KeyboardType.Phone)
            CustomFieldKinds.DATE -> typed(KeyboardType.Ascii)
            else -> KeyboardOptions(capitalization = KeyboardCapitalization.Sentences)
        },
        heading = options?.let {
            { FieldName(field.label, "$tag-label") { text -> onEdit { it.copy(label = text.take(PassForms.MAX_CUSTOM_FIELD_LABEL)) } } }
        },
        trailing = {
            if (hidden) {
                ShowButton(shown, "$tag-toggle") { shown = !shown }
                FormIconButton(
                    R.drawable.lucide_rotate_ccw_key,
                    stringResource(R.string.weldpass_form_generate),
                    { generating = true },
                    Modifier.tagged("$tag-generate"),
                )
            }
            if (kind == CustomFieldKinds.DATE) DateButton(field.value, setValue)
            if (options != null) CustomFieldMenu(options, field.kind, tag) { picked -> onEdit { it.copy(kind = picked) } }
        },
    )
    if (generating) {
        GeneratorSheet(
            onDismiss = { generating = false },
            onUse = { generated ->
                setValue(generated)
                shown = true
            },
        )
    }
}

/** The name of a field the person added, typed where the other boxes have theirs. One just added has none yet: that is typed first. */
@Composable
private fun FieldName(name: String, tag: String, onChange: (String) -> Unit) {
    val focus = remember { FocusRequester() }
    val colors = MaterialTheme.colorScheme
    val description = stringResource(R.string.weldpass_custom_fields_label_placeholder)
    val style = MaterialTheme.typography.bodyMedium.copy(fontSize = 13.sp, lineHeight = 18.sp, color = colors.onSurfaceVariant)
    LaunchedEffect(Unit) { if (name.isEmpty()) focus.requestFocus() }
    BasicTextField(
        name,
        onChange,
        Modifier.fillMaxWidth().focusRequester(focus).semantics { contentDescription = description }.tagged(tag),
        textStyle = style,
        singleLine = true,
        keyboardOptions = KeyboardOptions(capitalization = KeyboardCapitalization.Sentences),
        cursorBrush = SolidColor(colors.onSurface),
        decorationBox = { inner ->
            Box {
                if (name.isEmpty()) Text(description, style = style, color = colors.onSurfaceVariant.copy(alpha = 0.7f), maxLines = 1)
                inner()
            }
        },
    )
}

/** A custom field's ⋮: its kind (a list of its own), move it up or down, remove it. */
@Composable
private fun CustomFieldMenu(options: CustomFieldOptions, kind: String, tag: String, onKind: (String) -> Unit) {
    var open by remember { mutableStateOf(false) }
    var kinds by remember { mutableStateOf(false) }

    @Composable
    fun entry(@StringRes label: Int, @DrawableRes icon: Int, name: String, color: Color = MaterialTheme.colorScheme.onSurface, action: () -> Unit) {
        DropdownMenuItem(
            text = { Text(stringResource(label), color = color) },
            onClick = {
                open = false
                action()
            },
            leadingIcon = { Icon(painterResource(icon), contentDescription = null, tint = color, modifier = Modifier.size(20.dp)) },
            modifier = Modifier.tagged("$tag-$name"),
        )
    }

    Box {
        FormIconButton(
            R.drawable.lucide_ellipsis_vertical,
            stringResource(R.string.weldpass_item_more_actions),
            { open = true },
            Modifier.tagged("$tag-actions"),
        )
        FormMenu(open, { open = false }) {
            DropdownMenuItem(
                text = { Text(stringResource(R.string.weldpass_custom_fields_kind)) },
                trailingIcon = { Text(stringResource(customFieldKindLabel(kind)), color = MaterialTheme.colorScheme.onSurfaceVariant) },
                onClick = {
                    open = false
                    kinds = true
                },
                modifier = Modifier.tagged("$tag-kind"),
            )
            options.moveUp?.let { entry(R.string.weldpass_custom_fields_move_up, R.drawable.lucide_arrow_up, "up", action = it) }
            options.moveDown?.let { entry(R.string.weldpass_custom_fields_move_down, R.drawable.lucide_arrow_down, "down", action = it) }
            HorizontalDivider(color = MaterialTheme.colorScheme.outlineVariant)
            entry(R.string.weldpass_custom_fields_remove, R.drawable.lucide_trash_2, "remove", Tokens.Status.danger.current(), options.remove)
        }
        FormMenu(kinds, { kinds = false }) {
            // A kind this build doesn't know shows as text, and is kept until another one is picked.
            CustomFieldKinds.all.forEach { option ->
                ChoiceItem(stringResource(customFieldKindLabel(option)), chosen = option == CustomFieldKinds.shownAs(kind)) {
                    kinds = false
                    onKind(option)
                }
            }
        }
    }
}

/** The calendar beside a typed date. */
@OptIn(ExperimentalMaterial3Api::class)
@Composable
private fun DateButton(value: String, onValue: (String) -> Unit) {
    var picking by remember { mutableStateOf(false) }
    FormIconButton(R.drawable.lucide_calendar, stringResource(R.string.weldpass_custom_fields_kinds_date), onClick = { picking = true })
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
