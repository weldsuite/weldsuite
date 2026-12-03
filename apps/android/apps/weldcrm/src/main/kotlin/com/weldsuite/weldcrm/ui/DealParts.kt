package com.weldsuite.weldcrm.ui

import androidx.compose.foundation.ExperimentalFoundationApi
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.combinedClickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ExperimentalLayoutApi
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.FilterChip
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.produceState
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import com.weldsuite.weldcrm.Activity
import com.weldsuite.weldcrm.Change
import com.weldsuite.weldcrm.CrmLogic
import com.weldsuite.weldcrm.CrmRepository
import com.weldsuite.weldcrm.CustomFieldDefinition
import com.weldsuite.weldcrm.CustomFieldValues
import com.weldsuite.weldcrm.Deal
import com.weldsuite.weldcrm.DealUpdate
import com.weldsuite.weldcrm.FieldError
import com.weldsuite.weldcrm.Member
import com.weldsuite.weldcrm.Pipeline
import com.weldsuite.weldcrm.PipelineStage
import com.weldsuite.weldcrm.R
import com.weldsuite.weldcrm.RecordKind
import com.weldsuite.weldcrm.RecordRef
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.async
import kotlinx.coroutines.coroutineScope
import org.weldsuite.core.api.ApiException
import org.weldsuite.ui.OutlinedButton
import org.weldsuite.ui.Tokens
import org.weldsuite.ui.tagged
import java.math.BigDecimal
import java.text.NumberFormat
import java.time.LocalDate
import java.util.Locale

// Pieces of the deal screen (the Expo app's `components/deal-parts.tsx`): the
// form model and its save payload, the data it loads, and the summary,
// details, edit and activity views. The helpers at the end serve the other
// deal, list, note, sequence and activity screens too.

/** A stage without a colour of its own, as the board draws it. */
internal val DEFAULT_STAGE_COLOR = Color(0xFF6B7280)

/** The chances a deal's edit form offers (the new-deal form starts at 10). */
internal val DEAL_CHANCES = listOf(0, 10, 25, 50, 75, 90, 100)

/** A deal with what its screen shows around it. */
internal data class DealData(
    val deal: Deal,
    val pipeline: Pipeline?,
    val contactName: String?,
    /** The deal custom fields; null when they couldn't be read (the section is left out). */
    val defs: List<CustomFieldDefinition>?,
    val activities: List<Activity>,
)

/** The pipeline a deal is in: by its pipeline id, else the one that has its stage. */
internal fun pipelineOf(deal: Deal, pipelines: List<Pipeline>): Pipeline? =
    pipelines.firstOrNull { it.id == deal.pipelineId } ?: pipelines.firstOrNull { pipeline -> pipeline.stages.any { it.id == deal.stageId } }

/** The deal with its pipeline, contact, custom fields and activity; only the deal itself must load. */
internal suspend fun loadDealData(repository: CrmRepository, id: String): DealData = coroutineScope {
    val deal = async { repository.deal(id) }
    val pipelines = async { attemptCall { repository.pipelines() }.getOrDefault(emptyList()) }
    val defs = async { attemptCall { repository.customFields("opportunity") }.getOrNull() }
    val activities = async { attemptCall { repository.activities(opportunityId = id, limit = 50).items }.getOrDefault(emptyList()) }
    val loaded = deal.await()
    val contactName = loaded.primaryContactId?.let { contactId -> attemptCall { repository.person(contactId).name }.getOrNull() }
    DealData(loaded, pipelineOf(loaded, pipelines.await()), contactName, defs.await(), activities.await())
}

/** The deal edit form's values. */
internal data class DealForm(
    val name: String,
    val amount: String,
    val currency: String,
    val stageId: String?,
    val probability: Int?,
    val closeDate: LocalDate?,
    val ownerId: String?,
    val contact: RecordRef?,
    val leadSource: String,
    val type: String,
    val nextStep: String,
    val tags: List<String>,
    val description: String,
)

/** A number as the amount field shows it: `1250.5`, `1000`. */
private fun amountInput(value: Double): String = BigDecimal.valueOf(value).stripTrailingZeros().toPlainString()

