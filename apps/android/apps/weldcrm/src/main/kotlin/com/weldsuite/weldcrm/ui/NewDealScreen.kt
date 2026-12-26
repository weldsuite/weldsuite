package com.weldsuite.weldcrm.ui

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.unit.dp
import com.weldsuite.weldcrm.CrmLogic
import com.weldsuite.weldcrm.CrmRepository
import com.weldsuite.weldcrm.CrmRoute
import com.weldsuite.weldcrm.DealInput
import com.weldsuite.weldcrm.FieldError
import com.weldsuite.weldcrm.Pipeline
import com.weldsuite.weldcrm.R
import com.weldsuite.weldcrm.RecordKind
import com.weldsuite.weldcrm.RecordRef
import kotlinx.coroutines.async
import kotlinx.coroutines.coroutineScope
import kotlinx.coroutines.launch
import org.weldsuite.ui.Tokens
import java.time.LocalDate

/** The chances the new-deal form offers as chips. */
private val NEW_DEAL_CHANCES = listOf(10, 25, 50, 75, 90, 100)

private enum class NewDealPicker { COMPANY, PERSON, PIPELINE, STAGE, CURRENCY }

private data class NewDealSetup(val pipelines: List<Pipeline>, val currency: String)

/**
 * A new deal (the Expo app's `app/deal/new.tsx`), opened from the board
 * (pipeline, stage), a company or a person, which it starts with. Once made
 * it replaces itself with the deal.
 */
