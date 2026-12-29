package com.weldsuite.weldbooks.ui

import android.graphics.BitmapFactory
import android.net.Uri
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.PickVisualMediaRequest
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.foundation.Image
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.imePadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.outlined.Send
import androidx.compose.material.icons.outlined.AutoAwesome
import androidx.compose.material.icons.outlined.CameraAlt
import androidx.compose.material.icons.outlined.CheckCircle
import androidx.compose.material3.Icon
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.asImageBitmap
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.res.pluralStringResource
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.LiveRegionMode
import androidx.compose.ui.semantics.liveRegion
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.core.content.FileProvider
import com.weldsuite.weldbooks.LocalFile
import com.weldsuite.weldbooks.OfflineQueue
import com.weldsuite.weldbooks.R
import com.weldsuite.weldbooks.logic.BooksTopics
import com.weldsuite.weldbooks.logic.Question
import com.weldsuite.weldbooks.logic.QuestionAnswer
import com.weldsuite.weldbooks.logic.QuestionIdea
import com.weldsuite.weldbooks.logic.QuestionList
import com.weldsuite.weldbooks.logic.Questions
import java.io.File
import java.util.UUID
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import org.weldsuite.ui.Button
import org.weldsuite.ui.CircularProgressIndicator
import org.weldsuite.ui.IconButton
import org.weldsuite.ui.OutlinedButton
import org.weldsuite.ui.RealtimeRefresh
import org.weldsuite.ui.TextButton
import org.weldsuite.ui.Tokens
import org.weldsuite.ui.tagged

/** What was answered last, to take it back. */
private data class Answered(val question: Question, val text: String, val lineIds: List<String>)

/** What was understood from the person's words or their photo, waiting for a yes. */
private data class Understood(val idea: QuestionIdea, val answer: QuestionAnswer, val documentId: String?)

/**
 * The payments the books could not place, one at a time: the payment large,
 * the question under it, and answers a thumb can reach. A photo of the
 * receipt answers most of them. Every answer is booked at once and can be
 * taken back.
 */
@Composable
fun QuestionsScreen(onBack: () -> Unit) {
    val books = LocalBooks.current
    val notify = LocalNotify.current
    val errors = LocalErrors.current
    val scope = rememberCoroutineScope()
    val loaded = rememberLoaded { books.repository.questions() }
    RealtimeRefresh(books.env, BooksTopics.banking) { loaded.load() }
    var chosen by rememberSaveable { mutableStateOf<String?>(null) }
    var last by remember { mutableStateOf<Answered?>(null) }
    var booking by remember { mutableStateOf(false) }
    val texts = answerTexts()
    val bookFailed = stringResource(R.string.weldbooks_questions_book_failed)
    val undoFailed = stringResource(R.string.weldbooks_questions_undo_failed)
    val notKept = stringResource(R.string.weldbooks_questions_receipt_not_kept)

    fun book(open: List<Question>, question: Question, answer: QuestionAnswer, documentId: String?, onFailed: () -> Unit) {
        if (booking) return
        booking = true
        // Leaving the screen does not stop it halfway: the receipt still goes with the payment.
        books.env.scope.launch {
            runCatching { books.repository.answer(question.id, answer) }
                .onSuccess { booked ->
                    if (documentId != null) runCatching { books.repository.attachReceipt(question.id, documentId) }.onFailure { notify(notKept) }
                    last = Answered(question, texts(answer), booked)
                    chosen = Questions.after(open, question.id)
                    loaded.update { list -> list.copy(questions = list.questions.filter { it.id !in booked && it.id != question.id }) }
                }
                .onFailure {
                    if (it is CancellationException) throw it
                    onFailed()
                    notify(errors.describe(it, bookFailed))
                }
            booking = false
        }
    }

    fun undo(entry: Answered) {
        if (booking) return
        booking = true
        scope.launch {
            runCatching { books.repository.undoAnswer(entry.lineIds) }.onFailure { notify(errors.describe(it, undoFailed)) }
            last = null
            chosen = entry.question.id
            loaded.load()
            booking = false
        }
    }

    val open = loaded.data?.questions.orEmpty()
    val current = open.firstOrNull { it.id == chosen } ?: open.firstOrNull()
    BooksScaffold(
        title = if (open.size > 1 && current != null) {
            stringResource(R.string.weldbooks_questions_step, (open.indexOf(current) + 1).toString(), open.size.toString())
        } else {
            stringResource(R.string.weldbooks_questions_title)
        },
        onBack = onBack,
    ) { padding ->
        LoadedContent(loaded, stringResource(R.string.weldbooks_questions_load_error), Modifier.padding(padding)) { list ->
            Column(Modifier.fillMaxSize().imePadding().tagged("questions")) {
                last?.let { entry -> LastAnswer(entry.text, enabled = !booking) { undo(entry) } }
                if (current == null) {
                    NoQuestions(list)
                } else {
                    androidx.compose.runtime.key(current.id) {
                        QuestionView(
                            current,
                            busy = booking,
                            onSkip = { chosen = Questions.after(open, current.id) }.takeIf { open.size > 1 },
                            onAnswer = { answer, documentId, onFailed -> book(open, current, answer, documentId, onFailed) },
                        )
                    }
                }
            }
        }
    }
}

