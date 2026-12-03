package com.weldsuite.weldcrm.ui

import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.Star
import androidx.compose.material.icons.outlined.StarOutline
import androidx.compose.material3.Icon
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.unit.dp
import com.weldsuite.weldcrm.CrmLogic
import com.weldsuite.weldcrm.CrmRepository
import com.weldsuite.weldcrm.CustomFieldDefinition
import com.weldsuite.weldcrm.CustomFieldValues
import com.weldsuite.weldcrm.Member
import com.weldsuite.weldcrm.R
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonNull
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.booleanOrNull
import kotlinx.serialization.json.contentOrNull
import kotlinx.serialization.json.doubleOrNull

/** A custom field's value as the platform shows it, "—" when empty. */
@Composable
fun customValueText(def: CustomFieldDefinition, value: JsonElement?, members: List<Member>?): String =
    CrmLogic.formatCustomValue(
        def = def,
        value = value,
        yes = stringResource(R.string.weldcrm_common_yes),
        no = stringResource(R.string.weldcrm_common_no),
        formatDay = ::dayText,
        memberName = { id -> members?.firstOrNull { it.userId == id }?.name },
    ).ifEmpty { stringResource(R.string.weldcrm_common_dash) }

/** The workspace's custom fields on a record, read-only: one row each, in the definitions' order. */
@Composable
fun CustomFieldsView(defs: List<CustomFieldDefinition>, values: CustomFieldValues, members: List<Member>?) {
    defs.forEach { def -> DetailRow(def.name, customValueText(def, values[def.slug], members), tag = "custom-${def.slug}") }
}

/**
 * The edits of a record's custom fields: [values] holds the chosen values
 * (selects, switches, stars, members), [drafts] the text of text-like
 * fields, so half-typed input survives.
 */
class CustomFieldEdits(defs: List<CustomFieldDefinition>, stored: CustomFieldValues) {
    /** The text each text-like field started with, to tell an edit from an untouched field. */
    private val initialDrafts = defs.filter { it.fieldType in CrmLogic.TEXT_FIELD_TYPES }.associate { it.slug to CrmLogic.customValueToInput(it, stored[it.slug]) }
    var values by mutableStateOf<Map<String, JsonElement>>(emptyMap())
    var drafts by mutableStateOf(initialDrafts)
    var errors by mutableStateOf<Set<String>>(emptySet())

    /**
     * The whole map to send (stored values with the edits on top, empty ones
     * dropped), or null when a text field doesn't parse; [errors] then names it.
     * Only text fields whose text changed are parsed, so an untouched field
     * keeps its stored value as it is.
     */
    fun result(defs: List<CustomFieldDefinition>, stored: CustomFieldValues): CustomFieldValues? {
        val parsed = mutableMapOf<String, JsonElement>()
        val invalid = mutableSetOf<String>()
        for (def in defs) {
            if (def.fieldType !in CrmLogic.TEXT_FIELD_TYPES) continue
            val draft = drafts[def.slug].orEmpty()
            if (draft == initialDrafts[def.slug].orEmpty()) continue
            val value = CrmLogic.customInputToValue(def, draft)
            if (value == null) invalid += def.slug else parsed[def.slug] = CrmLogic.customEditedValue(def, stored[def.slug], value)
        }
        errors = invalid
        if (invalid.isNotEmpty()) return null
        return CrmLogic.mergeCustomValues(stored, values + parsed)
    }
}

@Composable
fun rememberCustomFieldEdits(defs: List<CustomFieldDefinition>, stored: CustomFieldValues): CustomFieldEdits =
    remember(defs, stored) { CustomFieldEdits(defs, stored) }

