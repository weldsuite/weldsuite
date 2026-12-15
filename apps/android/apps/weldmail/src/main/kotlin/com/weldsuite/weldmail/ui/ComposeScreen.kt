package com.weldsuite.weldmail.ui

import androidx.compose.foundation.border
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.RowScope
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.WindowInsets
import androidx.compose.foundation.layout.consumeWindowInsets
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.ime
import androidx.compose.foundation.layout.navigationBars
import androidx.compose.foundation.layout.union
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.layout.windowInsetsPadding
import androidx.compose.material.icons.outlined.ExpandLess
import androidx.compose.material.icons.outlined.ExpandMore
import androidx.compose.material.icons.outlined.Person
import androidx.compose.material.icons.outlined.RemoveCircleOutline
import androidx.compose.material.icons.outlined.TextFields
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.res.pluralStringResource
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.rememberTextMeasurer
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.sp
import org.weldsuite.ui.Button
import android.net.Uri
import android.os.Handler
import android.os.Looper
import android.webkit.JavascriptInterface
import android.webkit.WebView
import androidx.activity.compose.BackHandler
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.PickVisualMediaRequest
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.interaction.MutableInteractionSource
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ExperimentalLayoutApi
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.imePadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.text.BasicTextField
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.KeyboardActions
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.outlined.FormatListBulleted
import androidx.compose.material.icons.automirrored.outlined.Send
import androidx.compose.material.icons.outlined.AccessTime
import androidx.compose.material.icons.outlined.Add
import androidx.compose.material.icons.outlined.ArrowDropDown
import androidx.compose.material.icons.outlined.AttachFile
import androidx.compose.material.icons.outlined.AutoAwesome
import androidx.compose.material.icons.outlined.Check
import androidx.compose.material.icons.outlined.Close
import androidx.compose.material.icons.outlined.Draw
import androidx.compose.material.icons.outlined.FormatBold
import androidx.compose.material.icons.outlined.FormatItalic
import androidx.compose.material.icons.outlined.FormatListNumbered
import androidx.compose.material.icons.outlined.FormatUnderlined
import androidx.compose.material.icons.outlined.MoreHoriz
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.DropdownMenu
import androidx.compose.material3.DropdownMenuItem
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.IconToggleButton
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Scaffold
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.material3.TopAppBar
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateListOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.focus.FocusRequester
import androidx.compose.ui.focus.focusRequester
import androidx.compose.ui.focus.onFocusChanged
import androidx.compose.ui.graphics.SolidColor
import androidx.compose.ui.graphics.toArgb
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.text.input.ImeAction
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.viewinterop.AndroidView
import com.weldsuite.weldmail.Attachments
import com.weldsuite.weldmail.ComposeMode
import com.weldsuite.weldmail.ComposePrefill
import com.weldsuite.weldmail.ContactLogic
import com.weldsuite.weldmail.MailAccount
import com.weldsuite.weldmail.MailAi
import com.weldsuite.weldmail.MailLogic
import com.weldsuite.weldmail.MailStore
import com.weldsuite.weldmail.Person
import com.weldsuite.weldmail.PickedFile
import com.weldsuite.weldmail.R
import com.weldsuite.weldmail.SchedulePayload
import com.weldsuite.weldmail.SendErrorAlert
import com.weldsuite.weldmail.SendErrors
import com.weldsuite.weldmail.SendFailure
import com.weldsuite.weldmail.MailSignature
import com.weldsuite.weldmail.SignatureMode
import com.weldsuite.weldmail.SignaturePosition
import com.weldsuite.weldmail.Signatures
import com.weldsuite.weldmail.resolve
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch
import org.json.JSONObject
import org.weldsuite.core.AppEnvironment
import org.weldsuite.core.R as CoreR
import org.weldsuite.core.WeldDate
import org.weldsuite.core.api.ApiException
import org.weldsuite.ui.AvatarShape
import org.weldsuite.ui.Tokens
import org.weldsuite.ui.tagged
import java.time.ZonedDateTime
import kotlin.random.Random

private enum class Field { TO, CC, BCC }

/** The rich editor's state: the HTML, its text, and the formats under the cursor. */
private class EditorState {
    var html by mutableStateOf("")
    var text by mutableStateOf("")
    var bold by mutableStateOf(false)
    var italic by mutableStateOf(false)
    var underline by mutableStateOf(false)
    var bullets by mutableStateOf(false)
    var numbers by mutableStateOf(false)
    var view: WebView? = null

    fun format(command: String) {
        view?.evaluateJavascript("window.weldFormat && window.weldFormat('$command');", null)
    }

    /** Replaces the body ("Write with AI"): [html] in the editor, [text] as its plain text. */
    fun setBody(html: String, text: String) {
        view?.evaluateJavascript("window.weldSet && window.weldSet(${JSONObject.quote(html)});", null)
        this.html = html
        this.text = text
    }
}

/**
 * A new message, a reply or a forward: recipients with suggestions from the
 * contacts, a rich-text body, attachments from photos, the camera or files,
 * sending now, later or at a set time. Offline, it waits in the outbox; closed
 * with content, it is kept as a draft.
 */
