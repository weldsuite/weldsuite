package com.weldsuite.weldagent.ui

import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.WindowInsets
import androidx.compose.foundation.layout.WindowInsetsSides
import androidx.compose.foundation.layout.ime
import androidx.compose.foundation.layout.navigationBars
import androidx.compose.foundation.layout.only
import androidx.compose.foundation.layout.union
import androidx.compose.foundation.layout.windowInsetsPadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.rememberLazyListState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.filled.Send
import androidx.compose.material3.FilledIconButton
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.Icon
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.alpha
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.ViewModel
import androidx.lifecycle.compose.LifecycleEventEffect
import androidx.lifecycle.viewModelScope
import androidx.lifecycle.viewmodel.compose.viewModel
import com.weldsuite.weldagent.AgentLogic
import com.weldsuite.weldagent.AgentQuestion
import com.weldsuite.weldagent.AgentRepository
import com.weldsuite.weldagent.ChatMessage
import com.weldsuite.weldagent.Credits
import com.weldsuite.weldagent.R
import com.weldsuite.weldagent.ReplyPart
import com.weldsuite.weldagent.Visuals
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.async
import kotlinx.coroutines.coroutineScope
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch
import kotlinx.coroutines.withTimeoutOrNull
import org.weldsuite.core.AppEnvironment
import org.weldsuite.core.api.ApiException
import org.weldsuite.core.apiErrorMessage
import org.weldsuite.ui.CenteredProgress
import org.weldsuite.ui.LoadErrorState
import org.weldsuite.ui.Tokens
import org.weldsuite.ui.tagged

/** Why the composer is held: no credits left, or no AI on this server. */
enum class ChatNotice { None, Credits, AiUnavailable }

/**
 * A chat: its messages, sending, and waiting for the reply. The server
 * saves the message and generates the reply in the background; the app
 * asks for the messages every 1.2 s until the reply is there, for at most
 * 90 s, as the Expo app did.
 */
class ChatModel(private val repository: AgentRepository, private val id: String) : ViewModel() {
    var name by mutableStateOf<String?>(null)
        private set
    var messages by mutableStateOf<List<ChatMessage>?>(null)
        private set
    var error by mutableStateOf<Throwable?>(null)
        private set
    var sending by mutableStateOf(false)
        private set
    var notice by mutableStateOf(ChatNotice.None)
        private set
    var credits by mutableStateOf<Credits?>(null)
        private set
    /** Text put back in the composer (a send that failed, a follow-up from a visual). */
    var draft by mutableStateOf("")

    private var resumedBefore = false

    init {
        load()
        loadCredits()
    }

    val outOfCredits: Boolean get() = AgentLogic.outOfCredits(credits)

    fun load() {
        viewModelScope.launch {
            try {
                coroutineScope {
                    val chats = async { runCatching { repository.chats(50) }.getOrDefault(emptyList()) }
                    val list = repository.messages(id)
                    chats.await().firstOrNull { it.id == id }?.let { name = it.name }
                    messages = list
                    error = null
                }
            } catch (cancelled: CancellationException) {
                throw cancelled
            } catch (failure: Exception) {
                error = failure
            }
        }
    }

    /** The balance, again after the browser (where credits are bought). Unknown never blocks. */
    fun loadCredits() {
        viewModelScope.launch { runCatching { repository.credits() }.onSuccess { credits = it } }
    }

    fun resumed() {
        if (resumedBefore) {
            loadCredits()
            if (!sending) load()
        }
        resumedBefore = true
    }

    /** Sends [text] (or the draft); [onError] gets what to tell the person when it fails otherwise. */
    fun send(text: String? = null, onError: (Throwable) -> Unit) {
        val content = (text ?: draft).trim()
        if (content.isEmpty() || sending || outOfCredits) return
        val first = messages.isNullOrEmpty()
        draft = ""
        sending = true
        notice = ChatNotice.None
        viewModelScope.launch {
            try {
                val turn = repository.send(id, content.take(20_000))
                messages = AgentLogic.appendIfMissing(messages.orEmpty(), turn.userMessage)
                val reply = turn.assistantMessage
                if (turn.pending || reply == null) {
                    awaitReply(turn.userMessage.id)
                } else {
                    messages = AgentLogic.appendIfMissing(messages.orEmpty(), reply)
                }
                if (first) launch { runCatching { repository.autoTitle(id, content) }.onSuccess { it?.let { title -> name = title } } }
            } catch (cancelled: CancellationException) {
                throw cancelled
            } catch (failure: Exception) {
                val api = failure as? ApiException
                when {
                    api?.status == 402 -> notice = ChatNotice.Credits
                    api?.status == 503 -> notice = ChatNotice.AiUnavailable
                    else -> onError(failure)
                }
                if (draft.isEmpty()) draft = content
            } finally {
                sending = false
            }
        }
    }

