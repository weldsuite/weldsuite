package com.weldsuite.weldagent.ui

import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.ButtonDefaults
import androidx.compose.material3.Checkbox
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.semantics.testTagsAsResourceId
import androidx.compose.ui.unit.dp
import com.weldsuite.weldagent.AgentItem
import com.weldsuite.weldagent.AgentLogic
import com.weldsuite.weldagent.AgentRepository
import com.weldsuite.weldagent.R
import com.weldsuite.weldagent.RunItem
import com.weldsuite.weldagent.ToolItem
import kotlinx.coroutines.async
import kotlinx.coroutines.coroutineScope
import kotlinx.coroutines.launch
import org.weldsuite.core.AppEnvironment
import org.weldsuite.core.apiErrorMessage
import org.weldsuite.ui.Button
import org.weldsuite.ui.OutlinedButton
import org.weldsuite.ui.Tokens
import org.weldsuite.ui.tagged

/** The server's feature for running agents; an install without AI has none. */
const val AGENT_AI = "agent-ai"

/** An agent and what its screen needs alongside: the permissions it may get, the tool catalog, its runs. */
data class AgentDetail(val agent: AgentItem, val grantable: List<String>, val tools: List<ToolItem>, val runs: List<RunItem>)

/** What the screen edits, apart from the agent as last saved. */
private data class AgentForm(val name: String, val description: String, val systemPrompt: String, val permissions: List<String>) {
    companion object {
        fun of(agent: AgentItem) = AgentForm(agent.name, agent.description.orEmpty(), agent.systemPrompt, agent.permissions)
    }
}

/**
 * One agent, as the Expo app's: its name, description and instructions,
 * the permissions it holds and the tools they unlock, what events run it,
 * running it now, its runs, and save, activate or pause, and delete. An
 * agent the person may not change is shown, not edited.
 */