@OptIn(ExperimentalMaterial3Api::class, ExperimentalLayoutApi::class)
@Composable
fun ComposeScreen(
    env: AppEnvironment,
    store: MailStore,
    attachments: Attachments,
    prefill: ComposePrefill,
    aiAvailable: Boolean,
    onClose: () -> Unit,
) {
    val context = LocalContext.current
    val notify = LocalNotify.current
    val scope = rememberCoroutineScope()
    val accounts = store.sendableAccounts
    var from by remember {
        mutableStateOf(
            accounts.firstOrNull { it.id == prefill.accountId } ?: store.selectedAccount?.takeIf { it.inActiveWorkspace } ?: accounts.firstOrNull(),
        )
    }
    val to = remember { mutableStateListOf<String>().apply { addAll(prefill.to) } }
    val cc = remember { mutableStateListOf<String>().apply { addAll(prefill.cc) } }
    val bcc = remember { mutableStateListOf<String>() }
    val typed = remember { mutableStateOf(mapOf(Field.TO to "", Field.CC to "", Field.BCC to "")) }
    // The arrow after To has opened Cc and Bcc, as Gmail's.
    var showCopies by remember { mutableStateOf(false) }
    var formatting by remember { mutableStateOf(false) }
    var active by remember { mutableStateOf<Field?>(null) }
    var subject by remember { mutableStateOf(prefill.subject) }
    val editor = remember { EditorState() }
    val files = remember { mutableStateListOf<PickedFile>() }
    var scheduledAt by remember { mutableStateOf<ZonedDateTime?>(null) }
    var sending by remember { mutableStateOf(false) }
    var recipientMissing by remember { mutableStateOf(false) }
    var suggestions by remember { mutableStateOf<List<Person>>(emptyList()) }
    var choosingTime by remember { mutableStateOf(false) }
    var pickingDate by remember { mutableStateOf(false) }
    var attachMenu by remember { mutableStateOf(false) }
    var showQuote by remember { mutableStateOf(false) }
    var alert by remember { mutableStateOf<Pair<String, String>?>(null) }
    var confirmEmpty by remember { mutableStateOf<(() -> Unit)?>(null) }
    var writingWithAi by remember { mutableStateOf(false) }
    // The signature under the mail: the mailbox's default when the composer opens,
    // then whatever the person picks. It is added when the mail goes out.
    val signatureMode = remember { SignatureMode.of(prefill.mode) }
    var signatures by remember { mutableStateOf<List<MailSignature>>(emptyList()) }
    var signature by remember { mutableStateOf<MailSignature?>(null) }
    var signatureByHand by remember { mutableStateOf(false) }
    var signatureMenu by remember { mutableStateOf(false) }
    val signatureChoices = Signatures.forAccount(signatures, from?.id)
    LaunchedEffect(Unit) {
        val list = runCatching { store.signaturesCached() }.getOrDefault(emptyList())
        signatures = list
        if (!signatureByHand) signature = Signatures.pickDefault(list, from?.id, signatureMode)
    }

    fun typedIn(field: Field) = typed.value[field].orEmpty()
    fun setTyped(field: Field, value: String) {
        typed.value = typed.value + (field to value)
    }
    fun chips(field: Field) = when (field) {
        Field.TO -> to
        Field.CC -> cc
        Field.BCC -> bcc
    }
    val allTo = { MailLogic.withPending(to, typedIn(Field.TO)) }
    val allCc = { MailLogic.withPending(cc, typedIn(Field.CC)) }
    val allBcc = { MailLogic.withPending(bcc, typedIn(Field.BCC)) }
    val hasRecipient = to.isNotEmpty() || typedIn(Field.TO).isNotBlank()
    // Send is on once there is a mailbox to send from, a recipient and a subject,
    // and what is still typed in To, Cc and Bcc reads as email addresses.
    val typedAddresses = Field.entries.flatMap { MailLogic.withPending(emptyList(), typedIn(it)) }
    val canSend = from != null && hasRecipient && typedAddresses.all(ContactLogic::isEmail) && subject.isNotBlank()
    LaunchedEffect(hasRecipient) { if (hasRecipient) recipientMissing = false }

    // Recent contacts at once; matches as an address is typed.
    LaunchedEffect(Unit) { suggestions = runCatching { store.repository.people(null) }.getOrDefault(emptyList()) }
    val query = active?.let { typedIn(it) }.orEmpty()
    LaunchedEffect(query) {
        if (query.isBlank()) return@LaunchedEffect
        delay(200)
        suggestions = runCatching { store.repository.people(query) }.getOrDefault(suggestions)
    }

    val quoteLabel = stringResource(if (prefill.mode == ComposeMode.FORWARD) R.string.weldmail_compose_forwarded_message else R.string.weldmail_compose_original_message)
    val quoteFrom = stringResource(R.string.weldmail_compose_quoted_from, prefill.quotedFrom)
    val quoteSubject = stringResource(R.string.weldmail_compose_quoted_subject, prefill.quotedSubject)
    val quotedSuffix = MailLogic.quotedSuffix(prefill, quoteLabel, quoteFrom, quoteSubject)

    fun commit(field: Field) {
        val value = typedIn(field).trim()
        if (value.isEmpty()) return
        chips(field).addAll(MailLogic.splitAddresses(value))
        setTyped(field, "")
    }

    fun close() {
        val account = from
        val hasContent = to.isNotEmpty() || typedIn(Field.TO).isNotBlank() || subject.isNotBlank() || editor.text.isNotBlank()
        onClose()
        if (!hasContent || account == null) return
        // The draft keeps the signature block, which the web composer finds and can swap.
        val (body, isHtml) = Signatures.draftBody(editor.html, editor.text, signature)
        store.saveDraft(
            MailStore.DraftContent(
                accountId = account.id,
                to = allTo(),
                cc = allCc(),
                bcc = allBcc(),
                subject = subject,
                body = body,
                html = isHtml,
            ),
        )
        val saved = context.getString(R.string.weldmail_inbox_draft_saved)
        val discarded = context.getString(R.string.weldmail_inbox_draft_discarded)
        fun showSaved() {
            notify.show(saved, context.getString(R.string.weldmail_common_discard)) {
                env.scope.launch {
                    store.discardDraft()
                    notify.show(discarded, context.getString(R.string.weldmail_common_undo)) {
                        store.restoreDraft()
                        showSaved()
                    }
                }
            }
        }
        showSaved()
    }
    BackHandler(enabled = !sending) { close() }

    fun fail(error: Throwable, fallback: Int) {
        val failure = error as? SendFailure
        val described: SendErrorAlert? = failure?.let { SendErrors.describe(it.code, it.details) }
        alert = if (described != null) {
            described.title.resolve(context) to described.lines.joinToString(" ") { it.resolve(context) }
        } else {
            val status = failure?.status ?: (error as? ApiException)?.status
            val serverMessage = error.message?.takeIf { status != null && status in 400..499 && failure?.code != null }
            context.getString(R.string.weldmail_compose_send_failed_title) to (serverMessage ?: context.getString(fallback))
        }
    }

    /** Runs a send behind the guard; closes the composer when it went out, was queued or scheduled. */
    fun submit(at: ZonedDateTime?) {
        val account = from
        if (account == null) {
            alert = context.getString(R.string.weldmail_compose_send_failed_title) to context.getString(R.string.weldmail_compose_no_account)
            return
        }
        if (!hasRecipient) {
            recipientMissing = true
            return
        }
        if (at != null && files.isNotEmpty()) {
            alert = context.getString(R.string.weldmail_compose_attachments_not_supported_title) to
                context.getString(if (at == scheduledAt) R.string.weldmail_compose_attachments_scheduled_send else R.string.weldmail_compose_attachments_scheduled_later)
            return
        }
        val go = {
            sending = true
            scope.launch {
                val html = editor.html.takeIf { editor.text.isNotBlank() || it.contains("<img", ignoreCase = true) }.orEmpty()
                try {
                    if (at != null) {
                        val payload = MailLogic.sendPayload(
                            allTo(), allCc(), allBcc(), subject, editor.text, html, quotedSuffix, emptyList(), null,
                            prefill.inReplyTo, prefill.references, context.getString(R.string.weldmail_common_no_subject),
                            signature = signature,
                        )
                        store.repository.schedule(
                            SchedulePayload(
                                accountId = account.id,
                                to = payload.to,
                                cc = payload.cc,
                                bcc = payload.bcc,
                                subject = subject.trim().ifEmpty { null },
                                body = payload.body,
                                htmlBody = payload.htmlBody,
                                scheduledFor = WeldDate.timestampString(at.toInstant()),
                                inReplyTo = payload.inReplyTo,
                                references = payload.references,
                            ),
                        )
                        onClose()
                        notify.show(context.getString(R.string.weldmail_compose_scheduled, momentText(at.toInstant())))
                        return@launch
                    }
                    val uploaded = files.map { file ->
                        try {
                            attachments.upload(file)
                        } catch (error: Exception) {
                            alert = context.getString(R.string.weldmail_compose_send_failed_title) to
                                context.getString(R.string.weldmail_compose_upload_failed, file.name)
                            return@launch
                        }
                    }
                    val payload = MailLogic.sendPayload(
                        allTo(), allCc(), allBcc(), subject, editor.text, html, quotedSuffix, uploaded,
                        MailLogic.idempotencyKey(System.currentTimeMillis()) { Random.nextInt(it) },
                        prefill.inReplyTo, prefill.references, context.getString(R.string.weldmail_common_no_subject),
                        signature = signature,
                    )
                    try {
                        store.repository.send(account.id, payload)
                        onClose()
                        notify.show(context.getString(R.string.weldmail_compose_sent))
                    } catch (error: SendFailure) {
                        if (!error.isNetwork) throw error
                        // Offline: it goes out when the phone is back online, once (its key).
                        store.queueSend(account.id, payload)
                        onClose()
                        notify.show(context.getString(R.string.weldmail_compose_queued))
                    }
                } catch (error: Exception) {
                    fail(error, if (at != null) R.string.weldmail_compose_schedule_failed else R.string.weldmail_compose_send_failed)
                } finally {
                    sending = false
                }
            }
            Unit
        }
        if (MailLogic.hasNoBody(editor.text, quotedSuffix, files.size)) confirmEmpty = go else go()
    }

    val photoPicker = rememberLauncherForActivityResult(ActivityResultContracts.PickMultipleVisualMedia()) { uris ->
        uris.forEachIndexed { index, uri -> files += attachments.describe(uri, "photo_${System.currentTimeMillis()}_${index + 1}.jpg") }
    }
    var photoUri by remember { mutableStateOf<Uri?>(null) }
    val camera = rememberLauncherForActivityResult(ActivityResultContracts.TakePicture()) { taken ->
        val uri = photoUri
        if (taken && uri != null) files += attachments.describe(uri, "photo_${System.currentTimeMillis()}.jpg")
    }
    val documents = rememberLauncherForActivityResult(ActivityResultContracts.OpenMultipleDocuments()) { uris ->
        uris.forEach { uri -> files += attachments.describe(uri, "attachment") }
    }

    val title = stringResource(
        when (prefill.mode) {
            ComposeMode.NEW -> R.string.weldmail_compose_new_title
            ComposeMode.REPLY -> R.string.weldmail_compose_reply_title
            ComposeMode.REPLY_ALL -> R.string.weldmail_compose_reply_all_title
            ComposeMode.FORWARD -> R.string.weldmail_compose_forward_title
        },
    )

    Scaffold(
        topBar = {
            TopAppBar(
                navigationIcon = {
                    IconButton(onClick = { close() }, enabled = !sending, modifier = Modifier.tagged("compose-close")) {
                        Icon(Icons.Outlined.Close, contentDescription = stringResource(R.string.weldmail_compose_close))
                    }
                },
                title = { Text(title, style = MaterialTheme.typography.titleMedium, maxLines = 1) },
                // Send (or Schedule at the chosen time) in the top bar, opposite the close button.
                actions = {
                    Button(
                        onClick = { submit(scheduledAt) },
                        enabled = !sending && canSend,
                        contentPadding = PaddingValues(horizontal = Tokens.Spacing.m),
                        modifier = Modifier.padding(end = Tokens.Spacing.s).height(36.dp).tagged("compose-send"),
                    ) {
                        if (sending) {
                            CircularProgressIndicator(Modifier.size(16.dp), strokeWidth = 2.dp, color = MaterialTheme.colorScheme.onPrimary)
                            Spacer(Modifier.width(Tokens.Spacing.s))
                        }
                        Text(
                            scheduledAt?.let { stringResource(R.string.weldmail_compose_schedule_for, momentText(it.toInstant())) }
                                ?: stringResource(R.string.weldmail_compose_send),
                            style = MaterialTheme.typography.labelLarge,
                            maxLines = 1,
                        )
                    }
                },
            )
        },
        bottomBar = {
            // The compose footer: the tools in one pill on the right, the formatting
            // row above it when open. Send is in the top bar.
            Column(
                Modifier
                    .fillMaxWidth()
                    .background(MaterialTheme.colorScheme.background)
                    .windowInsetsPadding(WindowInsets.navigationBars.union(WindowInsets.ime)),
            ) {
                if (formatting) {
                    Row(
                        Modifier
                            .align(Alignment.End)
                            .padding(start = Tokens.Spacing.m, end = Tokens.Spacing.m, top = Tokens.Spacing.s)
                            .clip(ToolPillShape)
                            .background(MaterialTheme.colorScheme.surfaceVariant.copy(alpha = 0.6f))
                            .horizontalScroll(rememberScrollState())
                            .height(GlassControlSize)
                            .padding(horizontal = Tokens.Spacing.xs),
                        horizontalArrangement = Arrangement.spacedBy(2.dp),
                        verticalAlignment = Alignment.CenterVertically,
                    ) {
                        FormatToggle(editor.bold, Icons.Outlined.FormatBold, R.string.weldmail_compose_bold) { editor.format("bold") }
                        FormatToggle(editor.italic, Icons.Outlined.FormatItalic, R.string.weldmail_compose_italic) { editor.format("italic") }
                        FormatToggle(editor.underline, Icons.Outlined.FormatUnderlined, R.string.weldmail_compose_underline) { editor.format("underline") }
                        FormatToggle(editor.bullets, Icons.AutoMirrored.Outlined.FormatListBulleted, R.string.weldmail_compose_bullet_list) { editor.format("insertUnorderedList") }
                        FormatToggle(editor.numbers, Icons.Outlined.FormatListNumbered, R.string.weldmail_compose_numbered_list) { editor.format("insertOrderedList") }
                    }
                }
                Row(
                    Modifier
                        .align(Alignment.End)
                        .padding(horizontal = Tokens.Spacing.m, vertical = Tokens.Spacing.s)
                        .clip(ToolPillShape)
                        .background(MaterialTheme.colorScheme.surfaceVariant.copy(alpha = 0.6f))
                        .height(GlassControlSize)
                        .padding(horizontal = Tokens.Spacing.xs),
                    verticalAlignment = Alignment.CenterVertically,
                ) {
                    ToolButton(Icons.Outlined.TextFields, R.string.weldmail_compose_formatting, on = formatting, modifier = Modifier.tagged("compose-formatting")) {
                        formatting = !formatting
                    }
                    Box {
                        ToolButton(Icons.Outlined.AttachFile, R.string.weldmail_compose_add_attachment, enabled = !sending, modifier = Modifier.tagged("compose-attach")) {
                            attachMenu = true
                        }
                        DropdownMenu(expanded = attachMenu, onDismissRequest = { attachMenu = false }) {
                            DropdownMenuItem(text = { Text(stringResource(R.string.weldmail_compose_photo_library)) }, onClick = {
                                attachMenu = false
                                photoPicker.launch(PickVisualMediaRequest(ActivityResultContracts.PickVisualMedia.ImageAndVideo))
                            })
                            DropdownMenuItem(text = { Text(stringResource(R.string.weldmail_compose_take_photo)) }, onClick = {
                                attachMenu = false
                                val uri = attachments.newPhotoUri()
                                photoUri = uri
                                camera.launch(uri)
                            })
                            DropdownMenuItem(text = { Text(stringResource(R.string.weldmail_compose_choose_file)) }, onClick = {
                                attachMenu = false
                                documents.launch(arrayOf("*/*"))
                            })
                        }
                    }
                    // The signature picker, once the mailbox has signatures to offer.
                    if (signatureChoices.isNotEmpty()) {
                        Box {
                            ToolButton(Icons.Outlined.Draw, R.string.weldmail_compose_signature, on = signature != null, enabled = !sending, modifier = Modifier.tagged("compose-signature")) {
                                signatureMenu = true
                            }
                            SignatureMenu(
                                expanded = signatureMenu,
                                choices = signatureChoices,
                                current = signature,
                                onDismiss = { signatureMenu = false },
                            ) { chosen ->
                                signatureMenu = false
                                signature = chosen
                                signatureByHand = true
                            }
                        }
                    }
                    ToolButton(Icons.Outlined.AccessTime, R.string.weldmail_compose_schedule, on = scheduledAt != null, enabled = !sending, modifier = Modifier.tagged("compose-schedule")) {
                        if (from == null) {
                            alert = context.getString(R.string.weldmail_compose_send_failed_title) to context.getString(R.string.weldmail_compose_no_account)
                        } else if (!hasRecipient) {
                            recipientMissing = true
                        } else {
                            choosingTime = true
                        }
                    }
                    if (aiAvailable) {
                        ToolButton(
                            Icons.Outlined.AutoAwesome,
                            R.string.weldmail_compose_ai,
                            on = writingWithAi,
                            enabled = !sending,
                            modifier = Modifier.tagged("compose-ai"),
                        ) { writingWithAi = true }
                    }
                }
            }
        },
    ) { padding ->
        Column(
            Modifier
                .padding(padding)
                .consumeWindowInsets(padding)
                .fillMaxSize()
                .imePadding()
                .verticalScroll(rememberScrollState()),
        ) {
            Spacer(Modifier.height(Tokens.Spacing.xs))
            // A reply goes out from the mailbox it answers: no other account to pick.
            val replying = prefill.mode == ComposeMode.REPLY || prefill.mode == ComposeMode.REPLY_ALL
            FromRow(from, if (replying) emptyList() else accounts) { account ->
                from = account
                // The new mailbox's default signature, unless one was picked by hand that it may use too.
                signature = Signatures.afterAccountChange(signature, signatureByHand, signatures, account.id, signatureMode)
            }
            RecipientRow(
                field = Field.TO,
                label = stringResource(R.string.weldmail_compose_to),
                chips = to,
                typed = typedIn(Field.TO),
                invalid = recipientMissing,
                onTyped = { value ->
                    val committed = MailLogic.committedAddress(value)
                    if (committed != null) {
                        to += committed
                        setTyped(Field.TO, "")
                    } else {
                        setTyped(Field.TO, value)
                    }
                },
                onCommit = { commit(Field.TO) },
                onFocus = { active = if (it) Field.TO else active.takeUnless { field -> field == Field.TO } },
                trailing = {
                    // Gmail's arrow: opens Cc and Bcc together, and folds them away again.
                    IconButton(onClick = { showCopies = !showCopies }, modifier = Modifier.size(36.dp).tagged("compose-copies-toggle")) {
                        Icon(
                            if (showCopies) Icons.Outlined.ExpandLess else Icons.Outlined.ExpandMore,
                            contentDescription = stringResource(if (showCopies) R.string.weldmail_compose_copies_hide else R.string.weldmail_compose_copies_show),
                            tint = MaterialTheme.colorScheme.onSurfaceVariant,
                        )
                    }
                },
            )
            if (recipientMissing) {
                Text(
                    stringResource(R.string.weldmail_compose_recipient_required),
                    color = MaterialTheme.colorScheme.error,
                    style = MaterialTheme.typography.bodySmall,
                    modifier = Modifier.padding(horizontal = Tokens.Spacing.l, vertical = Tokens.Spacing.xs),
                )
            }
            if (active == Field.TO) Suggestions(query, suggestions) { email -> to += email; setTyped(Field.TO, ""); active = null }
            for (field in listOf(Field.CC, Field.BCC)) {
                // Opened with the arrow, or holding an address (a reply to all comes with its Cc), or being typed in.
                if (!showCopies && chips(field).isEmpty() && typedIn(field).isEmpty() && active != field) continue
                val list = chips(field)
                RecipientRow(
                    field = field,
                    label = stringResource(if (field == Field.CC) R.string.weldmail_compose_cc else R.string.weldmail_compose_bcc),
                    chips = list,
                    typed = typedIn(field),
                    invalid = false,
                    onTyped = { value ->
                        val committed = MailLogic.committedAddress(value)
                        if (committed != null) {
                            list += committed
                            setTyped(field, "")
                        } else {
                            setTyped(field, value)
                        }
                    },
                    onCommit = { commit(field) },
                    onFocus = { active = if (it) field else active.takeUnless { current -> current == field } },
                )
                if (active == field) Suggestions(query, suggestions) { email -> list += email; setTyped(field, ""); active = null }
            }
            if (active == null || query.isBlank()) {
                val subjectFocus = remember { FocusRequester() }
                FieldRow(stringResource(R.string.weldmail_compose_subject), focus = subjectFocus) {
                    BasicTextField(
                        value = subject,
                        onValueChange = { subject = it },
                        singleLine = true,
                        textStyle = MaterialTheme.typography.bodyMedium.copy(color = MaterialTheme.colorScheme.onSurface),
                        cursorBrush = SolidColor(MaterialTheme.colorScheme.onSurface),
                        modifier = Modifier.weight(1f).padding(vertical = Tokens.Spacing.s).focusRequester(subjectFocus).tagged("compose-subject"),
                    )
                }
                // One line under the fields, between them and the message.
                HorizontalDivider(Modifier.padding(start = Tokens.Spacing.l), color = rowLineColor())
                scheduledAt?.let { at ->
                    Row(
                        Modifier.padding(start = Tokens.Spacing.l, top = Tokens.Spacing.xs).tagged("compose-scheduled"),
                        verticalAlignment = Alignment.CenterVertically,
                    ) {
                        Icon(Icons.Outlined.AccessTime, contentDescription = null, tint = MaterialTheme.colorScheme.onSurfaceVariant, modifier = Modifier.size(14.dp))
                        Text(
                            stringResource(R.string.weldmail_send_later_scheduled_for, momentText(at.toInstant())),
                            style = MaterialTheme.typography.bodySmall,
                            color = MaterialTheme.colorScheme.onSurfaceVariant,
                            modifier = Modifier.padding(start = 6.dp),
                        )
                        IconButton(onClick = { scheduledAt = null }, modifier = Modifier.size(32.dp)) {
                            Icon(Icons.Outlined.Close, contentDescription = stringResource(R.string.weldmail_send_later_clear), tint = MaterialTheme.colorScheme.onSurfaceVariant, modifier = Modifier.size(14.dp))
                        }
                    }
                }
                if (files.isNotEmpty()) AttachedFiles(files) { files.remove(it) }
                RichEditor(editor, Modifier.fillMaxWidth().heightIn(min = 220.dp).padding(start = Tokens.Spacing.l, end = Tokens.Spacing.l, top = Tokens.Spacing.s))
                // The signature as it goes out: under what was written, or under the quote when it is set to go below it.
                val quoted = prefill.mode != ComposeMode.NEW && prefill.quotedBody.isNotBlank()
                val signatureBelowQuote = quoted && signature?.position == SignaturePosition.BELOW
                signature?.takeUnless { signatureBelowQuote }?.let { SignaturePreview(it) { signatureMenu = true } }
                if (quoted) {
                    val quoteToggleLabel = stringResource(R.string.weldmail_compose_show_quoted)
                    Column(Modifier.padding(horizontal = Tokens.Spacing.l, vertical = Tokens.Spacing.s)) {
                        // The platform's "···" toggle for the quoted text, as the tool pills.
                        Box(
                            Modifier
                                .height(32.dp)
                                .width(48.dp)
                                .clip(ToolPillShape)
                                .background(MaterialTheme.colorScheme.surfaceVariant.copy(alpha = 0.6f))
                                .clickable { showQuote = !showQuote }
                                .semantics { contentDescription = quoteToggleLabel }
                                .tagged("compose-show-quote"),
                            contentAlignment = Alignment.Center,
                        ) {
                            Icon(Icons.Outlined.MoreHoriz, contentDescription = null, tint = MaterialTheme.colorScheme.onSurfaceVariant, modifier = Modifier.size(18.dp))
                        }
                        if (showQuote) {
                            Column(
                                Modifier
                                    .padding(top = Tokens.Spacing.s)
                                    .fillMaxWidth()
                                    .border(1.dp, MaterialTheme.colorScheme.outlineVariant, MaterialTheme.shapes.small)
                                    .padding(Tokens.Spacing.m),
                            ) {
                                val quoteStyle = MaterialTheme.typography.bodySmall
                                val muted = MaterialTheme.colorScheme.onSurfaceVariant
                                Text("---------- $quoteLabel ---------", style = quoteStyle, color = muted)
                                Text(quoteFrom, style = quoteStyle, color = muted)
                                Text(stringResource(R.string.weldmail_compose_quoted_date, fullTime(prefill.quotedDate)), style = quoteStyle, color = muted)
                                Text(quoteSubject, style = quoteStyle, color = muted)
                                Text(prefill.quotedBody, style = MaterialTheme.typography.bodyMedium, modifier = Modifier.padding(top = Tokens.Spacing.s))
                            }
                        }
                    }
                }
                signature?.takeIf { signatureBelowQuote }?.let { SignaturePreview(it) { signatureMenu = true } }
            }
        }
    }

    if (choosingTime) {
        SendLaterSheet(
            title = stringResource(R.string.weldmail_send_later_schedule_title),
            onDismiss = { choosingTime = false },
            onChoose = { at ->
                choosingTime = false
                scheduledAt = at
            },
            onPick = {
                choosingTime = false
                pickingDate = true
            },
        )
    }
    if (pickingDate) {
        DateTimeDialog(onDismiss = { pickingDate = false }) { at ->
            pickingDate = false
            scheduledAt = at
        }
    }
    if (writingWithAi) {
        val replying = MailAi.replies(prefill)
        WriteWithAiSheet(
            replying = replying,
            written = editor.text.trim(),
            write = { prompt, tone ->
                // A reply answers the message; a new email or a forward is drafted from the prompt.
                val account = from?.id ?: prefill.accountId
                val answering = prefill.messageId
                if (replying && answering != null) {
                    store.repository.aiReply(answering, account, prompt.ifBlank { null }, tone)
                } else {
                    store.repository.aiDraft(prompt, account, tone)
                }
            },
            rewrite = { how -> store.repository.aiRewrite(editor.text.trim(), how, from?.id ?: prefill.accountId) },
            onWritten = { written ->
                // What the AI wrote replaces the body (and fills an empty subject), with Undo.
                val before = Triple(editor.html, editor.text, subject)
                val body = written.body.trim()
                editor.setBody(MailAi.bodyHtml(body), body)
                val proposed = written.subject?.trim().orEmpty()
                if (proposed.isNotEmpty() && subject.isBlank()) subject = proposed
                notify.show(context.getString(R.string.weldmail_write_ai_written), context.getString(R.string.weldmail_common_undo)) {
                    editor.setBody(before.first, before.second)
                    subject = before.third
                }
            },
            onDismiss = { writingWithAi = false },
        )
    }
    alert?.let { (title, message) ->
        AlertDialog(
            onDismissRequest = { alert = null },
            title = { Text(title) },
            text = { Text(message) },
            confirmButton = { TextButton(onClick = { alert = null }) { Text(stringResource(CoreR.string.core_common_done)) } },
        )
    }
    confirmEmpty?.let { go ->
        AlertDialog(
            onDismissRequest = { confirmEmpty = null },
            title = { Text(stringResource(R.string.weldmail_compose_send_without_body_title)) },
            text = { Text(stringResource(R.string.weldmail_compose_send_without_body_message)) },
            confirmButton = {
                TextButton(onClick = {
                    confirmEmpty = null
                    go()
                }, modifier = Modifier.tagged("send-anyway")) { Text(stringResource(R.string.weldmail_compose_send_anyway)) }
            },
            dismissButton = { TextButton(onClick = { confirmEmpty = null }) { Text(stringResource(CoreR.string.core_common_cancel)) } },
        )
    }
}

