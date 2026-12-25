package com.weldsuite.weldcrm.ui

import org.weldsuite.ui.DayNight
import androidx.compose.foundation.ExperimentalFoundationApi
import androidx.compose.foundation.border
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxHeight
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.LazyRow
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.outlined.Add
import androidx.compose.material.icons.outlined.AttachMoney
import androidx.compose.material.icons.outlined.Business
import androidx.compose.material.icons.outlined.CalendarToday
import androidx.compose.material.icons.outlined.Description
import androidx.compose.material.icons.outlined.ExpandMore
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.Icon
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.material3.pulltorefresh.PullToRefreshBox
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
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import com.weldsuite.weldcrm.CrmLogic
import com.weldsuite.weldcrm.CrmRepository
import com.weldsuite.weldcrm.CrmRoute
import com.weldsuite.weldcrm.Deal
import com.weldsuite.weldcrm.DealUpdate
import com.weldsuite.weldcrm.Pipeline
import com.weldsuite.weldcrm.PipelineStage
import com.weldsuite.weldcrm.R
import kotlinx.coroutines.async
import kotlinx.coroutines.coroutineScope
import kotlinx.coroutines.launch
import org.weldsuite.ui.CenteredProgress
import org.weldsuite.ui.FloatingActionButton
import org.weldsuite.ui.LoadErrorState
import org.weldsuite.ui.Tokens
import org.weldsuite.ui.clickable
import org.weldsuite.ui.combinedClickable
import org.weldsuite.ui.tagged

/** Deals are read 100 at a time; this caps a board at 1,000 of them. */
private const val MAX_DEAL_PAGES = 10

/** The board's muted icon colour, as the Expo app's cards. */
private val CARD_ICON = DayNight(Color(0xFF9CA3AF), Tokens.Palette.mutedForeground.dark)

/** What the board shows: the pipelines, the one on display, its deals and the workspace currency. */
private data class DealBoard(val pipelines: List<Pipeline>, val pipeline: Pipeline?, val deals: List<Deal>, val currency: String)

private suspend fun loadBoard(repository: CrmRepository, selected: String?): DealBoard = coroutineScope {
    val pipelinesCall = async { repository.pipelines() }
    val currencyCall = async { repository.workspaceCurrency() }
    val all = pipelinesCall.await()
    val current = all.firstOrNull { it.id == selected } ?: all.firstOrNull()
    val deals = mutableListOf<Deal>()
    if (current != null) {
        var cursor: String? = null
        for (page in 0 until MAX_DEAL_PAGES) {
            val result = repository.deals(cursor = cursor, limit = 100, pipelineId = current.id)
            deals += result.items
            cursor = result.cursor
            if (!result.hasMore || cursor == null) break
        }
    }
    DealBoard(all, current, deals, currencyCall.await())
}

/**
 * The deals board (the Expo app's `app/deals/index.tsx`): a pipeline picker,
 * a column per stage with its total in the workspace currency, a search over
 * the deals, a long press to move a deal to another stage, "Add deal" per
 * stage and a new deal from the button. [create] (Home's "New deal") starts
 * a deal in the first stage once.
 */
