package com.weldsuite.weldagent.ui

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.outlined.Savings
import androidx.compose.material.icons.outlined.SmartToy
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.alpha
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.LocalUriHandler
import androidx.compose.ui.res.stringResource
import com.weldsuite.weldagent.AgentItem
import com.weldsuite.weldagent.AgentLogic
import com.weldsuite.weldagent.AgentRepository
import com.weldsuite.weldagent.Credits
import com.weldsuite.weldagent.R
import kotlinx.coroutines.async
import kotlinx.coroutines.coroutineScope
import kotlinx.coroutines.launch
import org.weldsuite.core.AppEnvironment
import org.weldsuite.core.apiErrorMessage
import org.weldsuite.ui.OutlinedButton
import org.weldsuite.ui.Tokens
import org.weldsuite.ui.tagged

/** The agents a chat can start with, and the wallet that pays for it. */
data class NewChatData(val agents: List<AgentItem>, val credits: Credits?)

/**
 * Who should reply: the workspace's agents that aren't drafts. A chat
 * without an agent isn't offered: the server can't answer one yet (see the
 * report of the native port). Without credits nothing can be started, and
 * the way to buy them is shown instead.
 */
@Composable
fun ChatNewScreen(
    env: AppEnvironment,
    repository: AgentRepository,
    onBack: () -> Unit,
    onNewAgent: () -> Unit,
    onCreated: (String) -> Unit,
    notify: (String) -> Unit,
) {
    val model = rememberLoad("chat-new") {
        coroutineScope {
            val credits = async { runCatching { repository.credits() }.getOrNull() }
            val agents = runCatching { repository.agents("active") }.getOrElse { repository.agents() }
            NewChatData(agents.filter { it.status != "draft" }, credits.await())
        }
    }
    val context = LocalContext.current
    val uri = LocalUriHandler.current
    val scope = rememberCoroutineScope()
    var starting by remember { mutableStateOf(false) }
    val canTopUp = env.isAvailable(CREDIT_TOP_UP)

    fun start(agentId: String) {
        if (starting) return
        starting = true
        scope.launch {
            runCatching { repository.createChat(agentId) }
                .onSuccess { onCreated(it.id) }
                .onFailure { notify(context.getString(apiErrorMessage(it))) }
            starting = false
        }
    }

    Page(
        title = stringResource(R.string.weldagent_chat_new_title),
        refreshing = model.refreshing,
        onRefresh = model::refresh,
        tag = "chat-new",
        onBack = onBack,
    ) {
        query(model.state, model::load) { data ->
            val blocked = AgentLogic.outOfCredits(data.credits)
            if (blocked) {
                item("credits") {
                    Panel(null, tag = "chat-new-credits") {
                        Row(horizontalArrangement = Arrangement.spacedBy(Tokens.Spacing.m), verticalAlignment = Alignment.Top) {
                            IconTile(Icons.Outlined.Savings)
                            Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(Tokens.Spacing.s)) {
                                Text(stringResource(R.string.weldagent_chat_needs_credits), style = MaterialTheme.typography.bodyMedium)
                                if (canTopUp) {
                                    OutlinedButton(onClick = { uri.openUri(AgentLogic.topUpUrl(env.serverOrigin)) }, modifier = Modifier.tagged("chat-new-top-up")) {
                                        Text(stringResource(R.string.weldagent_credits_top_up_web))
                                    }
                                }
                            }
                        }
                    }
                }
            }
            item("agents-label") { SectionLabel(stringResource(R.string.weldagent_chat_your_agents)) }
            if (data.agents.isEmpty()) {
                empty(R.string.weldagent_agents_empty_title, R.string.weldagent_agents_empty_sub)
                item("create-agent") {
                    OutlinedButton(onClick = onNewAgent, modifier = Modifier.fillMaxWidth().padding(horizontal = Tokens.Spacing.l).tagged("chat-new-create-agent")) {
                        Text(stringResource(R.string.weldagent_home_new_agent))
                    }
                }
            } else {
                data.agents.forEach { agent ->
                    item("agent-${agent.id}") {
                        // Dimmed and inert without credits to spend.
                        ListRow(
                            title = agent.name.ifBlank { stringResource(R.string.weldagent_agents_untitled) },
                            subtitle = agent.description ?: stringResource(R.string.weldagent_chat_pick_agent),
                            leading = { IconTile(Icons.Outlined.SmartToy) },
                            tag = "chat-new-agent-${agent.id}",
                            enabled = !blocked && !starting,
                            modifier = if (blocked) Modifier.alpha(0.5f) else Modifier,
                            onClick = { start(agent.id) },
                        )
                    }
                }
            }
        }
    }
}
