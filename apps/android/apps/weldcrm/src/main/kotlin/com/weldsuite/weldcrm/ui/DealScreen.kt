package com.weldsuite.weldcrm.ui

import androidx.activity.compose.BackHandler
import androidx.compose.foundation.ExperimentalFoundationApi
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.imePadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.outlined.MoreHoriz
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.pulltorefresh.PullToRefreshBox
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.unit.dp
import com.weldsuite.weldcrm.CrmLogic
import com.weldsuite.weldcrm.CrmRepository
import com.weldsuite.weldcrm.CrmRoute
import com.weldsuite.weldcrm.DealUpdate
import com.weldsuite.weldcrm.FieldError
import com.weldsuite.weldcrm.R
import com.weldsuite.weldcrm.RecordKind
import com.weldsuite.weldcrm.RecordRef
import kotlinx.coroutines.launch
import org.weldsuite.ui.CenteredProgress
import org.weldsuite.ui.LoadErrorState
import org.weldsuite.ui.Tokens
import org.weldsuite.ui.tagged

private enum class DealConfirm { WON, LOST, DELETE }

private const val TAB_DETAILS = "details"
private const val TAB_ACTIVITY = "activity"

/**
 * A deal (the Expo app's `app/deal/[id].tsx`): its value, status and stage
 * (tap the stage to move it), the details and activity tabs, the edit form,
 * won / lost / reopen, delete and "Log activity".
 */