/** What an answer did, in words. */
@Composable
private fun answerTexts(): (QuestionAnswer) -> String {
    val matched = stringResource(R.string.weldbooks_questions_booked_match)
    val private = stringResource(R.string.weldbooks_questions_booked_private)
    val transfer = stringResource(R.string.weldbooks_questions_booked_transfer)
    val booked = stringResource(R.string.weldbooks_questions_booked, "%ACCOUNT%")
    return { answer ->
        when (answer.how) {
            "match" -> matched
            "private" -> private
            "transfer" -> transfer
            else -> booked.replace("%ACCOUNT%", answer.accountName.orEmpty())
        }
    }
}

/** The answer just given, with the way back. */
@Composable
private fun LastAnswer(text: String, enabled: Boolean, onUndo: () -> Unit) {
    Row(
        Modifier.fillMaxWidth().padding(start = Tokens.Spacing.l, end = Tokens.Spacing.s).tagged("question-answered"),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(Tokens.Spacing.s),
    ) {
        Icon(Icons.Outlined.CheckCircle, contentDescription = null, tint = Tokens.Palette.agentInk.current(), modifier = Modifier.size(18.dp))
        Text(text, style = MaterialTheme.typography.bodyMedium, modifier = Modifier.weight(1f).semantics { liveRegion = LiveRegionMode.Polite })
        TextButton(onClick = onUndo, enabled = enabled, modifier = Modifier.tagged("question-undo")) { Text(stringResource(R.string.weldbooks_questions_undo)) }
    }
}

@Composable
private fun NoQuestions(list: QuestionList) {
    BooksEmptyState(
        Icons.Outlined.CheckCircle,
        stringResource(R.string.weldbooks_questions_empty_title),
        if (list.others > 0) pluralStringResource(R.plurals.weldbooks_questions_empty_others, list.others, list.others)
        else stringResource(R.string.weldbooks_questions_empty_description),
        modifier = Modifier.tagged("questions-empty"),
    )
}

