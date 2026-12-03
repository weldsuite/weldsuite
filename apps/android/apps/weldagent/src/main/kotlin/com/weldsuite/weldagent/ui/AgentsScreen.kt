package com.weldsuite.weldagent.ui

import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.outlined.Add
import androidx.compose.material.icons.outlined.Search
import androidx.compose.material.icons.outlined.SmartToy
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.res.stringResource
import com.weldsuite.weldagent.AgentItem
import com.weldsuite.weldagent.AgentLogic
import com.weldsuite.weldagent.AgentRepository
import com.weldsuite.weldagent.AgentRoute
import com.weldsuite.weldagent.R
import org.weldsuite.ui.Tokens
import org.weldsuite.ui.tagged

/** The workspace's agents, with a search over their names and descriptions. */
@Composable
fun AgentsScreen(repository: AgentRepository, open: (AgentRoute) -> Unit) {
    val model = rememberLoad("agents") { repository.agents() }
    var search by rememberSaveable { mutableStateOf("") }
    Page(
        title = stringResource(R.string.weldagent_agents_title),
        refreshing = model.refreshing,
        onRefresh = model::refresh,
        tag = "agents",
        actions = {
            IconButton(onClick = { open(AgentRoute.NewAgent) }, modifier = Modifier.tagged("agents-new")) {
                Icon(Icons.Outlined.Add, contentDescription = stringResource(R.string.weldagent_agents_create_button))
            }
        },
        header = {
            OutlinedTextField(
                value = search,
                onValueChange = { search = it },
                placeholder = { Text(stringResource(R.string.weldagent_agents_search_placeholder)) },
                leadingIcon = { Icon(Icons.Outlined.Search, contentDescription = null) },
                singleLine = true,
                modifier = Modifier.fillMaxWidth().padding(horizontal = Tokens.Spacing.l, vertical = Tokens.Spacing.s).tagged("agents-search"),
            )
        },
    ) {
        query(model.state, model::load) { agents ->
            val shown = AgentLogic.search(agents, search)
            when {
                agents.isEmpty() -> empty(R.string.weldagent_agents_empty_title, R.string.weldagent_agents_empty_sub)
                shown.isEmpty() -> empty(R.string.weldagent_agents_no_results_title, key = "no-results")
                else -> shown.forEach { agent -> item("agent-${agent.id}") { AgentRow(agent) { open(AgentRoute.Agent(agent.id)) } } }
            }
        }
    }
}

/**
 * An agent in the list, as the platform's: its name, its description (or
 * "Ready to chat"), when it last ran and how often, and its badge.
 */
@Composable
fun AgentRow(agent: AgentItem, onClick: () -> Unit) {
    ListRow(
        title = agent.name.ifBlank { stringResource(R.string.weldagent_agents_untitled) },
        subtitle = agent.description ?: stringResource(R.string.weldagent_agents_ready_preview),
        meta = stringResource(R.string.weldagent_agents_last_run, agoText(agent.lastRunAt)),
        trailing = runsText(agent.totalRuns),
        leading = { IconTile(Icons.Outlined.SmartToy) },
        badge = { AgentBadgeView(agent) },
        tag = "agent-${agent.id}",
        onClick = onClick,
    )
}