/** One line of a field row: a 28dp recipient or field with 8dp above and below. */
private val FIELD_LINE_HEIGHT = 44.dp

/** The widest of the composer's field labels, in the labels' text style. */
@Composable
private fun fieldLabelWidth(): Dp {
    val style = MaterialTheme.typography.bodyMedium
    val labels = listOf(
        R.string.weldmail_compose_from,
        R.string.weldmail_compose_to,
        R.string.weldmail_compose_cc,
        R.string.weldmail_compose_bcc,
        R.string.weldmail_compose_subject,
    ).map { stringResource(it) }
    val measurer = rememberTextMeasurer()
    val density = LocalDensity.current
    return remember(labels, style, density) {
        with(density) { labels.maxOf { measurer.measure(it, style, maxLines = 1).size.width }.toDp() }
    }
}

@Composable
private fun FormatToggle(on: Boolean, icon: ImageVector, label: Int, onClick: () -> Unit) {
    IconToggleButton(checked = on, onCheckedChange = { onClick() }, modifier = Modifier.size(GlassControlInner)) {
        Box(
            Modifier.size(32.dp).background(if (on) MaterialTheme.colorScheme.background else Color.Transparent, MaterialTheme.shapes.small),
            contentAlignment = Alignment.Center,
        ) {
            Icon(
                icon,
                contentDescription = stringResource(label),
                tint = if (on) MaterialTheme.colorScheme.onSurface else MaterialTheme.colorScheme.onSurfaceVariant,
                modifier = Modifier.size(18.dp),
            )
        }
    }
}