internal fun formFromDeal(deal: Deal, contactName: String?): DealForm {
    val amount = CrmLogic.toNumber(deal.value)
    return DealForm(
        name = deal.name,
        amount = if (deal.value == null || amount == 0.0) "" else amountInput(amount),
        currency = CrmLogic.resolveCurrency(deal.currency),
        stageId = deal.stageId,
        probability = deal.probability,
        closeDate = CrmLogic.dueDay(deal.expectedCloseDate),
        ownerId = deal.ownerId,
        contact = deal.primaryContactId?.let { RecordRef(RecordKind.PERSON, it, contactName) },
        leadSource = deal.leadSource.orEmpty(),
        type = deal.type.orEmpty(),
        nextStep = deal.nextStep.orEmpty(),
        tags = deal.tags,
        description = deal.description.orEmpty(),
    )
}

/** The update for a saved form: the stage only when it changed, the custom fields as one merged map. */
internal fun dealFormUpdate(form: DealForm, deal: Deal, customFields: CustomFieldValues?): DealUpdate = DealUpdate(
    name = form.name,
    amount = CrmLogic.parseAmountInput(form.amount) ?: 0.0,
    currency = form.currency,
    stageId = form.stageId?.takeIf { it != deal.stageId },
    probability = form.probability,
    closeDate = Change(form.closeDate?.let { CrmLogic.dueDateString(it) }),
    description = form.description,
    ownerId = form.ownerId,
    leadSource = form.leadSource,
    type = form.type,
    nextStep = form.nextStep,
    tags = form.tags,
    customFields = customFields,
    primaryContactId = form.contact?.id,
)

/** The pickers the deal screen opens. */
internal enum class DealPicker { ACTIONS, STAGE, CURRENCY, CHANCE, OWNER, CONTACT }

/** A day of the deal (its closing date, when it was made) as the phone writes it; null without one. */
internal fun dealDay(value: String?): String? = CrmLogic.dueDay(value)?.let(::dayText)

/** The value, status and stage at the top of the deal screen. */
@Composable
internal fun DealSummary(deal: Deal, stage: PipelineStage?, busy: Boolean, stageLocked: Boolean, onStageClick: () -> Unit) {
    val amount = CrmLogic.toNumber(deal.value)
    val value = if (deal.value != null && amount > 0) formatMoney(amount, deal.currency ?: CrmLogic.DEFAULT_CURRENCY) else stringResource(R.string.weldcrm_common_dash)
    val stageLabel = stringResource(R.string.weldcrm_deals_stage)
    Column(Modifier.fillMaxWidth().padding(horizontal = Tokens.Spacing.l, vertical = 20.dp), verticalArrangement = Arrangement.spacedBy(10.dp)) {
        Text(value, style = MaterialTheme.typography.headlineMedium, fontWeight = FontWeight.Bold, modifier = Modifier.tagged("deal-value"))
        Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(Tokens.Spacing.s)) {
            Box(Modifier.tagged("deal-status")) { Pill(dealStatusLabel(deal.status), dealStatusColor(deal.status)) }
            if (stage != null) {
                val shape = RoundedCornerShape(12.dp)
                Row(
                    Modifier.border(1.dp, MaterialTheme.colorScheme.outlineVariant, shape)
                        .clickable(enabled = !busy && !stageLocked, onClick = onStageClick)
                        .padding(horizontal = 10.dp, vertical = 4.dp)
                        .tagged("deal-stage")
                        .semantics(mergeDescendants = true) { contentDescription = "$stageLabel: ${stage.name}" },
                    verticalAlignment = Alignment.CenterVertically,
                    horizontalArrangement = Arrangement.spacedBy(6.dp),
                ) {
                    Dot(hexColor(stage.color, DEFAULT_STAGE_COLOR))
                    Text(stage.name, style = MaterialTheme.typography.labelMedium, fontWeight = FontWeight.SemiBold, maxLines = 1, overflow = TextOverflow.Ellipsis)
                }
            }
            if (busy) CircularProgressIndicator(Modifier.size(16.dp), strokeWidth = 2.dp)
        }
    }
}