@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun DealsScreen(repository: CrmRepository, create: Boolean, nav: CrmNav) {
    var selected by rememberSaveable { mutableStateOf<String?>(null) }
    var search by rememberSaveable { mutableStateOf("") }
    var createHandled by rememberSaveable { mutableStateOf(false) }
    var pickingPipeline by remember { mutableStateOf(false) }
    var moving by remember { mutableStateOf<Deal?>(null) }
    val loader = rememberLoader(repository, selected) { loadBoard(repository, selected) }
    val resources = LocalContext.current.resources
    val scope = rememberCoroutineScope()
    val board = loader.state.data
    val pipeline = board?.pipeline

    fun startCreate(stageId: String?) {
        val current = pipeline ?: return
        nav.open(CrmRoute.NewDeal(pipelineId = current.id, stageId = stageId))
    }

    // Home's "New deal" lands here with create: start in the first stage, once.
    LaunchedEffect(create, board, loader.state.error) {
        if (!create || createHandled) return@LaunchedEffect
        if (board == null && loader.state.error == null) return@LaunchedEffect
        createHandled = true
        if (pipeline != null) startCreate(pipeline.stages.firstOrNull()?.id) else nav.notify(resources.getString(R.string.weldcrm_deals_no_pipeline))
    }

    fun moveDeal(deal: Deal, stageId: String?) {
        moving = null
        val before = loader.state.data ?: return
        if (stageId == null || stageId == deal.stageId) return
        // Optimistic: the card goes to the end of its new column, and back if the server refuses.
        loader.set(before.copy(deals = before.deals.filter { it.id != deal.id } + deal.copy(stageId = stageId)))
        val stageName = before.pipeline?.stages?.firstOrNull { it.id == stageId }?.name.orEmpty()
        scope.launch {
            attemptCall { repository.updateDeal(deal.id, DealUpdate(stageId = stageId)) }
                .onSuccess { saved ->
                    loader.state.data?.let { current -> loader.set(current.copy(deals = current.deals.map { if (it.id == saved.id) saved else it })) }
                    nav.notify(resources.getString(R.string.weldcrm_deals_moved_toast, stageName))
                }
                .onFailure {
                    // Only this deal goes back: other moves and reloads since stay.
                    loader.state.data?.let { current -> loader.set(current.copy(deals = current.deals.map { d -> if (d.id == deal.id) deal else d })) }
                    nav.notify(failureText(it, resources.getString(R.string.weldcrm_deals_move_failed)))
                }
        }
    }

    Box(Modifier.fillMaxSize()) {
        Column(Modifier.fillMaxSize()) {
            BackBar(stringResource(R.string.weldcrm_deals_title), nav.back)
            if (board != null && board.pipelines.isNotEmpty()) {
                PipelineButton(board, onClick = { pickingPipeline = true })
            }
            if (pipeline != null) {
                SearchField(value = search, onChange = { search = it }, placeholder = stringResource(R.string.weldcrm_deals_search_placeholder), tag = "deals-search")
            }
            when {
                board == null && loader.state.error != null -> LoadErrorState(loader.state.error, loader::retry)
                board == null -> CenteredProgress()
                pipeline == null -> PullToRefreshBox(isRefreshing = loader.refreshing, onRefresh = loader::refresh, modifier = Modifier.fillMaxSize()) {
                    Box(Modifier.fillMaxSize().verticalScroll(rememberScrollState()).padding(32.dp), contentAlignment = Alignment.Center) {
                        Text(
                            stringResource(R.string.weldcrm_deals_no_pipeline),
                            style = MaterialTheme.typography.bodyLarge,
                            color = MaterialTheme.colorScheme.onSurfaceVariant,
                            textAlign = TextAlign.Center,
                            modifier = Modifier.tagged("deals-no-pipeline"),
                        )
                    }
                }
                else -> PullToRefreshBox(isRefreshing = loader.refreshing, onRefresh = loader::refresh, modifier = Modifier.fillMaxSize()) {
                    val term = search.trim().lowercase()
                    val shown = if (term.isEmpty()) {
                        board.deals
                    } else {
                        board.deals.filter { it.name.lowercase().contains(term) || it.companyName.orEmpty().lowercase().contains(term) }
                    }
                    LazyRow(Modifier.fillMaxSize(), contentPadding = PaddingValues(vertical = Tokens.Spacing.m)) {
                        items(pipeline.stages, key = { it.id }) { stage ->
                            StageColumn(
                                stage = stage,
                                deals = shown.filter { it.stageId == stage.id },
                                currency = board.currency,
                                onOpen = { nav.open(CrmRoute.Deal(it.id, it.name)) },
                                onMove = { moving = it },
                                onAdd = { startCreate(stage.id) },
                            )
                        }
                    }
                }
            }
        }
        if (pipeline != null) {
            FloatingActionButton(
                onClick = { startCreate(pipeline.stages.firstOrNull()?.id) },
                modifier = Modifier.align(Alignment.BottomEnd).padding(Tokens.Spacing.l).tagged("deal-new"),
            ) {
                Icon(Icons.Outlined.Add, contentDescription = stringResource(R.string.weldcrm_deals_new_deal))
            }
        }
    }

    if (pickingPipeline && board != null) {
        OptionSheet(
            title = stringResource(R.string.weldcrm_deals_pipeline),
            options = board.pipelines.map { SheetOption(it.id, it.name, it.color?.let { color -> hexColor(color) }) },
            selected = setOfNotNull(pipeline?.id),
            onSelect = { id ->
                pickingPipeline = false
                if (id != null && id != pipeline?.id) selected = id
            },
            onDismiss = { pickingPipeline = false },
        )
    }
    moving?.let { deal ->
        OptionSheet(
            title = stringResource(R.string.weldcrm_deals_move_to, deal.name),
            options = pipeline?.stages.orEmpty().map { SheetOption(it.id, it.name, hexColor(it.color, DEFAULT_STAGE_COLOR)) },
            selected = setOfNotNull(deal.stageId),
            onSelect = { stageId -> moveDeal(deal, stageId) },
            onDismiss = { moving = null },
        )
    }
}