/** A footer tool, as the platform's: a muted icon, on a muted square while its panel or setting is on. */
@Composable
private fun ToolButton(icon: ImageVector, label: Int, modifier: Modifier = Modifier, on: Boolean = false, enabled: Boolean = true, onClick: () -> Unit) {
    IconButton(onClick = onClick, enabled = enabled, modifier = modifier.size(GlassControlInner)) {
        Box(
            Modifier.size(32.dp).background(if (on) MaterialTheme.colorScheme.background else Color.Transparent, CircleShape),
            contentAlignment = Alignment.Center,
        ) {
            Icon(
                icon,
                contentDescription = stringResource(label),
                tint = if (on) MaterialTheme.colorScheme.onSurface else MaterialTheme.colorScheme.onSurfaceVariant,
                modifier = Modifier.size(18.dp),
            )
        }
    }
}

/** The footer's pills: the tools, and the formatting row. */
private val ToolPillShape = RoundedCornerShape(percent = 50)

/** The signatures the mailbox may use, and "No signature", the current one ticked. */
@Composable
private fun SignatureMenu(
    expanded: Boolean,
    choices: List<MailSignature>,
    current: MailSignature?,
    onDismiss: () -> Unit,
    onChoose: (MailSignature?) -> Unit,
) {
    DropdownMenu(expanded = expanded, onDismissRequest = onDismiss) {
        DropdownMenuItem(
            text = { Text(stringResource(R.string.weldmail_compose_no_signature)) },
            trailingIcon = { SignatureTick(current == null) },
            onClick = { onChoose(null) },
            modifier = Modifier.tagged("compose-signature-none"),
        )
        choices.forEach { choice ->
            DropdownMenuItem(
                text = { Text(choice.name, maxLines = 1, overflow = TextOverflow.Ellipsis) },
                trailingIcon = { SignatureTick(choice.id == current?.id) },
                onClick = { onChoose(choice) },
            )
        }
    }
}