/** One input per custom field, chosen by its type; file and record fields stay read-only. */
@Composable
fun CustomFieldsEdit(repository: CrmRepository, defs: List<CustomFieldDefinition>, stored: CustomFieldValues, edits: CustomFieldEdits, members: List<Member>?) {
    var open by remember { mutableStateOf<CustomFieldDefinition?>(null) }
    val current = { def: CustomFieldDefinition -> edits.values[def.slug] ?: stored[def.slug] }
    val set = { def: CustomFieldDefinition, value: JsonElement -> edits.values = edits.values + (def.slug to value) }
    val invalid = stringResource(R.string.weldcrm_validation_invalid_value)
    Column(Modifier.fillMaxWidth()) {
        defs.forEach { def ->
            val value = current(def)
            when {
                def.fieldType in CrmLogic.READ_ONLY_FIELD_TYPES -> DetailRow(def.name, customValueText(def, value, members))
                def.fieldType in CrmLogic.TEXT_FIELD_TYPES -> FormField(
                    label = def.name,
                    value = edits.drafts[def.slug].orEmpty(),
                    onChange = { edits.drafts = edits.drafts + (def.slug to it) },
                    required = def.required,
                    placeholder = if (def.fieldType == "date") stringResource(R.string.weldcrm_tasks_due_date_placeholder) else null,
                    error = if (def.slug in edits.errors) invalid else null,
                    keyboard = when (def.fieldType) {
                        "number", "currency" -> KeyboardType.Decimal
                        "email" -> KeyboardType.Email
                        "phone" -> KeyboardType.Phone
                        "url" -> KeyboardType.Uri
                        else -> KeyboardType.Text
                    },
                    multiline = def.fieldType == "textarea",
                    tag = "custom-${def.slug}",
                )
                def.fieldType == "boolean" -> SwitchRow(
                    label = def.name,
                    checked = (value as? JsonPrimitive)?.let { it.booleanOrNull == true || it.contentOrNull == "true" } == true,
                    onChange = { set(def, JsonPrimitive(it)) },
                    tag = "custom-${def.slug}",
                )
                def.fieldType == "rating" -> {
                    val stars = ((value as? JsonPrimitive)?.doubleOrNull ?: 0.0).toInt()
                    Column(Modifier.fillMaxWidth().padding(vertical = 6.dp), verticalArrangement = Arrangement.spacedBy(6.dp)) {
                        FieldLabel(def.name, def.required)
                        Row(horizontalArrangement = Arrangement.spacedBy(4.dp)) {
                            (1..5).forEach { n ->
                                Icon(
                                    if (n <= stars) Icons.Filled.Star else Icons.Outlined.StarOutline,
                                    contentDescription = null,
                                    tint = Color(0xFFF59E0B),
                                    modifier = Modifier.size(28.dp)
                                        .semantics { contentDescription = "${def.name} $n" }
                                        .clickable { set(def, if (stars == n) JsonNull else JsonPrimitive(n)) },
                                )
                            }
                        }
                    }
                }
                else -> SelectField(
                    label = def.name,
                    value = CrmLogic.formatCustomValue(def, value, stringResource(R.string.weldcrm_common_yes), stringResource(R.string.weldcrm_common_no), ::dayText) { id ->
                        members?.firstOrNull { it.userId == id }?.name
                    }.ifEmpty { null },
                    required = def.required,
                    onClick = { open = def },
                    onClear = { set(def, JsonNull) },
                    tag = "custom-${def.slug}",
                )
            }
        }
    }
    val sheet = open ?: return
    when (sheet.fieldType) {
        "single_select", "multi_select" -> {
            val value = current(sheet)
            val chosen: Set<String> = when (value) {
                is JsonArray -> value.mapNotNull { (it as? JsonPrimitive)?.contentOrNull }.toSet()
                is JsonPrimitive -> setOfNotNull(value.contentOrNull)
                else -> emptySet()
            }
            OptionSheet(
                title = sheet.name,
                options = sheet.options.map { SheetOption(it.value, it.label, it.color?.let { color -> hexColor(color) }) },
                selected = chosen,
                onSelect = { picked ->
                    if (sheet.fieldType == "single_select") {
                        set(sheet, picked?.let(::JsonPrimitive) ?: JsonNull)
                        open = null
                    } else if (picked != null) {
                        val next = if (picked in chosen) chosen - picked else chosen + picked
                        set(sheet, JsonArray(next.map(::JsonPrimitive)))
                    }
                },
                onDismiss = { open = null },
            )
        }
        "user_ref" -> MemberPickerSheet(
            repository = repository,
            title = sheet.name,
            selected = setOfNotNull((current(sheet) as? JsonPrimitive)?.contentOrNull),
            multiple = false,
            onDone = { ids -> set(sheet, ids.firstOrNull()?.let(::JsonPrimitive) ?: JsonNull) },
            onDismiss = { open = null },
        )
        else -> open = null
    }
}