/** A group's title inside a record's panel. */
@Composable
internal fun PanelTitle(text: String) {
    Text(
        text,
        style = MaterialTheme.typography.titleSmall,
        fontWeight = FontWeight.SemiBold,
        modifier = Modifier.fillMaxWidth().padding(top = 20.dp, bottom = Tokens.Spacing.xs),
    )
}

/** The deal's fields, read-only; the company and contact open their records. */
@Composable
internal fun DealDetailsView(
    deal: Deal,
    pipeline: Pipeline?,
    contactName: String?,
    defs: List<CustomFieldDefinition>?,
    members: List<Member>?,
    onOpenCompany: () -> Unit,
    onOpenContact: () -> Unit,
) {
    val memberName = { userId: String? -> userId?.let { id -> members?.firstOrNull { it.userId == id }?.name } }
    Column(Modifier.fillMaxWidth()) {
        DetailRow(stringResource(R.string.weldcrm_deals_company), deal.companyName, onClick = if (deal.companyId != null) onOpenCompany else null, tag = "deal-company")
        DetailRow(stringResource(R.string.weldcrm_deals_contact), contactName, onClick = if (deal.primaryContactId != null) onOpenContact else null, tag = "deal-contact")
        DetailRow(stringResource(R.string.weldcrm_deals_pipeline), pipeline?.name, tag = "deal-pipeline")
        DetailRow(stringResource(R.string.weldcrm_deals_chance), deal.probability?.let(::percentLabel), tag = "deal-chance")
        DetailRow(stringResource(R.string.weldcrm_deals_closing_date), dealDay(deal.expectedCloseDate), tag = "deal-close-date")
        if (deal.status != "open") DetailRow(stringResource(R.string.weldcrm_deals_actual_close_date), dealDay(deal.actualCloseDate), tag = "deal-closed-on")
        DetailRow(stringResource(R.string.weldcrm_records_owner), memberName(deal.ownerId), tag = "deal-owner")
        DetailRow(stringResource(R.string.weldcrm_deals_lead_source), deal.leadSource, tag = "deal-lead-source")
        DetailRow(stringResource(R.string.weldcrm_deals_type), deal.type, tag = "deal-type")
        DetailRow(stringResource(R.string.weldcrm_deals_next_step), deal.nextStep, tag = "deal-next-step")
        DetailRow(stringResource(R.string.weldcrm_records_tags), deal.tags.joinToString(", "), tag = "deal-tags")
        if (!deal.description.isNullOrEmpty()) {
            PanelTitle(stringResource(R.string.weldcrm_deals_description))
            Text(deal.description, style = MaterialTheme.typography.bodyLarge, modifier = Modifier.tagged("deal-description"))
        }
        if (!defs.isNullOrEmpty()) {
            PanelTitle(stringResource(R.string.weldcrm_records_custom_fields))
            CustomFieldsView(defs, deal.customFields, members)
        }
        Spacer(Modifier.height(20.dp))
        DetailRow(stringResource(R.string.weldcrm_company_created), dealDay(deal.createdAt), tag = "deal-created")
        DetailRow(stringResource(R.string.weldcrm_company_last_updated), dealDay(deal.updatedAt), tag = "deal-updated")
    }
}