@Composable
private fun SignatureTick(on: Boolean) {
    if (on) Icon(Icons.Outlined.Check, contentDescription = null) else Spacer(Modifier.size(24.dp))
}

/**
 * The signature the mail goes out with, as text under the message: it isn't
 * edited here (signatures are made on the web), a tap opens the picker.
 */
@Composable
private fun SignaturePreview(signature: MailSignature, onClick: () -> Unit) {
    Text(
        signature.text.ifBlank { signature.name },
        style = MaterialTheme.typography.bodyMedium,
        color = MaterialTheme.colorScheme.onSurfaceVariant,
        modifier = Modifier
            .fillMaxWidth()
            .clickable(onClickLabel = stringResource(R.string.weldmail_compose_signature), onClick = onClick)
            .padding(horizontal = Tokens.Spacing.l, vertical = Tokens.Spacing.s)
            .tagged("compose-signature-preview"),
    )
}

/**
 * A compose field, as Gmail's: the muted label with the value right after it,
 * with no line between the rows. With [focus], a tap anywhere on the row (the
 * label, the empty space after the text) puts the cursor in that field.
 */
@Composable
private fun FieldRow(
    label: String,
    invalid: Boolean = false,
    focus: FocusRequester? = null,
    alignment: Alignment.Vertical = Alignment.CenterVertically,
    content: @Composable RowScope.() -> Unit,
) {
    val tapToFocus = if (focus == null) Modifier else Modifier.clickable(
        interactionSource = remember { MutableInteractionSource() },
        indication = null,
    ) { focus.requestFocus() }
    Column {
        Row(
            Modifier.fillMaxWidth().heightIn(min = FIELD_LINE_HEIGHT).then(tapToFocus).padding(horizontal = Tokens.Spacing.l),
            verticalAlignment = alignment,
        ) {
            // As wide as the widest label, so every value starts in one column; a
            // line tall, so it stays beside the first line of a field that grows.
            Box(Modifier.width(fieldLabelWidth() + Tokens.Spacing.s).heightIn(min = FIELD_LINE_HEIGHT), contentAlignment = Alignment.CenterStart) {
                Text(
                    label,
                    style = MaterialTheme.typography.bodyMedium,
                    color = if (invalid) MaterialTheme.colorScheme.error else MaterialTheme.colorScheme.onSurfaceVariant,
                    maxLines = 1,
                )
            }
            content()
        }
    }
}