/** One question. Everything it holds belongs to this payment: the next question starts clean. */
@Composable
private fun QuestionView(question: Question, busy: Boolean, onSkip: (() -> Unit)?, onAnswer: (QuestionAnswer, String?, () -> Unit) -> Unit) {
    val books = LocalBooks.current
    val context = LocalContext.current
    val scope = rememberCoroutineScope()
    var idea by remember { mutableStateOf<QuestionIdea?>(null) }
    var understood by remember { mutableStateOf<Understood?>(null) }
    var photo by remember { mutableStateOf<String?>(null) }
    // The receipt in the photo above: it goes with whatever answer is given.
    var receiptId by remember { mutableStateOf<String?>(null) }
    var gone by remember { mutableStateOf(false) }
    var photoUri by rememberSaveable { mutableStateOf<String?>(null) }
    var reading by remember { mutableStateOf(false) }
    var thinking by remember { mutableStateOf(false) }
    var problem by remember { mutableStateOf<Int?>(null) }
    var other by rememberSaveable { mutableStateOf(false) }
    var words by rememberSaveable { mutableStateOf("") }

    // Only a payment nobody knows needs a guess; without one the answers stand as they are.
    LaunchedEffect(Unit) {
        if (question.kind == "new") idea = runCatching { books.repository.think(question.id) }.getOrNull()
    }

    /** A photo that no answer goes with does not wait in the inbox, where it could be booked once more. */
    fun letGo() {
        val id = receiptId ?: return
        receiptId = null
        books.env.scope.launch { runCatching { books.repository.dropReceipt(id) } }
    }

    // Leaving the question lets go of the photo too.
    DisposableEffect(Unit) {
        onDispose {
            gone = true
            letGo()
        }
    }

    /** The answer takes the photo along, and hands it back when it could not be booked. */
    fun give(answer: QuestionAnswer) {
        val id = receiptId
        receiptId = null
        onAnswer(answer, id) {
            receiptId = id
            if (gone) letGo()
        }
    }

    fun read(receipt: CapturedReceipt?) {
        letGo()
        problem = null
        understood = null
        photo = receipt?.path
        if (receipt == null) {
            problem = R.string.weldbooks_questions_unread
            return
        }
        reading = true
        scope.launch {
            runCatching {
                val bytes = withContext(Dispatchers.IO) { File(receipt.path).readBytes() }
                val id = books.repository.uploadReceipt(LocalFile(bytes, OfflineQueue.receiptFileName(receipt.mimeType), receipt.mimeType))
                receiptId = id
                books.repository.processDocument(id)
                val thought = books.repository.think(question.id, documentId = id)
                val answer = Questions.understood(thought, question)
                // It says something, but not what: the person's words still can, and the receipt goes with them.
                if (answer == null) problem = R.string.weldbooks_questions_receipt_unclear else understood = Understood(thought, answer, id)
            }.onFailure {
                letGo()
                if (it is CancellationException) throw it
                problem = R.string.weldbooks_questions_unread
            }
            reading = false
        }
    }

    fun say() {
        val text = words.trim()
        if (text.isEmpty() || thinking) return
        problem = null
        thinking = true
        scope.launch {
            val thought = runCatching { books.repository.think(question.id, words = text) }.getOrNull()
            val answer = thought?.let { Questions.understood(it, question) }
            if (thought == null || answer == null) problem = R.string.weldbooks_questions_not_understood else understood = Understood(thought, answer, null)
            thinking = false
        }
    }

    val camera = rememberLauncherForActivityResult(ActivityResultContracts.TakePicture()) { taken ->
        val uri = photoUri?.let(Uri::parse)
        if (taken && uri != null) scope.launch { read(capture(context, uri, "image/jpeg")) }
    }
    val gallery = rememberLauncherForActivityResult(ActivityResultContracts.PickVisualMedia()) { uri ->
        if (uri != null) scope.launch { read(capture(context, uri, null)) }
    }
    fun takePhoto() {
        val uri = FileProvider.getUriForFile(context, "${context.packageName}.files", File(receiptsDir(context), "camera-${UUID.randomUUID()}.jpg"))
        photoUri = uri.toString()
        runCatching { camera.launch(uri) }
    }

    val sure = understood
    val yes = Questions.yes(question)
    val waiting = busy || reading || thinking
    Column(Modifier.fillMaxSize().verticalScroll(rememberScrollState()).padding(Tokens.Spacing.l), verticalArrangement = Arrangement.SpaceBetween) {
        Payment(question, photo)
        Column(Modifier.fillMaxWidth().padding(top = Tokens.Spacing.xl), verticalArrangement = Arrangement.spacedBy(Tokens.Spacing.s)) {
            Lead(
                headline = sure?.let { heard(it) } ?: questionText(question),
                notes = when {
                    reading -> listOf(stringResource(R.string.weldbooks_questions_reading))
                    sure != null -> receiptNotes(sure, question)
                    else -> notes(question, idea, problem)
                },
                working = reading || thinking,
            )
            when {
                reading -> Unit
                sure != null -> {
                    BigButton(stringResource(if (sure.documentId != null) R.string.weldbooks_questions_good else R.string.weldbooks_questions_confirm), "question-good", !waiting, main = true) {
                        give(sure.answer)
                    }
                    if (sure.documentId != null) {
                        BigButton(stringResource(R.string.weldbooks_questions_again), "question-again", !waiting, onClick = ::takePhoto)
                    }
                    TextButton(onClick = {
                        letGo()
                        understood = null
                        photo = null
                    }, enabled = !waiting, modifier = Modifier.fillMaxWidth().tagged("question-back")) { Text(stringResource(R.string.weldbooks_questions_back)) }
                }
                yes != null && !other -> {
                    BigButton(yesLabel(question), "question-yes", !waiting, main = true) { give(yes) }
                    BigButton(stringResource(R.string.weldbooks_questions_no), "question-no", !waiting) { other = true }
                }
                else -> OtherAnswers(
                    question,
                    idea,
                    enabled = !waiting,
                    onPhoto = ::takePhoto,
                    onGallery = { gallery.launch(PickVisualMediaRequest(ActivityResultContracts.PickVisualMedia.ImageOnly)) },
                    onAnswer = ::give,
                )
            }
            if (sure == null && !reading) {
                OwnWords(words, enabled = !waiting, onChange = { words = it }, onSend = ::say)
                if (onSkip != null) {
                    TextButton(onClick = {
                        letGo()
                        onSkip()
                    }, enabled = !waiting, modifier = Modifier.fillMaxWidth().tagged("question-skip")) { Text(stringResource(R.string.weldbooks_questions_skip)) }
                }
            }
        }
    }
}