    private suspend fun awaitReply(userMessageId: String) {
        withTimeoutOrNull(POLL_TIMEOUT_MS) {
            while (true) {
                delay(POLL_INTERVAL_MS)
                val list = runCatching { repository.messages(id) }.getOrNull() ?: continue
                messages = list
                if (AgentLogic.hasReplyAfter(list, userMessageId)) break
            }
        }
    }

    companion object {
        const val POLL_INTERVAL_MS = 1_200L
        const val POLL_TIMEOUT_MS = 90_000L
    }
}

@Composable
fun ChatScreen(env: AppEnvironment, repository: AgentRepository, id: String, onBack: () -> Unit, onCredits: () -> Unit, notify: (String) -> Unit) {
    val model: ChatModel = viewModel(key = "chat-$id") { ChatModel(repository, id) }
    val context = LocalContext.current
    LifecycleEventEffect(Lifecycle.Event.ON_RESUME) { model.resumed() }
    DisposableEffect(id) {
        OpenChat.id = id
        onDispose { if (OpenChat.id == id) OpenChat.id = null }
    }
    val aiAvailable = env.isAvailable(AGENT_AI)
    val held = model.sending || model.outOfCredits || !aiAvailable
    val title = AgentLogic.chatName(model.name) ?: stringResource(if (model.name == null) R.string.weldagent_chat_title else R.string.weldagent_chat_new_title)
    val onError: (Throwable) -> Unit = { notify(context.getString(apiErrorMessage(it))) }
    val ask: ((String) -> Unit)? = if (held) null else { prompt -> model.draft = prompt }

    Column(Modifier.fillMaxSize().tagged("chat")) {
        BackBar(title, onBack)
        val messages = model.messages
        Box(Modifier.weight(1f).fillMaxWidth()) {
            when {
                messages == null && model.error != null -> LoadErrorState(model.error, model::load, Modifier.tagged("load-error"))
                messages == null -> CenteredProgress()
                else -> ChatThread(env, model, messages, ask, onCredits, onError)
            }
        }
        Composer(model, held = held, aiAvailable = aiAvailable, onError = onError)
    }
}

@Composable
private fun ChatThread(
    env: AppEnvironment,
    model: ChatModel,
    messages: List<ChatMessage>,
    ask: ((String) -> Unit)?,
    onCredits: () -> Unit,
    onError: (Throwable) -> Unit,
) {
    val list = rememberLazyListState()
    LaunchedEffect(messages.size, model.sending, model.notice) {
        val last = list.layoutInfo.totalItemsCount - 1
        if (last >= 0) list.animateScrollToItem(last)
    }
    LazyColumn(
        state = list,
        contentPadding = PaddingValues(horizontal = Tokens.Spacing.l, vertical = Tokens.Spacing.m),
        verticalArrangement = Arrangement.spacedBy(Tokens.Spacing.s),
        modifier = Modifier.fillMaxSize(),
    ) {
        if (messages.isEmpty() && !model.sending) {
            item("empty") {
                Text(
                    stringResource(R.string.weldagent_chat_empty),
                    style = MaterialTheme.typography.bodyMedium,
                    color = MaterialTheme.colorScheme.onSurfaceVariant,
                    modifier = Modifier.fillMaxWidth().padding(top = 48.dp).tagged("chat-empty"),
                    textAlign = androidx.compose.ui.text.style.TextAlign.Center,
                )
            }
        }
        messages.forEachIndexed { index, message ->
            item(message.id) {
                Message(
                    message = message,
                    serverOrigin = env.serverOrigin,
                    answerable = index == messages.lastIndex && !model.sending && !model.outOfCredits,
                    ask = ask,
                    onAnswer = { model.send(it, onError) },
                )
            }
        }
        if (model.sending) item("thinking") { Bubble(stringResource(R.string.weldagent_common_thinking), mine = false, muted = true, tag = "thinking") }
        if (model.notice == ChatNotice.Credits || model.outOfCredits) {
            item("credits") {
                Column(Modifier.fillMaxWidth().clickable(onClick = onCredits).padding(Tokens.Spacing.m).tagged("credits-notice"), verticalArrangement = Arrangement.spacedBy(4.dp)) {
                    Text(stringResource(R.string.weldagent_chat_credits_empty), style = MaterialTheme.typography.bodyMedium, color = Tokens.Status.danger.current())
                    Text(stringResource(R.string.weldagent_chat_top_up), style = MaterialTheme.typography.bodyMedium, fontWeight = FontWeight.SemiBold, color = Tokens.Palette.link.current())
                }
            }
        }
        if (model.notice == ChatNotice.AiUnavailable) {
            item("ai-unavailable") {
                Text(
                    stringResource(R.string.weldagent_chat_ai_unavailable),
                    style = MaterialTheme.typography.bodyMedium,
                    color = Tokens.Status.danger.current(),
                    modifier = Modifier.padding(Tokens.Spacing.m).tagged("ai-unavailable"),
                )
            }
        }
    }
}