/** "From": the sending account's initial and name; a picker when there is more than one. */
@Composable
private fun FromRow(from: MailAccount?, accounts: List<MailAccount>, onChoose: (MailAccount) -> Unit) {
    var open by remember { mutableStateOf(false) }
    val muted = MaterialTheme.colorScheme.onSurfaceVariant
    FieldRow(stringResource(R.string.weldmail_compose_from)) {
        Box(Modifier.weight(1f)) {
            Row(
                Modifier
                    .clip(MaterialTheme.shapes.small)
                    .clickable(enabled = accounts.size > 1) { open = true }
                    .padding(horizontal = 6.dp, vertical = Tokens.Spacing.xs)
                    .tagged("compose-from"),
                verticalAlignment = Alignment.CenterVertically,
            ) {
                if (from != null) {
                    val name = from.displayName.ifBlank { from.email }
                    // The same single-initial avatar as the inbox rows, in the platform colour for the name.
                    MailAvatar(name, size = 19.dp)
                    Text(
                        name,
                        style = MaterialTheme.typography.bodyMedium,
                        fontWeight = FontWeight.Medium,
                        maxLines = 1,
                        overflow = TextOverflow.Ellipsis,
                        modifier = Modifier.padding(start = 6.dp).weight(1f, fill = false),
                    )
                }
                if (accounts.size > 1) {
                    Icon(Icons.Outlined.ArrowDropDown, contentDescription = stringResource(R.string.weldmail_compose_from), tint = muted, modifier = Modifier.size(18.dp))
                }
            }
            DropdownMenu(expanded = open, onDismissRequest = { open = false }) {
                accounts.forEach { account ->
                    val name = account.displayName.ifBlank { account.email }
                    DropdownMenuItem(
                        text = {
                            Column {
                                Text(name, style = MaterialTheme.typography.bodyMedium, maxLines = 1)
                                if (name != account.email) Text(account.email, style = MaterialTheme.typography.bodySmall, color = muted, maxLines = 1)
                            }
                        },
                        onClick = {
                            onChoose(account)
                            open = false
                        },
                    )
                }
            }
        }
    }
}