@Composable
fun AgentDetailScreen(
    env: AppEnvironment,
    repository: AgentRepository,
    id: String,
    onBack: () -> Unit,
    onOpenChat: (String) -> Unit,
    notify: (String) -> Unit,
) {
    val model = rememberLoad("agent-$id") {
        coroutineScope {
            val agent = async { repository.agent(id) }
            val grantable = async { repository.grantablePermissions() }
            val tools = async { repository.tools() }
            val loaded = agent.await()
            AgentDetail(loaded, grantable.await(), tools.await(), repository.runs(id, loaded.name, 20))
        }
    }
    val context = LocalContext.current
    val scope = rememberCoroutineScope()
    var form by remember { mutableStateOf<AgentForm?>(null) }
    var busy by remember { mutableStateOf(false) }
    var running by remember { mutableStateOf(false) }
    var runMessage by remember { mutableStateOf("") }
    var confirmDelete by remember { mutableStateOf(false) }
    val data = model.state.data
    val saved = stringResource(R.string.weldagent_agent_detail_saved)
    LaunchedEffect(data?.agent?.id) { if (form == null && data != null) form = AgentForm.of(data.agent) }

    fun failed(error: Throwable) = notify(context.getString(apiErrorMessage(error)))

    fun act(block: suspend () -> AgentItem) {
        if (busy) return
        busy = true
        scope.launch {
            runCatching { block() }
                .onSuccess { saved -> model.update { it.copy(agent = saved) } }
                .onFailure(::failed)
            busy = false
        }
    }

    Page(
        title = data?.agent?.name?.ifBlank { null } ?: stringResource(if (data == null) R.string.weldagent_agent_detail_title else R.string.weldagent_agents_untitled),
        refreshing = model.refreshing,
        onRefresh = model::refresh,
        tag = "agent-detail",
        onBack = onBack,
    ) {
        query(model.state, model::load) { detail ->
            val agent = detail.agent
            val edit = form ?: AgentForm.of(agent)
            val editable = agent.canEdit
            item("badge") {
                Row(Modifier.padding(horizontal = Tokens.Spacing.l, vertical = Tokens.Spacing.s), verticalAlignment = Alignment.CenterVertically) {
                    AgentBadgeView(agent)
                }
            }
            if (!editable) item("read-only") { Hint(stringResource(R.string.weldagent_agent_detail_read_only), Modifier.padding(horizontal = Tokens.Spacing.l)) }
            item("name") {
                Panel(stringResource(R.string.weldagent_agent_detail_name)) {
                    OutlinedTextField(
                        value = edit.name,
                        onValueChange = { form = edit.copy(name = it) },
                        placeholder = { Text(stringResource(R.string.weldagent_agent_detail_name_placeholder)) },
                        singleLine = true,
                        enabled = editable,
                        modifier = Modifier.fillMaxWidth().tagged("agent-name"),
                    )
                    OutlinedTextField(
                        value = edit.description,
                        onValueChange = { form = edit.copy(description = it.take(2000)) },
                        label = { Text(stringResource(R.string.weldagent_agent_detail_description)) },
                        placeholder = { Text(stringResource(R.string.weldagent_agent_detail_description_placeholder)) },
                        enabled = editable,
                        modifier = Modifier.fillMaxWidth().tagged("agent-description"),
                    )
                }
            }
            item("instructions") {
                Panel(stringResource(R.string.weldagent_agent_detail_instructions)) {
                    OutlinedTextField(
                        value = edit.systemPrompt,
                        onValueChange = { form = edit.copy(systemPrompt = it.take(20_000)) },
                        placeholder = { Text(stringResource(R.string.weldagent_agent_detail_instructions_placeholder)) },
                        enabled = editable,
                        minLines = 5,
                        modifier = Modifier.fillMaxWidth().heightIn(min = 120.dp).tagged("agent-instructions"),
                    )
                }
            }
            item("permissions") {
                Panel(stringResource(R.string.weldagent_agent_detail_permissions)) {
                    Hint(stringResource(R.string.weldagent_agent_detail_permissions_hint))
                    detail.grantable.forEach { key ->
                        val on = key in edit.permissions
                        Row(
                            Modifier
                                .fillMaxWidth()
                                .clickable(enabled = editable) {
                                    form = edit.copy(permissions = if (on) edit.permissions - key else edit.permissions + key)
                                }
                                .tagged("permission-$key"),
                            verticalAlignment = Alignment.CenterVertically,
                        ) {
                            Checkbox(checked = on, onCheckedChange = null, enabled = editable)
                            Text(key, style = MaterialTheme.typography.bodyMedium, modifier = Modifier.padding(start = Tokens.Spacing.s))
                        }
                    }
                }
            }
            item("tools") {
                Panel(stringResource(R.string.weldagent_agent_detail_tools), tag = "agent-tools") {
                    val unlocked = AgentLogic.unlockedTools(detail.tools, edit.permissions)
                    if (unlocked.isEmpty()) {
                        Hint(stringResource(R.string.weldagent_agent_detail_no_tools))
                    } else {
                        unlocked.forEach { tool ->
                            Column(Modifier.padding(vertical = 2.dp)) {
                                Text(tool.name, style = MaterialTheme.typography.bodyMedium)
                                tool.description?.let { Hint(it) }
                            }
                        }
                    }
                }
            }
            item("events") {
                Panel(stringResource(R.string.weldagent_agent_detail_event_subscriptions)) {
                    if (agent.eventSubscriptions.isEmpty()) {
                        Text(stringResource(org.weldsuite.core.R.string.core_common_none), style = MaterialTheme.typography.bodyMedium)
                    } else {
                        Chips(agent.eventSubscriptions)
                    }
                }
            }
            if (env.isAvailable(AGENT_AI) && editable) {
                item("run") {
                    Panel(stringResource(R.string.weldagent_agent_detail_run_now)) {
                        OutlinedTextField(
                            value = runMessage,
                            onValueChange = { runMessage = it.take(20_000) },
                            placeholder = { Text(stringResource(R.string.weldagent_agent_detail_run_prompt_placeholder)) },
                            enabled = !running,
                            modifier = Modifier.fillMaxWidth().tagged("agent-run-message"),
                        )
                        Button(
                            onClick = {
                                running = true
                                scope.launch {
                                    runCatching { repository.run(id, runMessage) }
                                        .onSuccess { ok ->
                                            notify(context.getString(if (ok) R.string.weldagent_agent_detail_run_succeeded else R.string.weldagent_agent_detail_run_failed))
                                            if (ok) runMessage = ""
                                        }
                                        .onFailure(::failed)
                                    runCatching { repository.runs(id, agent.name, 20) }.onSuccess { runs -> model.update { it.copy(runs = runs) } }
                                    running = false
                                }
                            },
                            enabled = !running,
                            modifier = Modifier.fillMaxWidth().tagged("agent-run"),
                        ) { Text(stringResource(if (running) R.string.weldagent_common_running else R.string.weldagent_common_run_now)) }
                    }
                }
            }
            item("runs-label") { SectionLabel(stringResource(R.string.weldagent_agent_detail_runs)) }
            if (detail.runs.isEmpty()) {
                item("no-runs") { Hint(stringResource(R.string.weldagent_agent_detail_no_runs), Modifier.padding(horizontal = Tokens.Spacing.l)) }
            } else {
                detail.runs.forEach { run -> item("run-${run.id}") { RunRow(run, showTrigger = false, title = triggerText(run.triggerType), onClick = null) } }
            }
            item("actions") {
                Column(Modifier.fillMaxWidth().padding(Tokens.Spacing.l), verticalArrangement = Arrangement.spacedBy(Tokens.Spacing.s)) {
                    if (agent.status == "active") {
                        OutlinedButton(
                            onClick = {
                                scope.launch {
                                    runCatching { repository.createChat(agent.id) }.onSuccess { onOpenChat(it.id) }.onFailure(::failed)
                                }
                            },
                            modifier = Modifier.fillMaxWidth().tagged("agent-chat"),
                        ) { Text(stringResource(R.string.weldagent_agent_detail_chat)) }
                    }
                    if (editable) {
                        Button(
                            onClick = {
                                act {
                                    repository.updateAgent(
                                        id = agent.id,
                                        name = edit.name.trim().ifEmpty { agent.name }.take(255),
                                        description = edit.description.trim(),
                                        systemPrompt = edit.systemPrompt,
                                        permissions = edit.permissions,
                                    ).also { form = AgentForm.of(it); notify(saved) }
                                }
                            },
                            enabled = !busy,
                            modifier = Modifier.fillMaxWidth().tagged("agent-save"),
                        ) { Text(stringResource(R.string.weldagent_agent_detail_save)) }
                        if (agent.status == "active") {
                            OutlinedButton(onClick = { act { repository.pause(agent.id) } }, enabled = !busy, modifier = Modifier.fillMaxWidth().tagged("agent-pause")) {
                                Text(stringResource(R.string.weldagent_common_pause))
                            }
                        } else {
                            OutlinedButton(onClick = { act { repository.activate(agent.id) } }, enabled = !busy, modifier = Modifier.fillMaxWidth().tagged("agent-activate")) {
                                Text(stringResource(R.string.weldagent_common_activate))
                            }
                        }
                        OutlinedButton(
                            onClick = { confirmDelete = true },
                            enabled = !busy,
                            colors = ButtonDefaults.outlinedButtonColors(contentColor = Tokens.Status.danger.current()),
                            modifier = Modifier.fillMaxWidth().tagged("agent-delete"),
                        ) { Text(stringResource(R.string.weldagent_agent_detail_delete)) }
                    }
                }
            }
        }
    }

    if (confirmDelete) {
        AlertDialog(
            onDismissRequest = { confirmDelete = false },
            // A dialog is its own window: test tags become resource ids again here.
            modifier = Modifier.semantics { testTagsAsResourceId = true },
            title = { Text(stringResource(R.string.weldagent_agent_detail_delete)) },
            text = { Text(stringResource(R.string.weldagent_agent_detail_delete_confirm)) },
            confirmButton = {
                TextButton(
                    onClick = {
                        confirmDelete = false
                        busy = true
                        scope.launch {
                            runCatching { repository.delete(id) }.onSuccess { onBack() }.onFailure(::failed)
                            busy = false
                        }
                    },
                    colors = ButtonDefaults.textButtonColors(contentColor = Tokens.Status.danger.current()),
                    modifier = Modifier.tagged("confirm-delete"),
                ) { Text(stringResource(org.weldsuite.core.R.string.core_common_delete)) }
            },
            dismissButton = {
                TextButton(onClick = { confirmDelete = false }) { Text(stringResource(org.weldsuite.core.R.string.core_common_cancel)) }
            },
        )
    }
}