/**
 * One message. A reply's charts, figures, tables and record cards sit
 * between its text, where the agent showed them; its questions follow as
 * cards whose options answer it (only on the latest message).
 */
@Composable
private fun Message(message: ChatMessage, serverOrigin: String, answerable: Boolean, ask: ((String) -> Unit)?, onAnswer: (String) -> Unit) {
    Column(Modifier.fillMaxWidth().tagged("message-${message.id}"), verticalArrangement = Arrangement.spacedBy(Tokens.Spacing.s)) {
        if (message.isUser) {
            Bubble(message.content, mine = true)
        } else {
            val reply = Visuals.splitReplyParts(message.content)
            reply.parts.forEach { part ->
                when (part) {
                    is ReplyPart.Text -> Bubble(part.text, mine = false)
                    is ReplyPart.Visual -> ChatVisualCard(part.visual, serverOrigin, ask)
                    ReplyPart.PendingVisual -> Unit
                }
            }
            (message.questions + reply.questions).distinctBy { it.question }.forEach { question ->
                QuestionCard(question, enabled = answerable, onAnswer = onAnswer)
            }
        }
    }
}

@Composable
private fun Bubble(text: String, mine: Boolean, muted: Boolean = false, tag: String? = null) {
    Box(Modifier.fillMaxWidth(), contentAlignment = if (mine) Alignment.CenterEnd else Alignment.CenterStart) {
        Text(
            text,
            style = MaterialTheme.typography.bodyLarge,
            color = when {
                mine -> MaterialTheme.colorScheme.onPrimary
                muted -> MaterialTheme.colorScheme.onSurfaceVariant
                else -> MaterialTheme.colorScheme.onSurface
            },
            modifier = Modifier
                .widthIn(max = 320.dp)
                .background(if (mine) MaterialTheme.colorScheme.primary else MaterialTheme.colorScheme.surfaceVariant, RoundedCornerShape(18.dp))
                .padding(horizontal = 14.dp, vertical = 10.dp)
                .tagged(tag),
        )
    }
}

@Composable
private fun QuestionCard(question: AgentQuestion, enabled: Boolean, onAnswer: (String) -> Unit) {
    Column(
        Modifier
            .fillMaxWidth()
            .border(1.dp, MaterialTheme.colorScheme.outlineVariant, RoundedCornerShape(16.dp))
            .padding(Tokens.Spacing.m)
            .tagged("question"),
        verticalArrangement = Arrangement.spacedBy(6.dp),
    ) {
        Text(question.question, style = MaterialTheme.typography.bodyLarge, fontWeight = FontWeight.SemiBold)
        question.options.forEach { option ->
            Column(
                Modifier
                    .fillMaxWidth()
                    .alpha(if (enabled) 1f else 0.5f)
                    .background(MaterialTheme.colorScheme.surfaceVariant, RoundedCornerShape(12.dp))
                    .clickable(enabled = enabled) { onAnswer(option.label) }
                    .padding(horizontal = Tokens.Spacing.m, vertical = 10.dp)
                    .tagged("question-option"),
            ) {
                Text(option.label, style = MaterialTheme.typography.bodyLarge)
                option.description?.let { Hint(it) }
            }
        }
    }
}

@Composable
private fun Composer(model: ChatModel, held: Boolean, aiAvailable: Boolean, onError: (Throwable) -> Unit) {
    HorizontalDivider(color = MaterialTheme.colorScheme.outlineVariant)
    Row(
        Modifier
            .fillMaxWidth()
            .windowInsetsPadding(WindowInsets.ime.union(WindowInsets.navigationBars).only(WindowInsetsSides.Bottom))
            .padding(horizontal = Tokens.Spacing.m, vertical = Tokens.Spacing.s),
        verticalAlignment = Alignment.Bottom,
        horizontalArrangement = Arrangement.spacedBy(Tokens.Spacing.s),
    ) {
        val placeholder = when {
            !aiAvailable -> R.string.weldagent_chat_ai_unavailable
            model.outOfCredits -> R.string.weldagent_chat_composer_no_credits
            else -> R.string.weldagent_chat_composer_placeholder
        }
        OutlinedTextField(
            value = model.draft,
            onValueChange = { model.draft = it },
            placeholder = { Text(stringResource(placeholder)) },
            enabled = !held,
            maxLines = 5,
            shape = RoundedCornerShape(16.dp),
            modifier = Modifier.weight(1f).heightIn(min = 48.dp).tagged("chat-input"),
        )
        FilledIconButton(
            onClick = { model.send(onError = onError) },
            enabled = !held && model.draft.isNotBlank(),
            modifier = Modifier.padding(bottom = 4.dp).tagged("chat-send"),
        ) {
            Icon(Icons.AutoMirrored.Filled.Send, contentDescription = stringResource(R.string.weldagent_common_send))
        }
    }
}