/** The deal's edit form; the pickers it opens live on the screen. */
@Composable
internal fun DealEditForm(
    repository: CrmRepository,
    form: DealForm,
    onChange: (DealForm) -> Unit,
    errors: Map<String, FieldError>,
    stage: PipelineStage?,
    defs: List<CustomFieldDefinition>?,
    storedCustom: CustomFieldValues,
    customEdits: CustomFieldEdits,
    members: List<Member>?,
    onOpenPicker: (DealPicker) -> Unit,
) {
    val nameLabel = stringResource(R.string.weldcrm_deals_deal_name)
    val valueLabel = stringResource(R.string.weldcrm_deals_value)
    Column(Modifier.fillMaxWidth()) {
        FormField(
            label = nameLabel,
            value = form.name,
            onChange = { onChange(form.copy(name = it)) },
            required = true,
            error = errorText(errors["name"], nameLabel),
            tag = "deal-name",
        )
        Row(horizontalArrangement = Arrangement.spacedBy(Tokens.Spacing.m)) {
            Box(Modifier.weight(2f)) {
                FormField(
                    label = valueLabel,
                    value = form.amount,
                    onChange = { onChange(form.copy(amount = it)) },
                    keyboard = KeyboardType.Decimal,
                    error = errorText(errors["value"], valueLabel),
                    tag = "deal-amount",
                )
            }
            Box(Modifier.weight(1f)) {
                SelectField(label = stringResource(R.string.weldcrm_deals_currency), value = form.currency, onClick = { onOpenPicker(DealPicker.CURRENCY) }, tag = "deal-currency")
            }
        }
        SelectField(
            label = stringResource(R.string.weldcrm_deals_stage),
            value = stage?.name,
            color = stage?.let { hexColor(it.color, DEFAULT_STAGE_COLOR) },
            onClick = { onOpenPicker(DealPicker.STAGE) },
            tag = "deal-stage-field",
        )
        SelectField(
            label = stringResource(R.string.weldcrm_deals_chance),
            value = form.probability?.let(::percentLabel),
            onClick = { onOpenPicker(DealPicker.CHANCE) },
            onClear = { onChange(form.copy(probability = null)) },
            tag = "deal-chance-field",
        )
        DateField(
            label = stringResource(R.string.weldcrm_deals_closing_date),
            value = form.closeDate,
            onChange = { onChange(form.copy(closeDate = it)) },
            tag = "deal-close-date-field",
        )
        SelectField(
            label = stringResource(R.string.weldcrm_records_owner),
            value = form.ownerId?.let { id -> members?.firstOrNull { it.userId == id }?.name },
            onClick = { onOpenPicker(DealPicker.OWNER) },
            tag = "deal-owner-field",
        )
        SelectField(
            label = stringResource(R.string.weldcrm_deals_contact),
            value = form.contact?.name,
            placeholder = stringResource(R.string.weldcrm_common_optional),
            onClick = { onOpenPicker(DealPicker.CONTACT) },
            tag = "deal-contact-field",
        )
        FormField(label = stringResource(R.string.weldcrm_deals_lead_source), value = form.leadSource, onChange = { onChange(form.copy(leadSource = it)) }, tag = "deal-lead-source-field")
        FormField(label = stringResource(R.string.weldcrm_deals_type), value = form.type, onChange = { onChange(form.copy(type = it)) }, tag = "deal-type-field")
        FormField(label = stringResource(R.string.weldcrm_deals_next_step), value = form.nextStep, onChange = { onChange(form.copy(nextStep = it)) }, tag = "deal-next-step-field")
        TagInput(
            label = stringResource(R.string.weldcrm_records_tags),
            value = form.tags,
            placeholder = stringResource(R.string.weldcrm_records_tags_placeholder),
            onChange = { onChange(form.copy(tags = it)) },
        )
        FormField(
            label = stringResource(R.string.weldcrm_deals_description),
            value = form.description,
            onChange = { onChange(form.copy(description = it)) },
            multiline = true,
            tag = "deal-description-field",
        )
        if (!defs.isNullOrEmpty()) {
            PanelTitle(stringResource(R.string.weldcrm_records_custom_fields))
            CustomFieldsEdit(repository, defs, storedCustom, customEdits, members)
        }
    }
}

/** The deal's activity: "Log activity" first, then what was logged, the newest first. */
@Composable
internal fun DealActivityList(activities: List<Activity>, onLog: () -> Unit) {
    Column(Modifier.fillMaxWidth()) {
        OutlinedButton(onClick = onLog, modifier = Modifier.fillMaxWidth().heightIn(min = 44.dp).padding(bottom = Tokens.Spacing.s).tagged("deal-log-activity")) {
            Text(stringResource(R.string.weldcrm_activity_title))
        }
        if (activities.isEmpty()) {
            Text(
                stringResource(R.string.weldcrm_records_no_activity),
                style = MaterialTheme.typography.bodyMedium,
                color = MaterialTheme.colorScheme.onSurfaceVariant,
                modifier = Modifier.padding(vertical = Tokens.Spacing.l),
            )
        }
        activities.forEach { item ->
            Column(Modifier.fillMaxWidth().padding(vertical = Tokens.Spacing.m).tagged("deal-activity-row"), verticalArrangement = Arrangement.spacedBy(2.dp)) {
                Text("${activityTypeLabel(item.type)} · ${item.subject}", style = MaterialTheme.typography.bodyLarge, fontWeight = FontWeight.Medium)
                Text(timestampText(item.createdAt), style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.onSurfaceVariant)
                val body = CrmLogic.htmlToText(item.description)
                if (body.isNotEmpty()) {
                    Text(body, style = MaterialTheme.typography.bodySmall, maxLines = 3, overflow = TextOverflow.Ellipsis, modifier = Modifier.padding(top = Tokens.Spacing.xs))
                }
            }
            HorizontalDivider(color = MaterialTheme.colorScheme.outlineVariant)
        }
    }
}