@OptIn(ExperimentalMaterial3Api::class, ExperimentalFoundationApi::class)
@Composable
fun DealScreen(repository: CrmRepository, id: String, name: String?, nav: CrmNav) {
    val loader = rememberLoader(repository, id) { loadDealData(repository, id) }
    val members = rememberWorkspaceMembers(repository)
    val resources = LocalContext.current.resources
    val scope = rememberCoroutineScope()

    var busy by remember { mutableStateOf(false) }
    var editing by remember { mutableStateOf(false) }
    var editSession by remember { mutableIntStateOf(0) }
    var base by remember { mutableStateOf<DealData?>(null) }
    var form by remember { mutableStateOf<DealForm?>(null) }
    var errors by remember { mutableStateOf<Map<String, FieldError>>(emptyMap()) }
    var tab by rememberSaveable { mutableStateOf(TAB_DETAILS) }
    var picker by remember { mutableStateOf<DealPicker?>(null) }
    var confirm by remember { mutableStateOf<DealConfirm?>(null) }

    BackHandler(enabled = editing) { editing = false }

    val data = loader.state.data
    if (data == null) {
        Column(Modifier.fillMaxSize()) {
            BackBar(name ?: stringResource(R.string.weldcrm_deals_deal), nav.back)
            if (loader.state.error != null) LoadErrorState(loader.state.error, loader::retry) else CenteredProgress()
        }
        return
    }
    val deal = data.deal
    val editBase = base ?: data
    val customEdits = remember(editSession) { CustomFieldEdits(editBase.defs.orEmpty(), editBase.deal.customFields) }
    val currentForm = form

    fun save(update: DealUpdate, done: String, after: () -> Unit = {}) {
        busy = true
        scope.launch {
            attemptCall { repository.updateDeal(id, update) }
                .onSuccess { saved ->
                    loader.state.data?.let { loader.set(it.copy(deal = saved)) }
                    nav.notify(done)
                    after()
                }
                .onFailure { nav.notify(failureText(it, resources.getString(R.string.weldcrm_deals_save_failed))) }
            busy = false
        }
    }

    fun startEdit() {
        base = data
        form = formFromDeal(deal, data.contactName)
        errors = emptyMap()
        editSession++
        tab = TAB_DETAILS
        editing = true
    }

    fun handleSave() {
        val values = form ?: return
        val found = CrmLogic.validateDeal(values.name, values.amount)
        errors = found
        val defs = editBase.defs
        val custom = if (defs != null) customEdits.result(defs, editBase.deal.customFields) else null
        if (found.isNotEmpty() || (defs != null && custom == null)) return
        save(dealFormUpdate(values, deal, custom), resources.getString(R.string.weldcrm_deals_saved_toast)) {
            loader.state.data?.let { loader.set(it.copy(contactName = values.contact?.name)) }
            editing = false
        }
    }

    fun moveStage(stageId: String?) {
        picker = null
        if (stageId == null) return
        if (editing) {
            form = form?.copy(stageId = stageId)
            return
        }
        if (stageId == deal.stageId) return
        val stageName = data.pipeline?.stages?.firstOrNull { it.id == stageId }?.name.orEmpty()
        save(DealUpdate(stageId = stageId), resources.getString(R.string.weldcrm_deals_moved_toast, stageName))
    }

    fun remove() {
        scope.launch {
            attemptCall { repository.deleteDeal(id) }
                .onSuccess {
                    nav.notify(resources.getString(R.string.weldcrm_deals_deleted_toast))
                    nav.back()
                }
                .onFailure { nav.notify(resources.getString(R.string.weldcrm_deals_delete_failed)) }
        }
    }

    val stage = data.pipeline?.stages?.firstOrNull { it.id == (if (editing) currentForm?.stageId else deal.stageId) }

    Column(Modifier.fillMaxSize().imePadding()) {
        BackBar(
            title = if (editing) stringResource(R.string.weldcrm_deals_edit_title) else deal.name,
            onBack = { if (editing) editing = false else nav.back() },
            actions = {
                if (editing) {
                    RecordHeaderActions(
                        editing = true,
                        saving = busy,
                        onCancel = { editing = false },
                        onSave = ::handleSave,
                        onEdit = ::startEdit,
                        onDelete = { confirm = DealConfirm.DELETE },
                    )
                } else {
                    IconButton(onClick = { picker = DealPicker.ACTIONS }, modifier = Modifier.tagged("deal-actions")) {
                        Icon(Icons.Outlined.MoreHoriz, contentDescription = stringResource(R.string.weldcrm_records_actions))
                    }
                }
            },
        )
        if (editing && currentForm != null) {
            Column(Modifier.weight(1f).fillMaxWidth().verticalScroll(rememberScrollState())) {
                DealSummary(deal, stage, busy, stageLocked = true, onStageClick = {})
                Column(Modifier.padding(horizontal = Tokens.Spacing.l)) {
                    DealEditForm(
                        repository = repository,
                        form = currentForm,
                        onChange = { form = it },
                        errors = errors,
                        stage = stage,
                        defs = editBase.defs,
                        storedCustom = editBase.deal.customFields,
                        customEdits = customEdits,
                        members = members,
                        onOpenPicker = { picker = it },
                    )
                    BottomSpace()
                }
            }
        } else {
            PullToRefreshBox(isRefreshing = loader.refreshing, onRefresh = loader::refresh, modifier = Modifier.weight(1f).fillMaxWidth()) {
                LazyColumn(Modifier.fillMaxSize(), contentPadding = PaddingValues(bottom = 40.dp)) {
                    item("summary") { DealSummary(deal, stage, busy, stageLocked = false, onStageClick = { picker = DealPicker.STAGE }) }
                    stickyHeader("tabs") {
                        val activityLabel = stringResource(R.string.weldcrm_records_tabs_activity)
                        ScrollTabs(
                            tabs = listOf(
                                TAB_DETAILS to stringResource(R.string.weldcrm_records_tabs_details),
                                TAB_ACTIVITY to if (data.activities.isEmpty()) activityLabel else "$activityLabel ${data.activities.size}",
                            ),
                            active = tab,
                            onChange = { tab = it },
                        )
                    }
                    item("panel-$tab") {
                        Column(Modifier.fillMaxWidth().padding(horizontal = Tokens.Spacing.l, vertical = Tokens.Spacing.m)) {
                            if (tab == TAB_DETAILS) {
                                DealDetailsView(
                                    deal = deal,
                                    pipeline = data.pipeline,
                                    contactName = data.contactName,
                                    defs = data.defs,
                                    members = members,
                                    onOpenCompany = { deal.companyId?.let { nav.open(CrmRoute.Company(it, deal.companyName)) } },
                                    onOpenContact = { deal.primaryContactId?.let { nav.open(CrmRoute.Person(it, data.contactName)) } },
                                )
                            } else {
                                DealActivityList(data.activities) {
                                    val company = deal.companyId?.let { RecordRef(RecordKind.COMPANY, it, deal.companyName) }
                                    nav.open(CrmRoute.NewActivity(record = company, opportunityId = deal.id))
                                }
                            }
                        }
                    }
                }
            }
        }
    }

    when (picker) {
        DealPicker.ACTIONS -> {
            val actions = buildList {
                add(SheetAction(stringResource(R.string.weldcrm_common_edit), "action-edit") { startEdit() })
                if (deal.status == "open") {
                    add(SheetAction(stringResource(R.string.weldcrm_deals_mark_won), "action-won") { confirm = DealConfirm.WON })
                    add(SheetAction(stringResource(R.string.weldcrm_deals_mark_lost), "action-lost") { confirm = DealConfirm.LOST })
                } else {
                    val reopened = stringResource(R.string.weldcrm_deals_reopened_toast)
                    add(SheetAction(stringResource(R.string.weldcrm_deals_reopen), "action-reopen") { save(DealUpdate(status = "open"), reopened) })
                }
                add(SheetAction(stringResource(R.string.weldcrm_common_delete), "action-delete", destructive = true) { confirm = DealConfirm.DELETE })
            }
            ActionSheet(title = deal.name, actions = actions, onDismiss = { picker = null })
        }
        DealPicker.STAGE -> OptionSheet(
            title = stringResource(R.string.weldcrm_deals_stage),
            options = data.pipeline?.stages.orEmpty().map { SheetOption(it.id, it.name, hexColor(it.color, DEFAULT_STAGE_COLOR)) },
            selected = setOfNotNull(if (editing) currentForm?.stageId else deal.stageId),
            onSelect = ::moveStage,
            onDismiss = { picker = null },
        )
        DealPicker.CURRENCY -> currentForm?.let { values ->
            OptionSheet(
                title = stringResource(R.string.weldcrm_deals_currency),
                options = (listOf(values.currency) + CrmLogic.DEAL_CURRENCIES).distinct().map { SheetOption(it, it) },
                selected = setOf(values.currency),
                onSelect = { code ->
                    picker = null
                    if (code != null) form = form?.copy(currency = code)
                },
                onDismiss = { picker = null },
            )
        }
        DealPicker.CHANCE -> currentForm?.let { values ->
            OptionSheet(
                title = stringResource(R.string.weldcrm_deals_chance),
                options = DEAL_CHANCES.map { SheetOption(it.toString(), percentLabel(it)) },
                selected = setOfNotNull(values.probability?.toString()),
                onSelect = { value ->
                    picker = null
                    form = form?.copy(probability = value?.toIntOrNull())
                },
                onDismiss = { picker = null },
            )
        }
        DealPicker.OWNER -> currentForm?.let { values ->
            MemberPickerSheet(
                repository = repository,
                title = stringResource(R.string.weldcrm_records_owner),
                selected = setOfNotNull(values.ownerId),
                multiple = false,
                onDone = { ids -> form = form?.copy(ownerId = ids.firstOrNull()) },
                onDismiss = { picker = null },
            )
        }
        DealPicker.CONTACT -> RecordPickerSheet(
            repository = repository,
            kind = RecordKind.PERSON,
            onSelect = { picked ->
                form = form?.copy(contact = picked.ref)
                picker = null
            },
            onDismiss = { picker = null },
        )
        null -> Unit
    }

    when (confirm) {
        DealConfirm.WON, DealConfirm.LOST -> {
            val won = confirm == DealConfirm.WON
            val done = stringResource(if (won) R.string.weldcrm_deals_won_toast else R.string.weldcrm_deals_lost_toast)
            ConfirmDialog(
                title = stringResource(if (won) R.string.weldcrm_deals_confirm_won else R.string.weldcrm_deals_confirm_lost),
                message = null,
                confirm = stringResource(if (won) R.string.weldcrm_deals_mark_won else R.string.weldcrm_deals_mark_lost),
                onConfirm = {
                    confirm = null
                    save(DealUpdate(status = if (won) "won" else "lost"), done)
                },
                onDismiss = { confirm = null },
            )
        }
        DealConfirm.DELETE -> ConfirmDialog(
            title = stringResource(R.string.weldcrm_deals_delete_title),
            message = stringResource(R.string.weldcrm_deals_delete_message, deal.name),
            confirm = stringResource(R.string.weldcrm_common_delete),
            destructive = true,
            onConfirm = {
                confirm = null
                remove()
            },
            onDismiss = { confirm = null },
        )
        null -> Unit
    }
}