@Composable
fun NewDealScreen(repository: CrmRepository, route: CrmRoute.NewDeal, nav: CrmNav) {
    val resources = LocalContext.current.resources
    val scope = rememberCoroutineScope()
    val setup = rememberLoader(repository, route.pipelineId) {
        coroutineScope {
            val currency = async { repository.workspaceCurrency() }
            val pipelines = async { repository.pipelines() }
            NewDealSetup(pipelines.await(), currency.await())
        }
    }

    var pipelineId by rememberSaveable { mutableStateOf(route.pipelineId) }
    var stageId by rememberSaveable { mutableStateOf(route.stageId) }
    var company by remember { mutableStateOf(route.companyId?.let { RecordRef(RecordKind.COMPANY, it, route.companyName.orEmpty()) }) }
    var person by remember { mutableStateOf(route.personId?.let { RecordRef(RecordKind.PERSON, it, route.personName.orEmpty()) }) }
    var name by rememberSaveable { mutableStateOf("") }
    var value by rememberSaveable { mutableStateOf("") }
    // Null until someone picks one: the workspace's currency.
    var chosenCurrency by rememberSaveable { mutableStateOf<String?>(null) }
    var chance by rememberSaveable { mutableStateOf<Int?>(null) }
    var closeDate by remember { mutableStateOf<LocalDate?>(null) }
    var notes by rememberSaveable { mutableStateOf("") }
    var errors by remember { mutableStateOf<Map<String, FieldError>>(emptyMap()) }
    var submitting by remember { mutableStateOf(false) }
    var picker by remember { mutableStateOf<NewDealPicker?>(null) }
    var settled by rememberSaveable { mutableStateOf(false) }

    val loaded = setup.state.data
    val pipelines = loaded?.pipelines.orEmpty()
    val currency = chosenCurrency ?: loaded?.currency ?: CrmLogic.DEFAULT_CURRENCY

    // The pipeline it was opened for (else the first) and a stage of it, once the pipelines are in.
    LaunchedEffect(loaded) {
        if (loaded == null || settled) return@LaunchedEffect
        settled = true
        val current = loaded.pipelines.firstOrNull { it.id == route.pipelineId } ?: loaded.pipelines.firstOrNull() ?: return@LaunchedEffect
        pipelineId = current.id
        stageId = stageId?.takeIf { id -> current.stages.any { it.id == id } } ?: current.stages.firstOrNull()?.id
    }
    // As the Expo app: a failed read is a message; the form stays.
    LaunchedEffect(setup.state.error) {
        if (setup.state.error != null && loaded == null) nav.notify(resources.getString(R.string.weldcrm_deals_load_failed))
    }

    val pipeline = pipelines.firstOrNull { it.id == pipelineId }
    val stage = pipeline?.stages?.firstOrNull { it.id == stageId }

    fun create() {
        val found = CrmLogic.validateDeal(name, value).toMutableMap()
        if (company == null) found["company"] = FieldError.REQUIRED
        if (stageId == null) found["stage"] = FieldError.REQUIRED
        errors = found
        val target = company
        if (found.isNotEmpty() || target == null) return
        submitting = true
        val input = DealInput(
            name = name,
            companyId = target.id,
            amount = CrmLogic.parseAmountInput(value),
            currency = currency,
            stageId = stageId,
            probability = chance,
            // No date chosen means no close date, as on the web.
            closeDate = closeDate?.let { CrmLogic.closeDateString(it) },
            notes = CrmLogic.optionalText(notes),
            pipelineId = pipelineId,
            primaryContactId = person?.id,
        )
        scope.launch {
            attemptCall { repository.createDeal(input) }
                .onSuccess { id ->
                    nav.notify(resources.getString(R.string.weldcrm_deals_created_toast))
                    nav.replace(CrmRoute.Deal(id, name.trim()))
                }
                .onFailure { nav.notify(failureText(it, resources.getString(R.string.weldcrm_deals_create_failed))) }
            submitting = false
        }
    }

    val nameLabel = stringResource(R.string.weldcrm_deals_deal_name)
    val companyLabel = stringResource(R.string.weldcrm_deals_company)
    val stageLabel = stringResource(R.string.weldcrm_deals_stage)
    val valueLabel = stringResource(R.string.weldcrm_deals_value)
    FormScreen(
        title = stringResource(R.string.weldcrm_deals_new_deal),
        onBack = nav.back,
        submitLabel = stringResource(R.string.weldcrm_deals_create_deal),
        submitting = submitting,
        onSubmit = ::create,
        submitTag = "deal-create",
    ) {
        FormField(
            label = nameLabel,
            value = name,
            onChange = { name = it },
            placeholder = stringResource(R.string.weldcrm_deals_deal_name_placeholder),
            required = true,
            error = errorText(errors["name"], nameLabel),
            tag = "deal-name",
        )
        SelectField(
            label = companyLabel,
            value = company?.name,
            placeholder = stringResource(R.string.weldcrm_deals_select_company),
            required = true,
            error = errorText(errors["company"], companyLabel),
            onClick = { picker = NewDealPicker.COMPANY },
            tag = "deal-company-field",
        )
        SelectField(
            label = stringResource(R.string.weldcrm_deals_contact),
            value = person?.name,
            placeholder = stringResource(R.string.weldcrm_common_optional),
            onClick = { picker = NewDealPicker.PERSON },
            onClear = { person = null },
            tag = "deal-contact-field",
        )
        if (pipelines.size > 1) {
            SelectField(
                label = stringResource(R.string.weldcrm_deals_pipeline),
                value = pipeline?.name,
                color = pipeline?.color?.let { hexColor(it) },
                onClick = { picker = NewDealPicker.PIPELINE },
                tag = "deal-pipeline-field",
            )
        }
        SelectField(
            label = stageLabel,
            value = stage?.name,
            color = stage?.let { hexColor(it.color, DEFAULT_STAGE_COLOR) },
            required = true,
            error = errorText(errors["stage"], stageLabel),
            onClick = { picker = NewDealPicker.STAGE },
            tag = "deal-stage-field",
        )
        Row(horizontalArrangement = Arrangement.spacedBy(Tokens.Spacing.m)) {
            Box(Modifier.weight(2f)) {
                FormField(
                    label = "$valueLabel (${currencySymbol(currency)})",
                    value = value,
                    onChange = { value = it },
                    placeholder = stringResource(R.string.weldcrm_deals_value_placeholder),
                    keyboard = KeyboardType.Decimal,
                    error = errorText(errors["value"], valueLabel),
                    tag = "deal-amount",
                )
            }
            Box(Modifier.weight(1f)) {
                SelectField(label = stringResource(R.string.weldcrm_deals_currency), value = currency, onClick = { picker = NewDealPicker.CURRENCY }, tag = "deal-currency")
            }
        }
        Column(Modifier.fillMaxWidth().padding(vertical = 6.dp), verticalArrangement = Arrangement.spacedBy(6.dp)) {
            FieldLabel(stringResource(R.string.weldcrm_deals_chance))
            ChipChoices(
                options = NEW_DEAL_CHANCES.map { it to percentLabel(it) },
                selected = chance,
                onSelect = { chance = if (chance == it) null else it },
                tagPrefix = "deal-chance",
            )
        }
        DateField(
            label = stringResource(R.string.weldcrm_deals_closing_date),
            value = closeDate,
            onChange = { closeDate = it },
            tag = "deal-close-date-field",
        )
        FormField(
            label = stringResource(R.string.weldcrm_deals_notes),
            value = notes,
            onChange = { notes = it },
            placeholder = stringResource(R.string.weldcrm_deals_notes_placeholder),
            multiline = true,
            tag = "deal-notes",
        )
        BottomSpace()
    }

    when (picker) {
        NewDealPicker.COMPANY -> RecordPickerSheet(
            repository = repository,
            kind = RecordKind.COMPANY,
            onSelect = {
                company = it.ref
                picker = null
            },
            onDismiss = { picker = null },
        )
        NewDealPicker.PERSON -> RecordPickerSheet(
            repository = repository,
            kind = RecordKind.PERSON,
            onSelect = {
                person = it.ref
                picker = null
            },
            onDismiss = { picker = null },
        )
        NewDealPicker.PIPELINE -> OptionSheet(
            title = stringResource(R.string.weldcrm_deals_pipeline),
            options = pipelines.map { SheetOption(it.id, it.name, it.color?.let { color -> hexColor(color) }) },
            selected = setOfNotNull(pipelineId),
            onSelect = { id ->
                picker = null
                val next = pipelines.firstOrNull { it.id == id }
                if (next != null) {
                    pipelineId = next.id
                    stageId = next.stages.firstOrNull()?.id
                }
            },
            onDismiss = { picker = null },
        )
        NewDealPicker.STAGE -> OptionSheet(
            title = stageLabel,
            options = pipeline?.stages.orEmpty().map { SheetOption(it.id, it.name, hexColor(it.color, DEFAULT_STAGE_COLOR)) },
            selected = setOfNotNull(stageId),
            onSelect = { id ->
                picker = null
                if (id != null) stageId = id
            },
            onDismiss = { picker = null },
        )
        NewDealPicker.CURRENCY -> OptionSheet(
            title = stringResource(R.string.weldcrm_deals_currency),
            options = CrmLogic.DEAL_CURRENCIES.map { SheetOption(it, it) },
            selected = setOf(currency),
            onSelect = { code ->
                picker = null
                if (code != null) chosenCurrency = code
            },
            onDismiss = { picker = null },
        )
        null -> Unit
    }
}
