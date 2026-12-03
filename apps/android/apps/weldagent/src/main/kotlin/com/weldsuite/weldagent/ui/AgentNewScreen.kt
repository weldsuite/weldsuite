package com.weldsuite.weldagent.ui

import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.focus.FocusRequester
import androidx.compose.ui.focus.focusRequester
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.res.stringResource
import com.weldsuite.weldagent.AgentRepository
import com.weldsuite.weldagent.R
import kotlinx.coroutines.launch
import org.weldsuite.core.apiErrorMessage
import org.weldsuite.ui.Button
import org.weldsuite.ui.Tokens
import org.weldsuite.ui.tagged

/** A new agent: a name is all it needs; its instructions and permissions follow on its own screen. */
@Composable
fun AgentNewScreen(repository: AgentRepository, onBack: () -> Unit, onCreated: (String) -> Unit, notify: (String) -> Unit) {
    var name by rememberSaveable { mutableStateOf("") }
    var saving by remember { mutableStateOf(false) }
    val scope = rememberCoroutineScope()
    val context = LocalContext.current
    val focus = remember { FocusRequester() }
    LaunchedEffect(Unit) { focus.requestFocus() }

    fun create() {
        val trimmed = name.trim()
        if (trimmed.isEmpty() || saving) return
        saving = true
        scope.launch {
            runCatching { repository.createAgent(trimmed.take(255)) }
                .onSuccess { onCreated(it.id) }
                .onFailure { notify(context.getString(apiErrorMessage(it))) }
            saving = false
        }
    }

    Column(Modifier.fillMaxSize().tagged("agent-new")) {
        BackBar(stringResource(R.string.weldagent_agent_new_title), onBack)
        Panel(stringResource(R.string.weldagent_agent_detail_name)) {
            OutlinedTextField(
                value = name,
                onValueChange = { name = it },
                placeholder = { Text(stringResource(R.string.weldagent_agent_detail_name_placeholder)) },
                singleLine = true,
                modifier = Modifier.fillMaxWidth().focusRequester(focus).tagged("agent-new-name"),
            )
        }
        Button(
            onClick = ::create,
            enabled = name.isNotBlank() && !saving,
            modifier = Modifier.fillMaxWidth().padding(Tokens.Spacing.l).tagged("agent-new-create"),
        ) { Text(stringResource(R.string.weldagent_agent_new_create)) }
    }
}
