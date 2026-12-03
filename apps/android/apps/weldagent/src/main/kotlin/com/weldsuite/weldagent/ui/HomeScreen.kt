package com.weldsuite.weldagent.ui

import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.outlined.Chat
import androidx.compose.material.icons.outlined.Add
import androidx.compose.material.icons.outlined.AutoAwesome
import androidx.compose.material.icons.outlined.SmartToy
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.runtime.Composable
import androidx.compose.ui.Modifier
import androidx.compose.ui.res.pluralStringResource
import androidx.compose.ui.res.stringResource
import com.weldsuite.weldagent.AgentItem
import com.weldsuite.weldagent.AgentLogic
import com.weldsuite.weldagent.AgentRepository
import com.weldsuite.weldagent.AgentRoute
import com.weldsuite.weldagent.ChatItem
import com.weldsuite.weldagent.Credits
import com.weldsuite.weldagent.R
import com.weldsuite.weldagent.RunItem
import kotlinx.coroutines.async
import kotlinx.coroutines.coroutineScope
import org.weldsuite.ui.tagged

/** What Home shows. A wallet or agent list that doesn't load leaves its tile empty; the chats must load. */
data class HomeData(val credits: Credits?, val chats: List<ChatItem>, val agents: List<AgentItem>, val runs: List<RunItem>)

/**
 * Home, as the Expo app's: the credits, agents and chats tiles, the ways to
 * start a chat or an agent, the latest chats and the latest runs.
 */
@Composable
fun HomeScreen(repository: AgentRepository, open: (AgentRoute) -> Unit) {
    val model = rememberLoad("home") {
        coroutineScope {
            val credits = async { runCatching { repository.credits() }.getOrNull() }
            val chats = async { repository.chats(20) }
            val agents = async { runCatching { repository.agents() }.getOrDefault(emptyList()) }
            val agentList = agents.await()
            HomeData(credits.await(), chats.await(), agentList, repository.recentRuns(agentList, agentLimit = 8, perAgent = 5, limit = 8))
        }
    }
    val state = model.state
    Page(
        title = stringResource(R.string.weldagent_home_title),
        refreshing = model.refreshing,
        onRefresh = model::refresh,
        tag = "home",
        actions = {
            IconButton(onClick = { open(AgentRoute.NewChat) }, modifier = Modifier.tagged("home-new-chat")) {
                Icon(Icons.Outlined.Add, contentDescription = stringResource(R.string.weldagent_home_new_chat))
            }
        },
    ) {
        query(state, model::load) { data ->
            item("kpis") { HomeTiles(data, open) }
            item("start-label") { SectionLabel(stringResource(R.string.weldagent_home_new_chat)) }
            item("start-chat") {
                ListRow(
                    title = stringResource(R.string.weldagent_home_new_chat),
                    subtitle = stringResource(R.string.weldagent_home_new_chat_sub),
                    leading = { IconTile(Icons.Outlined.AutoAwesome) },
                    tag = "row-new-chat",
                    onClick = { open(AgentRoute.NewChat) },
                )
            }
            item("start-agent") {
                ListRow(
                    title = stringResource(R.string.weldagent_home_new_agent),
                    subtitle = stringResource(R.string.weldagent_agents_empty_sub),
                    leading = { IconTile(Icons.Outlined.SmartToy) },
                    tag = "row-new-agent",
                    onClick = { open(AgentRoute.NewAgent) },
                )
            }
            item("chats-label") { SectionLabel(stringResource(R.string.weldagent_home_recent_chats)) }
            if (data.chats.isEmpty()) {
                empty(R.string.weldagent_home_empty_chats, R.string.weldagent_home_empty_chats_sub, "empty-chats")
            } else {
                data.chats.take(8).forEach { chat ->
                    item("chat-${chat.id}") {
                        ListRow(
                            title = AgentLogic.chatName(chat.name) ?: stringResource(R.string.weldagent_chat_new_title),
                            subtitle = agoText(chat.lastMessageAt),
                            leading = { IconTile(Icons.AutoMirrored.Outlined.Chat) },
                            tag = "chat-${chat.id}",
                            onClick = { open(AgentRoute.Chat(chat.id)) },
                        )
                    }
                }
            }
            item("runs-label") { SectionLabel(stringResource(R.string.weldagent_home_recent_runs)) }
            if (data.runs.isEmpty()) {
                empty(R.string.weldagent_home_empty_runs, R.string.weldagent_home_empty_runs_sub, "empty-runs")
            } else {
                data.runs.forEach { run ->
                    item("run-${run.id}") { RunRow(run, showTrigger = false) { open(AgentRoute.Agent(run.agentId)) } }
                }
            }
        }
    }
}

@Composable
private fun HomeTiles(data: HomeData, open: (AgentRoute) -> Unit) {
    val credits = data.credits
    val dash = stringResource(R.string.weldagent_common_dash)
    val creditsSub = when {
        credits == null -> null
        credits.isExhausted -> stringResource(R.string.weldagent_home_credits_empty)
        credits.isLow -> stringResource(R.string.weldagent_home_credits_low)
        else -> pluralStringResource(R.plurals.weldagent_home_credits_sub, credits.currentBalance, credits.currentBalance)
    }
    KpiGrid(count = 3) { index, modifier ->
        when (index) {
            0 -> KpiCard(
                label = stringResource(R.string.weldagent_home_credits),
                value = credits?.currentBalance?.toString() ?: dash,
                sub = creditsSub,
                warn = credits != null && (credits.isExhausted || credits.isLow),
                tag = "kpi-credits",
                modifier = modifier,
                onClick = { open(AgentRoute.Credits) },
            )
            1 -> KpiCard(
                label = stringResource(R.string.weldagent_tabs_agents),
                value = data.agents.size.toString(),
                tag = "kpi-agents",
                modifier = modifier,
                onClick = { open(AgentRoute.Agents) },
            )
            else -> KpiCard(
                label = stringResource(R.string.weldagent_home_recent_chats),
                value = data.chats.size.toString(),
                tag = "kpi-chats",
                modifier = modifier,
                onClick = { open(AgentRoute.NewChat) },
            )
        }
    }
}

/** A run in a list: the agent, what it did, when and what started it, and how it went. */
@Composable
fun RunRow(run: RunItem, showTrigger: Boolean, title: String = run.agentName, onClick: (() -> Unit)?) {
    val time = agoText(run.createdAt)
    ListRow(
        title = title,
        subtitle = runSummary(run),
        meta = if (showTrigger) "${triggerText(run.triggerType)} · $time" else time,
        leading = { IconTile(if (AgentLogic.trigger(run.triggerType) == com.weldsuite.weldagent.RunTrigger.Chat) Icons.Outlined.AutoAwesome else Icons.Outlined.SmartToy) },
        badge = { RunBadge(run.status) },
        tag = "run-${run.id}",
        onClick = onClick,
    )
}
