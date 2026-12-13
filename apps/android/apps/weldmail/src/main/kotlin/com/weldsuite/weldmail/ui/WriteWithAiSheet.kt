package com.weldsuite.weldmail.ui

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ExperimentalLayoutApi
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.imePadding
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.FilterChip
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.material3.rememberModalBottomSheetState
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.focus.FocusRequester
import androidx.compose.ui.focus.focusRequester
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.unit.dp
import com.weldsuite.weldmail.MailAiProblem
import com.weldsuite.weldmail.MailAiRewrite
import com.weldsuite.weldmail.MailAiText
import com.weldsuite.weldmail.MailAiTone
import com.weldsuite.weldmail.R
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.launch
import org.weldsuite.core.R as CoreR
import org.weldsuite.ui.Button
import org.weldsuite.ui.ModalBottomSheet
import org.weldsuite.ui.Tokens
import org.weldsuite.ui.tagged

/**
 * "Write with AI", from the composer's sparkle: a reply (or a new email) from
 * a few words in a chosen tone, or a rewrite of what the person wrote. What it
 * writes replaces the body; the composer offers Undo.
 *
 * [replying]: answering a message, so the prompt may stay empty and the tones
 * are a reply's. [written]: what the person wrote so far; empty, no rewrites.
 */
@OptIn(ExperimentalMaterial3Api::class, ExperimentalLayoutApi::class)
@Composable
fun WriteWithAiSheet(
    replying: Boolean,
    written: String,
    write: suspend (prompt: String, tone: MailAiTone?) -> MailAiText,
    rewrite: suspend (how: MailAiRewrite) -> MailAiText,
    onWritten: (MailAiText) -> Unit,
    onDismiss: () -> Unit,
) {
    var prompt by remember { mutableStateOf("") }
    var tone by remember { mutableStateOf<MailAiTone?>(null) }
    var working by remember { mutableStateOf(false) }
    var problem by remember { mutableStateOf<MailAiProblem?>(null) }
    val scope = rememberCoroutineScope()
    val focus = remember { FocusRequester() }
    // While it writes, the sheet stays: a swipe would lose what comes back.
    val sheetState = rememberModalBottomSheetState(skipPartiallyExpanded = true, confirmValueChange = { !working })
    val canWrite = !working && (replying || prompt.isNotBlank())

    fun run(job: suspend () -> MailAiText) {
        working = true
        problem = null
        scope.launch {
            try {
                val text = job()
                if (text.body.isBlank()) {
                    problem = MailAiProblem.FAILED
                } else {
                    onWritten(text)
                    onDismiss()
                }
            } catch (cancelled: CancellationException) {
                throw cancelled
            } catch (failure: Exception) {
                problem = MailAiProblem.from(failure)
            } finally {
                working = false
            }
        }
    }

    ModalBottomSheet(onDismissRequest = { if (!working) onDismiss() }, sheetState = sheetState) {
        Column(
            Modifier
                .navigationBarsPadding()
                .imePadding()
                .verticalScroll(rememberScrollState())
                .padding(horizontal = Tokens.Spacing.l)
                .padding(bottom = Tokens.Spacing.l),
            verticalArrangement = Arrangement.spacedBy(Tokens.Spacing.m),
        ) {
            Text(stringResource(R.string.weldmail_write_ai_title), style = MaterialTheme.typography.titleMedium)
            OutlinedTextField(
                value = prompt,
                onValueChange = { prompt = it.take(2000) },
                placeholder = {
                    Text(stringResource(if (replying) R.string.weldmail_write_ai_prompt_reply else R.string.weldmail_write_ai_prompt_new))
                },
                enabled = !working,
                minLines = 3,
                maxLines = 8,
                modifier = Modifier.fillMaxWidth().focusRequester(focus).tagged("ai-prompt"),
            )
            Text(stringResource(R.string.weldmail_write_ai_tone), style = MaterialTheme.typography.labelLarge)
            FlowRow(horizontalArrangement = Arrangement.spacedBy(Tokens.Spacing.s)) {
                MailAiTone.choices(replying).forEach { choice ->
                    FilterChip(
                        selected = tone == choice,
                        onClick = { tone = if (tone == choice) null else choice },
                        label = { Text(stringResource(toneLabel(choice))) },
                        enabled = !working,
                        modifier = Modifier.tagged("ai-tone-${choice.raw}"),
                    )
                }
            }
            if (written.isNotBlank()) {
                Text(stringResource(R.string.weldmail_write_ai_rewrite), style = MaterialTheme.typography.labelLarge)
                FlowRow(horizontalArrangement = Arrangement.spacedBy(Tokens.Spacing.s)) {
                    MailAiRewrite.entries.forEach { how ->
                        FilterChip(
                            selected = false,
                            onClick = { run { rewrite(how) } },
                            label = { Text(stringResource(rewriteLabel(how))) },
                            enabled = !working,
                            modifier = Modifier.tagged("ai-rewrite-${how.raw}"),
                        )
                    }
                }
            }
            problem?.let {
                Text(
                    stringResource(it.message),
                    color = MaterialTheme.colorScheme.error,
                    style = MaterialTheme.typography.bodySmall,
                    modifier = Modifier.tagged("ai-problem"),
                )
            }
            Row(Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically) {
                Spacer(Modifier.weight(1f))
                TextButton(onClick = onDismiss, enabled = !working) { Text(stringResource(CoreR.string.core_common_cancel)) }
                Spacer(Modifier.width(Tokens.Spacing.s))
                Button(
                    onClick = {
                        val words = prompt.trim()
                        val chosen = tone
                        run { write(words, chosen) }
                    },
                    enabled = canWrite,
                    modifier = Modifier.tagged("ai-write"),
                ) {
                    if (working) {
                        CircularProgressIndicator(Modifier.size(16.dp), strokeWidth = 2.dp, color = MaterialTheme.colorScheme.onPrimary)
                        Spacer(Modifier.width(Tokens.Spacing.s))
                        Text(stringResource(R.string.weldmail_write_ai_working))
                    } else {
                        Text(stringResource(if (replying) R.string.weldmail_write_ai_write_reply else R.string.weldmail_write_ai_write_email))
                    }
                }
            }
        }
    }
    LaunchedEffect(Unit) { runCatching { focus.requestFocus() } }
}

private fun toneLabel(tone: MailAiTone): Int = when (tone) {
    MailAiTone.PROFESSIONAL -> R.string.weldmail_write_ai_tone_professional
    MailAiTone.FRIENDLY -> R.string.weldmail_write_ai_tone_friendly
    MailAiTone.CASUAL -> R.string.weldmail_write_ai_tone_casual
    MailAiTone.BRIEF -> R.string.weldmail_write_ai_tone_brief
}

private fun rewriteLabel(how: MailAiRewrite): Int = when (how) {
    MailAiRewrite.IMPROVE -> R.string.weldmail_write_ai_improve
    MailAiRewrite.SHORTEN -> R.string.weldmail_write_ai_shorten
    MailAiRewrite.EXPAND -> R.string.weldmail_write_ai_expand
    MailAiRewrite.FORMALIZE -> R.string.weldmail_write_ai_formalize
    MailAiRewrite.MAKE_FRIENDLY -> R.string.weldmail_write_ai_friendlier
}