/**
 * A recipient: a small person icon and the address, as plain text. Tapped, it
 * offers to take the address off, so a stray tap removes nothing.
 */
@Composable
private fun RecipientToken(email: String, onRemove: () -> Unit) {
    val muted = MaterialTheme.colorScheme.onSurfaceVariant
    var open by remember { mutableStateOf(false) }
    Box {
        Row(
            Modifier
                .height(28.dp)
                .clip(MaterialTheme.shapes.small)
                .clickable(onClickLabel = stringResource(R.string.weldmail_compose_remove_recipient, email)) { open = true },
            verticalAlignment = Alignment.CenterVertically,
        ) {
            // The same size as the avatar after From.
            Box(Modifier.size(19.dp).background(MaterialTheme.colorScheme.surfaceVariant, AvatarShape), contentAlignment = Alignment.Center) {
                Icon(Icons.Outlined.Person, contentDescription = null, tint = muted, modifier = Modifier.size(13.dp))
            }
            Text(
                email,
                style = MaterialTheme.typography.bodyMedium,
                maxLines = 1,
                overflow = TextOverflow.Ellipsis,
                modifier = Modifier.padding(start = 6.dp).widthIn(max = 260.dp),
            )
        }
        DropdownMenu(expanded = open, onDismissRequest = { open = false }) {
            Text(
                email,
                style = MaterialTheme.typography.bodySmall,
                color = muted,
                maxLines = 1,
                overflow = TextOverflow.Ellipsis,
                modifier = Modifier.padding(horizontal = Tokens.Spacing.l, vertical = Tokens.Spacing.xs),
            )
            DropdownMenuItem(
                text = { Text(stringResource(R.string.weldmail_compose_remove_recipient_action), color = MaterialTheme.colorScheme.error) },
                leadingIcon = { Icon(Icons.Outlined.RemoveCircleOutline, contentDescription = null, tint = MaterialTheme.colorScheme.error) },
                onClick = {
                    open = false
                    onRemove()
                },
            )
        }
    }
}

/**
 * A recipient field: its addresses one under the other, the typing field
 * after the last one. In use, the field gets a line of its own once there is
 * no room for it there; empty and out of focus, it never adds a line.
 */
@OptIn(ExperimentalLayoutApi::class)
@Composable
private fun RecipientRow(
    field: Field,
    label: String,
    chips: MutableList<String>,
    typed: String,
    invalid: Boolean,
    onTyped: (String) -> Unit,
    onCommit: () -> Unit,
    onFocus: (Boolean) -> Unit,
    trailing: (@Composable () -> Unit)? = null,
) {
    val focus = remember { FocusRequester() }
    var focused by remember { mutableStateOf(false) }
    val inUse = focused || typed.isNotEmpty()
    FieldRow(label, invalid, focus, alignment = Alignment.Top) {
        Column(
            Modifier.weight(1f).padding(vertical = (FIELD_LINE_HEIGHT - 28.dp) / 2),
            verticalArrangement = Arrangement.spacedBy(Tokens.Spacing.xs),
        ) {
            chips.dropLast(1).forEachIndexed { index, email -> RecipientToken(email) { if (index < chips.size) chips.removeAt(index) } }
            FlowRow(
                horizontalArrangement = Arrangement.spacedBy(Tokens.Spacing.xs),
                verticalArrangement = Arrangement.spacedBy(Tokens.Spacing.xs),
            ) {
                chips.lastOrNull()?.let { email ->
                    val index = chips.size - 1
                    RecipientToken(email) { if (index < chips.size) chips.removeAt(index) }
                }
                BasicTextField(
                    value = typed,
                    onValueChange = onTyped,
                    singleLine = true,
                    keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Email, imeAction = ImeAction.Next, autoCorrectEnabled = false),
                    keyboardActions = KeyboardActions(onNext = { onCommit() }),
                    textStyle = MaterialTheme.typography.bodyMedium.copy(color = MaterialTheme.colorScheme.onSurface),
                    cursorBrush = SolidColor(MaterialTheme.colorScheme.onSurface),
                    modifier = Modifier
                        .weight(1f)
                        .widthIn(min = if (inUse) 120.dp else 0.dp)
                        .padding(vertical = 6.dp)
                        .focusRequester(focus)
                        .onFocusChanged {
                            focused = it.isFocused
                            onFocus(it.isFocused)
                        }
                        .tagged("compose-${field.name.lowercase()}"),
                )
            }
        }
        if (trailing != null) {
            Row(Modifier.heightIn(min = FIELD_LINE_HEIGHT), verticalAlignment = Alignment.CenterVertically) { trailing() }
        }
    }
}

@Composable
private fun Suggestions(query: String, people: List<Person>, onChoose: (String) -> Unit) {
    if (query.isBlank()) return
    val matches = people.filter { !it.email.isNullOrBlank() }
    Column(Modifier.fillMaxWidth().tagged("compose-suggestions")) {
        matches.forEach { person ->
            val email = person.email.orEmpty()
            Row(
                Modifier.fillMaxWidth().clickable { onChoose(email) }.padding(horizontal = Tokens.Spacing.l, vertical = Tokens.Spacing.s),
                verticalAlignment = Alignment.CenterVertically,
            ) {
                MailAvatar(person.name ?: email, url = person.avatarUrl)
                Column(Modifier.padding(start = Tokens.Spacing.m)) {
                    Text(person.name ?: email, style = MaterialTheme.typography.bodyMedium, fontWeight = FontWeight.Medium, maxLines = 1, overflow = TextOverflow.Ellipsis)
                    if (person.name != null) {
                        Text(email, style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.onSurfaceVariant, maxLines = 1, overflow = TextOverflow.Ellipsis)
                    }
                }
            }
        }
        Row(
            Modifier.fillMaxWidth().clickable { onChoose(query.trim()) }.padding(horizontal = Tokens.Spacing.l, vertical = 10.dp).tagged("compose-add-typed"),
            verticalAlignment = Alignment.CenterVertically,
        ) {
            Icon(Icons.Outlined.Add, contentDescription = null, tint = MaterialTheme.colorScheme.onSurfaceVariant, modifier = Modifier.size(18.dp))
            Text(stringResource(R.string.weldmail_compose_add_contact, query.trim()), style = MaterialTheme.typography.bodyMedium, modifier = Modifier.padding(start = Tokens.Spacing.m))
        }
        HorizontalDivider(color = MaterialTheme.colorScheme.outlineVariant)
    }
}

