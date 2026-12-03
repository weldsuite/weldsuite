package com.weldsuite.weldagent.ui

import androidx.compose.runtime.Composable
import androidx.compose.ui.res.stringResource
import com.weldsuite.weldagent.AgentRepository
import com.weldsuite.weldagent.AgentRoute
import com.weldsuite.weldagent.R

/** Every agent's latest runs, newest first: what ran, why, when and how it went. */
@Composable
fun ActivityScreen(repository: AgentRepository, open: (AgentRoute) -> Unit) {
    val model = rememberLoad("activity") {
        val agents = repository.agents()
        repository.recentRuns(agents, agentLimit = agents.size, perAgent = 20, limit = 50)
    }
    Page(
        title = stringResource(R.string.weldagent_activity_title),
        refreshing = model.refreshing,
        onRefresh = model::refresh,
        tag = "activity",
    ) {
        query(model.state, model::load) { runs ->
            if (runs.isEmpty()) {
                empty(R.string.weldagent_activity_empty_title, R.string.weldagent_activity_empty_sub)
            } else {
                runs.forEach { run ->
                    item("run-${run.id}") { RunRow(run, showTrigger = true) { open(AgentRoute.Agent(run.agentId)) } }
                }
            }
        }
    }
}