/** The payment itself: who, how much, when; or the photo of its receipt. */
@Composable
private fun Payment(question: Question, photo: String?) {
    val books = LocalBooks.current
    val bitmap = remember(photo) { photo?.let(BitmapFactory::decodeFile) }
    Column(Modifier.fillMaxWidth().padding(vertical = Tokens.Spacing.xl), horizontalAlignment = Alignment.CenterHorizontally, verticalArrangement = Arrangement.spacedBy(Tokens.Spacing.s)) {
        if (bitmap != null) {
            Image(
                bitmap.asImageBitmap(),
                contentDescription = stringResource(R.string.weldbooks_scan_receipt),
                contentScale = ContentScale.Fit,
                modifier = Modifier.fillMaxWidth().heightIn(max = 260.dp).tagged("question-photo"),
            )
        }
        Text(question.name ?: stringResource(R.string.weldbooks_questions_someone), style = MaterialTheme.typography.titleMedium, textAlign = TextAlign.Center)
        Text(
            books.money(question.amount, question.currency.ifEmpty { null }),
            style = (if (bitmap == null) MaterialTheme.typography.displaySmall.copy(fontSize = 44.sp, lineHeight = 52.sp) else MaterialTheme.typography.titleLarge).merge(Tabular),
            fontWeight = FontWeight.Medium,
            textAlign = TextAlign.Center,
            modifier = Modifier.tagged("question-amount"),
        )
        Text(books.date(question.date), style = MaterialTheme.typography.bodyMedium, color = MaterialTheme.colorScheme.onSurfaceVariant)
    }
}