/** The pipeline on display; opens the picker when there is more than one. */
@Composable
private fun PipelineButton(board: DealBoard, onClick: () -> Unit) {
    val pipeline = board.pipeline
    val label = stringResource(R.string.weldcrm_deals_pipeline)
    val several = board.pipelines.size > 1
    val shape = MaterialTheme.shapes.small
    Row(
        Modifier.padding(horizontal = Tokens.Spacing.l, vertical = Tokens.Spacing.xs)
            .widthIn(max = 320.dp)
            .border(1.dp, MaterialTheme.colorScheme.outlineVariant, shape)
            .clickable(enabled = several, onClick = onClick)
            .padding(horizontal = Tokens.Spacing.m, vertical = 7.dp)
            .tagged("deals-pipeline")
            .semantics(mergeDescendants = true) { contentDescription = "$label: ${pipeline?.name.orEmpty()}" },
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(Tokens.Spacing.s),
    ) {
        pipeline?.color?.let { Dot(hexColor(it), size = 10.dp) }
        Text(pipeline?.name.orEmpty(), style = MaterialTheme.typography.titleSmall, maxLines = 1, overflow = TextOverflow.Ellipsis, modifier = Modifier.weight(1f, fill = false))
        if (several) Icon(Icons.Outlined.ExpandMore, contentDescription = null, tint = MaterialTheme.colorScheme.onSurfaceVariant, modifier = Modifier.size(16.dp))
    }
}