/** The files going along, as the platform's attachments box: a muted panel with the count and each file. */
@OptIn(ExperimentalLayoutApi::class)
@Composable
private fun AttachedFiles(files: List<PickedFile>, onRemove: (PickedFile) -> Unit) {
    Column(
        Modifier
            .padding(horizontal = Tokens.Spacing.l, vertical = Tokens.Spacing.s)
            .fillMaxWidth()
            .clip(MaterialTheme.shapes.medium)
            .background(MaterialTheme.colorScheme.surfaceVariant.copy(alpha = 0.5f))
            .border(1.dp, MaterialTheme.colorScheme.outlineVariant, MaterialTheme.shapes.medium)
            .padding(Tokens.Spacing.m),
    ) {
        Row(verticalAlignment = Alignment.CenterVertically) {
            Icon(Icons.Outlined.AttachFile, contentDescription = null, modifier = Modifier.size(14.dp))
            Text(
                pluralStringResource(R.plurals.weldmail_message_attachments, files.size, files.size),
                style = MaterialTheme.typography.bodyMedium,
                fontWeight = FontWeight.Medium,
                modifier = Modifier.padding(start = 6.dp),
            )
        }
        FlowRow(
            Modifier.padding(top = Tokens.Spacing.s),
            horizontalArrangement = Arrangement.spacedBy(Tokens.Spacing.s),
            verticalArrangement = Arrangement.spacedBy(Tokens.Spacing.s),
        ) {
            files.forEach { file ->
                Row(
                    Modifier
                        .height(30.dp)
                        .clip(MaterialTheme.shapes.small)
                        .background(MaterialTheme.colorScheme.background)
                        .border(1.dp, MaterialTheme.colorScheme.outlineVariant, MaterialTheme.shapes.small)
                        .clickable { onRemove(file) }
                        .padding(horizontal = Tokens.Spacing.s),
                    verticalAlignment = Alignment.CenterVertically,
                ) {
                    Text(file.name, style = MaterialTheme.typography.bodySmall, maxLines = 1, overflow = TextOverflow.Ellipsis, modifier = Modifier.widthIn(max = 180.dp))
                    Icon(
                        Icons.Outlined.Close,
                        contentDescription = stringResource(R.string.weldmail_compose_remove_attachment, file.name),
                        tint = MaterialTheme.colorScheme.onSurfaceVariant,
                        modifier = Modifier.padding(start = 6.dp).size(14.dp),
                    )
                }
            }
        }
    }
}

/** The body: an editable page (`contenteditable`), as the Expo app's editor, with formatting from the toolbar. */
@Composable
private fun RichEditor(state: EditorState, modifier: Modifier) {
    val textColor = MaterialTheme.colorScheme.onSurface.toArgb()
    val mutedColor = MaterialTheme.colorScheme.onSurfaceVariant.toArgb()
    val linkColor = Tokens.Palette.link.current().toArgb()
    val placeholder = stringResource(R.string.weldmail_compose_body_placeholder)
    val html = remember(textColor, mutedColor, linkColor, placeholder) { editorHtml(cssColor(textColor), cssColor(mutedColor), cssColor(linkColor), placeholder) }
    AndroidView(
        modifier = modifier.tagged("compose-body"),
        factory = { context ->
            WebView(context).apply {
                setBackgroundColor(android.graphics.Color.TRANSPARENT)
                settings.javaScriptEnabled = true
                settings.allowFileAccess = false
                settings.allowContentAccess = false
                addJavascriptInterface(EditorBridge(state), "WeldMailEditor")
                loadDataWithBaseURL("https://compose.local/", html, "text/html", "utf-8", null)
                state.view = this
            }
        },
    )
}

private class EditorBridge(private val state: EditorState) {
    private val main = Handler(Looper.getMainLooper())

    @JavascriptInterface
    fun change(html: String, text: String) {
        main.post {
            state.html = html
            state.text = text
        }
    }

    @JavascriptInterface
    fun formats(json: String) {
        main.post {
            runCatching {
                val formats = JSONObject(json)
                state.bold = formats.optBoolean("b")
                state.italic = formats.optBoolean("i")
                state.underline = formats.optBoolean("u")
                state.bullets = formats.optBoolean("l")
                state.numbers = formats.optBoolean("ol")
            }
        }
    }
}

private fun cssColor(argb: Int): String = String.format(java.util.Locale.ROOT, "#%06X", argb and 0xFFFFFF)

/** The editor page, in the platform's body text (14px) and colours: muted placeholder, link-coloured links. */
private fun editorHtml(textColor: String, mutedColor: String, linkColor: String, placeholder: String): String =
    "<!DOCTYPE html><html><head><meta name=\"viewport\" content=\"width=device-width,initial-scale=1,maximum-scale=1,user-scalable=no\">" +
        "<style>*{box-sizing:border-box;margin:0;padding:0}html,body{background:transparent}" +
        "#e{font-family:system-ui,-apple-system,sans-serif;font-size:14px;line-height:1.6;color:$textColor;padding:10px 0;min-height:200px;outline:none;word-wrap:break-word}" +
        "#e:empty:before{content:attr(data-placeholder);color:$mutedColor;pointer-events:none}#e ul,#e ol{padding-left:20px;margin:4px 0}#e a{color:$linkColor}</style></head>" +
        "<body><div id=\"e\" contenteditable=\"true\" data-placeholder=\"${MailLogic.escapeHtml(placeholder)}\"></div><script>" +
        "var e=document.getElementById('e');" +
        "function s(){WeldMailEditor.change(e.innerHTML,e.innerText)}" +
        "function f(){WeldMailEditor.formats(JSON.stringify({b:document.queryCommandState('bold'),i:document.queryCommandState('italic'),u:document.queryCommandState('underline'),l:document.queryCommandState('insertUnorderedList'),ol:document.queryCommandState('insertOrderedList')}))}" +
        "e.addEventListener('input',s);document.addEventListener('selectionchange',f);" +
        "window.weldFormat=function(c){e.focus();document.execCommand(c,false,null);f();s()};" +
        "window.weldSet=function(h){e.innerHTML=h;s();f()};" +
        "</script></body></html>"