/** What the assistant asks or understood, and what to know with it. Read aloud when it changes. */
@Composable
private fun Lead(headline: String, notes: List<String>, working: Boolean) {
    Row(
        Modifier.fillMaxWidth().padding(bottom = Tokens.Spacing.m).semantics(mergeDescendants = true) { liveRegion = LiveRegionMode.Polite },
        horizontalArrangement = Arrangement.spacedBy(Tokens.Spacing.m),
    ) {
        if (working) {
            CircularProgressIndicator(Modifier.size(24.dp))
        } else {
            Icon(Icons.Outlined.AutoAwesome, contentDescription = null, tint = Tokens.Palette.agentInk.current(), modifier = Modifier.size(24.dp))
        }
        Column(verticalArrangement = Arrangement.spacedBy(4.dp)) {
            Text(headline, style = MaterialTheme.typography.titleLarge, fontWeight = FontWeight.Medium, modifier = Modifier.tagged("question-text"))
            notes.forEach { Text(it, style = MaterialTheme.typography.bodyMedium, color = MaterialTheme.colorScheme.onSurfaceVariant) }
        }
    }
}

/** Every answer but "Yes": a photo of the receipt, the accounts that fit, private, a transfer. */
@Composable
private fun OtherAnswers(
    question: Question,
    idea: QuestionIdea?,
    enabled: Boolean,
    onPhoto: () -> Unit,
    onGallery: () -> Unit,
    onAnswer: (QuestionAnswer) -> Unit,
) {
    // Money that came in has no receipt to photograph.
    if (!question.moneyIn) {
        BigButton(stringResource(R.string.weldbooks_questions_take_photo), "question-camera", enabled, main = true, icon = Icons.Outlined.CameraAlt, onClick = onPhoto)
    }
    Questions.choices(question, idea).forEach { account ->
        BigButton(account.name, "question-choice", enabled) { onAnswer(Questions.category(question, account)) }
    }
    BigButton(stringResource(R.string.weldbooks_questions_private), "question-private", enabled) { onAnswer(Questions.private(question)) }
    if (question.kind != "transfer") {
        BigButton(stringResource(R.string.weldbooks_questions_transfer_answer), "question-transfer", enabled) { onAnswer(QuestionAnswer("transfer")) }
    }
    if (!question.moneyIn) {
        TextButton(onClick = onGallery, enabled = enabled, modifier = Modifier.fillMaxWidth().tagged("question-gallery")) { Text(stringResource(R.string.weldbooks_questions_choose_photo)) }
    }
}

@Composable
private fun BigButton(label: String, tag: String, enabled: Boolean, main: Boolean = false, icon: ImageVector? = null, onClick: () -> Unit) {
    val modifier = Modifier.fillMaxWidth().heightIn(min = 48.dp).tagged(tag)
    val content: @Composable () -> Unit = {
        if (icon != null) Icon(icon, contentDescription = null, modifier = Modifier.size(18.dp))
        Text(label, textAlign = TextAlign.Center, modifier = if (icon != null) Modifier.padding(start = Tokens.Spacing.s) else Modifier)
    }
    if (main) Button(onClick, modifier, enabled) { content() } else OutlinedButton(onClick, modifier, enabled) { content() }
}

/** A field for the person's own words. */
@Composable
private fun OwnWords(words: String, enabled: Boolean, onChange: (String) -> Unit, onSend: () -> Unit) {
    PlatformInput(
        value = words,
        onValueChange = { onChange(it.take(500)) },
        placeholder = stringResource(R.string.weldbooks_questions_own_words),
        trailing = {
            IconButton(onClick = onSend, enabled = enabled && words.isNotBlank(), modifier = Modifier.size(24.dp).tagged("question-send")) {
                Icon(Icons.AutoMirrored.Outlined.Send, contentDescription = stringResource(R.string.weldbooks_questions_send), modifier = Modifier.size(20.dp))
            }
        },
        modifier = Modifier.tagged("question-words"),
    )
}

// ── the words ──