/** One stage: its name, total and count, its deals as cards and "Add deal". */
@Composable
private fun StageColumn(stage: PipelineStage, deals: List<Deal>, currency: String, onOpen: (Deal) -> Unit, onMove: (Deal) -> Unit, onAdd: () -> Unit) {
    val sum = CrmLogic.sumInCurrency(deals, currency).total
    val total = if (sum > 0) formatMoney(sum, currency, compact = true) else null
    Column(Modifier.width(280.dp).fillMaxHeight().padding(horizontal = Tokens.Spacing.m).tagged("deal-column")) {
        Row(
            Modifier.fillMaxWidth().padding(start = Tokens.Spacing.xs, end = Tokens.Spacing.xs, bottom = Tokens.Spacing.m),
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.spacedBy(Tokens.Spacing.s),
        ) {
            Dot(hexColor(stage.color, DEFAULT_STAGE_COLOR), size = 10.dp)
            Text(stage.name, style = MaterialTheme.typography.titleSmall, maxLines = 1, overflow = TextOverflow.Ellipsis, modifier = Modifier.weight(1f))
            Text(
                listOfNotNull(total, deals.size.toString()).joinToString(" · "),
                style = MaterialTheme.typography.labelMedium,
                color = MaterialTheme.colorScheme.onSurfaceVariant,
                modifier = Modifier.tagged("deal-column-total"),
            )
        }
        LazyColumn(Modifier.fillMaxSize(), contentPadding = PaddingValues(bottom = 96.dp)) {
            items(deals, key = { it.id }) { deal ->
                DealCard(deal, currency, onClick = { onOpen(deal) }, onLongClick = { onMove(deal) })
            }
            item("add") {
                val addLabel = stringResource(R.string.weldcrm_deals_add_deal)
                Row(
                    Modifier.fillMaxWidth().padding(bottom = Tokens.Spacing.xl)
                        .border(1.dp, MaterialTheme.colorScheme.outlineVariant, MaterialTheme.shapes.small)
                        .clickable(onClick = onAdd)
                        .padding(vertical = 10.dp)
                        .tagged("deal-add")
                        .semantics(mergeDescendants = true) { contentDescription = "$addLabel: ${stage.name}" },
                    verticalAlignment = Alignment.CenterVertically,
                    horizontalArrangement = Arrangement.spacedBy(6.dp, Alignment.CenterHorizontally),
                ) {
                    Icon(Icons.Outlined.Add, contentDescription = null, tint = MaterialTheme.colorScheme.onSurfaceVariant, modifier = Modifier.size(18.dp))
                    Text(addLabel, style = MaterialTheme.typography.labelLarge, color = MaterialTheme.colorScheme.onSurfaceVariant)
                }
            }
        }
    }
}

/** A deal on the board: its name, company, value and closing date; a long press moves it. */
@OptIn(ExperimentalFoundationApi::class)
@Composable
private fun DealCard(deal: Deal, currency: String, onClick: () -> Unit, onLongClick: () -> Unit) {
    val amount = CrmLogic.toNumber(deal.value)
    val moveHint = stringResource(R.string.weldcrm_deals_long_press_hint)
    val shape = MaterialTheme.shapes.small
    Column(
        Modifier.fillMaxWidth().padding(bottom = Tokens.Spacing.s)
            .border(1.dp, MaterialTheme.colorScheme.outlineVariant, shape)
            .combinedClickable(onClick = onClick, onLongClick = onLongClick, onLongClickLabel = moveHint)
            .padding(Tokens.Spacing.m)
            .tagged("deal-card")
            .semantics(mergeDescendants = true) { contentDescription = deal.name },
        verticalArrangement = Arrangement.spacedBy(10.dp),
    ) {
        CardLine(Icons.Outlined.Description, deal.name, MaterialTheme.colorScheme.onSurface, FontWeight.Medium)
        if (!deal.companyName.isNullOrEmpty()) CardLine(Icons.Outlined.Business, deal.companyName, MaterialTheme.colorScheme.onSurfaceVariant)
        if (amount != 0.0) {
            CardLine(Icons.Outlined.AttachMoney, formatMoney(amount, deal.currency ?: currency), MaterialTheme.colorScheme.onSurface)
        } else {
            CardLine(Icons.Outlined.AttachMoney, stringResource(R.string.weldcrm_deals_set_value), CARD_ICON.current())
        }
        CardLine(Icons.Outlined.CalendarToday, dealDay(deal.expectedCloseDate) ?: stringResource(R.string.weldcrm_deals_no_date), MaterialTheme.colorScheme.onSurface)
    }
}

@Composable
private fun CardLine(icon: ImageVector, text: String, color: Color, weight: FontWeight? = null) {
    Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(Tokens.Spacing.s)) {
        Icon(icon, contentDescription = null, tint = CARD_ICON.current(), modifier = Modifier.size(16.dp))
        Text(text, style = MaterialTheme.typography.bodyMedium, fontWeight = weight, color = color, maxLines = 1, overflow = TextOverflow.Ellipsis)
    }
}