// ---------------------------------------------------------------------------
// Helpers shared by the deal, list, note, sequence and activity screens
// ---------------------------------------------------------------------------

/** Runs a call: its value, or what went wrong; a cancellation still cancels. */
internal suspend fun <T> attemptCall(block: suspend () -> T): Result<T> = try {
    Result.success(block())
} catch (cancelled: CancellationException) {
    throw cancelled
} catch (error: Exception) {
    Result.failure(error)
}

/** The server's own message for a refused call (it names the reason, as the Expo app shows it), else [fallback]. */
internal fun failureText(error: Throwable?, fallback: String): String {
    val api = error as? ApiException ?: return fallback
    if (api.isNetwork || api.code == null) return fallback
    return api.message?.takeIf { it.isNotBlank() } ?: fallback
}

/** A whole percentage in the phone's locale (`50%`, `50 %`). */
internal fun percentLabel(value: Int): String = NumberFormat.getPercentInstance(Locale.getDefault()).format(value / 100.0)

/** The workspace's members (for owner and author names): null until loaded or when they can't be read. */
@Composable
internal fun rememberWorkspaceMembers(repository: CrmRepository): List<Member>? {
    val members by produceState(repository.cachedMembers(), repository) {
        if (value == null) value = attemptCall { repository.members() }.getOrNull()
    }
    return members
}

/** One choice of a few, as chips that wrap (inside a form's padding). */
@OptIn(ExperimentalLayoutApi::class)
@Composable
internal fun <K> ChipChoices(options: List<Pair<K, String>>, selected: K?, onSelect: (K) -> Unit, tagPrefix: String) {
    FlowRow(horizontalArrangement = Arrangement.spacedBy(Tokens.Spacing.s), verticalArrangement = Arrangement.spacedBy(Tokens.Spacing.s)) {
        options.forEach { (key, label) ->
            FilterChip(selected = key == selected, onClick = { onSelect(key) }, label = { Text(label) }, modifier = Modifier.tagged("$tagPrefix-$key"))
        }
    }
}

/**
 * A list row with a third line: a title, a muted line under it, a small
 * meta line (red for an error) and something on the right; a hairline under it.
 */
@OptIn(ExperimentalFoundationApi::class)
@Composable
internal fun MetaRow(
    title: String,
    subtitle: String? = null,
    meta: String? = null,
    metaColor: Color? = null,
    leading: (@Composable () -> Unit)? = null,
    trailing: (@Composable () -> Unit)? = null,
    tag: String? = null,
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
                .semantics(mergeDescendants = true) { contentDescription = listOfNotNull(title, subtitle, meta).filter { it.isNotEmpty() }.joinToString(", ") },
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.spacedBy(Tokens.Spacing.m),
        ) {
            leading?.invoke()
            Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(2.dp)) {
                Text(title, style = MaterialTheme.typography.titleSmall, maxLines = 1, overflow = TextOverflow.Ellipsis)
                if (!subtitle.isNullOrEmpty()) {
                    Text(subtitle, style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.onSurfaceVariant, maxLines = 2, overflow = TextOverflow.Ellipsis)
                }
                if (!meta.isNullOrEmpty()) {
                    Text(meta, style = MaterialTheme.typography.labelSmall, color = metaColor ?: MaterialTheme.colorScheme.onSurfaceVariant, maxLines = 2, overflow = TextOverflow.Ellipsis)
                }
            }
            trailing?.invoke()
        }
        HorizontalDivider(color = MaterialTheme.colorScheme.outlineVariant)
    }
}