/** The question in one sentence. */
@Composable
private fun questionText(question: Question): String {
    val books = LocalBooks.current
    val name = question.name ?: stringResource(R.string.weldbooks_questions_someone)
    val account = question.account?.name.orEmpty()
    fun money(amount: java.math.BigDecimal?) = amount?.let { books.money(it.abs(), question.currency.ifEmpty { null }) }.orEmpty()
    return when (question.kind) {
        "match" -> matchText(question, name)
        "transfer" -> stringResource(R.string.weldbooks_questions_transfer)
        "rule" -> stringResource(R.string.weldbooks_questions_rule, account)
        "price_change" -> stringResource(R.string.weldbooks_questions_price_change, name, money(question.changeFrom), money(question.changeTo))
        "usual" -> stringResource(R.string.weldbooks_questions_usual, name, account)
        else -> stringResource(if (question.moneyIn) R.string.weldbooks_questions_new_in else R.string.weldbooks_questions_new_out, name)
    }
}

@Composable
private fun matchText(question: Question, name: String): String {
    val with = question.match?.contactName?.ifBlank { null } ?: name
    val number = question.match?.number.orEmpty()
    return when (question.match?.type) {
        "invoice" -> stringResource(R.string.weldbooks_questions_match_invoice, with, number)
        "bill" -> stringResource(R.string.weldbooks_questions_match_bill, number, with)
        "deposit" -> stringResource(R.string.weldbooks_questions_match_deposit)
        else -> stringResource(R.string.weldbooks_questions_match_payment, with)
    }
}

/** "Yes" names the account when it books to one. */
@Composable
private fun yesLabel(question: Question): String =
    question.account?.takeIf { question.kind != "match" && question.kind != "transfer" }
        ?.let { stringResource(R.string.weldbooks_questions_yes_book, it.name) }
        ?: stringResource(R.string.weldbooks_questions_yes)

/** What was understood: a receipt's own words, or the account it goes to. */
@Composable
private fun heard(understood: Understood): String = when (understood.answer.how) {
    "private" -> stringResource(R.string.weldbooks_questions_understood_private)
    "transfer" -> stringResource(R.string.weldbooks_questions_understood_transfer)
    else -> understood.idea.why.takeIf { understood.documentId != null && it.isNotBlank() }
        ?: stringResource(R.string.weldbooks_questions_understood, understood.answer.accountName.orEmpty())
}

@Composable
private fun receiptNotes(understood: Understood, question: Question): List<String> {
    val receipt = understood.idea.receipt ?: return emptyList()
    val books = LocalBooks.current
    val currency = question.currency.ifEmpty { null }
    return listOfNotNull(
        receipt.total?.takeIf { !receipt.matches }?.let {
            stringResource(R.string.weldbooks_questions_other_amount, books.money(it, receipt.currency ?: currency), books.money(question.amount.abs(), currency))
        },
        understood.answer.accountName?.let { stringResource(R.string.weldbooks_questions_receipt_account, it) },
        receipt.vatBack?.let { stringResource(R.string.weldbooks_questions_vat_back, books.money(it, currency), books.labels.tax) },
        stringResource(R.string.weldbooks_questions_receipt_kept),
    )
}

/** What to know before answering, a line each. */
@Composable
private fun notes(question: Question, idea: QuestionIdea?, problem: Int?): List<String> {
    val also = question.alsoLineIds.size
    return listOfNotNull(
        problem?.let { stringResource(it) },
        when {
            question.hasDocument -> stringResource(R.string.weldbooks_questions_has_document)
            question.kind == "new" && !question.moneyIn -> stringResource(R.string.weldbooks_questions_no_document)
            else -> null
        },
        idea?.takeIf { it.action == "category" }?.account?.let { stringResource(R.string.weldbooks_questions_idea, it.name) },
        if (also > 0) pluralStringResource(R.plurals.weldbooks_questions_also, also, also) else null,
    )
}
