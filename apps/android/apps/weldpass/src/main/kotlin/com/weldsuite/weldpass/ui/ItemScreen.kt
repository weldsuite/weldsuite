package com.weldsuite.weldpass.ui

import android.content.Intent
import androidx.activity.compose.LocalActivity
import androidx.compose.foundation.Canvas
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Scaffold
import androidx.compose.material3.Text
import androidx.compose.material3.TopAppBar
import androidx.compose.material3.pulltorefresh.PullToRefreshBox
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableLongStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.rememberUpdatedState
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.ExperimentalComposeUiApi
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.StrokeCap
import androidx.compose.ui.graphics.drawscope.Stroke
import androidx.compose.ui.platform.LocalConfiguration
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.res.pluralStringResource
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.clearAndSetSemantics
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.semantics.testTagsAsResourceId
import androidx.compose.ui.text.AnnotatedString
import androidx.compose.ui.text.SpanStyle
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.buildAnnotatedString
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.text.withStyle
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.core.net.toUri
import androidx.fragment.app.FragmentActivity
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.LifecycleEventObserver
import androidx.lifecycle.compose.LocalLifecycleOwner
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import com.weldsuite.weldpass.CustomFieldKinds
import com.weldsuite.weldpass.CustomFieldRow
import com.weldsuite.weldpass.PassLogic
import com.weldsuite.weldpass.PassRepository
import com.weldsuite.weldpass.R
import com.weldsuite.weldpass.RevealedFields
import com.weldsuite.weldpass.SensitiveClipboard
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch
import org.weldsuite.api.weldpass.models.Item
import org.weldsuite.api.weldpass.models.ItemVersion
import org.weldsuite.api.weldpass.models.Passkey
import org.weldsuite.api.weldpass.models.TotpCode
import org.weldsuite.api.weldpass.models.Vault
import org.weldsuite.core.AppEnvironment
import org.weldsuite.core.api.ApiException
import org.weldsuite.ui.CircularProgressIndicator
import org.weldsuite.ui.OutlinedButton
import org.weldsuite.ui.PropertyRow
import org.weldsuite.ui.PropertyRows
import org.weldsuite.ui.PropertyText
import org.weldsuite.ui.PropertyTextSize
import org.weldsuite.ui.RecordIdentity
import org.weldsuite.ui.RecordTab
import org.weldsuite.ui.RecordTabs
import org.weldsuite.ui.RecordTimelineRow
import org.weldsuite.ui.TextButton
import org.weldsuite.ui.Tokens
import org.weldsuite.ui.propertyInset
import org.weldsuite.ui.tagged

private const val TAB_DETAILS = "details"
private const val TAB_PASSKEYS = "passkeys"
private const val TAB_HISTORY = "history"

/**
 * One item, on the page of a company or a person (`RecordPage.kt` in `:ui`):
 * the logo and name beside the back button, a ⋮ menu, the tabs, and a row per
 * field. What the list carried (title, username, site) shows straight away;
 * the secret fields stay masked until the person reveals them, which asks for
 * biometrics (or the passcode) and is a request the server audits. Revealed
 * fields live in this screen's state only: hiding them drops them, and so does
 * the app going to the background.
 */
@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun ItemScreen(
    env: AppEnvironment,
    repository: PassRepository,
    vaultId: String,
    itemId: String,
    onBack: () -> Unit,
    onEdit: (vaultId: String, itemId: String) -> Unit,
) {
    val context = LocalContext.current
    val notify = LocalNotify.current
    val scope = rememberCoroutineScope()
    val items by repository.items.collectAsStateWithLifecycle()
    val vaults by repository.vaults.collectAsStateWithLifecycle()
    val item = items.data?.firstOrNull { it.id == itemId }
    val vault = vaults.data?.firstOrNull { it.id == vaultId }
    var confirmDelete by remember { mutableStateOf(false) }
    var deleting by remember { mutableStateOf(false) }

    if (item == null) {
        Scaffold(topBar = { TopAppBar(title = {}, navigationIcon = { BackButton(onBack) }) }) { padding ->
            if (!items.loading && !deleting) {
                EmptyMessage(
                    icon = R.drawable.lucide_triangle_alert,
                    title = stringResource(R.string.weldpass_item_not_found),
                    modifier = Modifier.padding(padding),
                )
            }
        }
    } else {
        val writable = PassLogic.canEditVault(vault)
        ItemPage(
            env = env,
            repository = repository,
            item = item,
            vault = vault,
            refreshing = items.loading,
            onBack = onBack,
            onEdit = if (writable) ({ onEdit(vaultId, itemId) }) else null,
            onDelete = if (writable && !deleting) ({ confirmDelete = true }) else null,
        )
    }

    if (confirmDelete && item != null) {
        DeleteItemDialog(
            item,
            vault,
            onDismiss = { confirmDelete = false },
            onConfirm = {
                confirmDelete = false
                deleting = true
                scope.launch {
                    try {
                        repository.delete(vaultId, itemId)
                        notify(context.getString(R.string.weldpass_item_deleted))
                        onBack()
                    } catch (error: ApiException) {
                        notify(context.getString(passErrorMessage(error)))
                    } finally {
                        deleting = false
                    }
                }
            },
        )
    }
}

@OptIn(ExperimentalMaterial3Api::class)
@Composable
private fun ItemPage(
    env: AppEnvironment,
    repository: PassRepository,
    item: Item,
    vault: Vault?,
    refreshing: Boolean,
    onBack: () -> Unit,
    onEdit: (() -> Unit)?,
    onDelete: (() -> Unit)?,
) {
    val context = LocalContext.current
    val activity = LocalActivity.current as FragmentActivity
    val notify = LocalNotify.current
    val scope = rememberCoroutineScope()
    var tab by rememberSaveable { mutableStateOf(TAB_DETAILS) }
    var revealed by remember { mutableStateOf<RevealedFields?>(null) }
    // The custom fields as the last reveal showed them, without the hidden
    // values: they stay on screen once the secrets are hidden again. The
    // list doesn't carry them, so they appear with the first reveal.
    var knownFields by remember { mutableStateOf<List<CustomFieldRow>?>(null) }
    // The login's passkeys as the last reveal brought them: not secret, so
    // they stay on screen once the secrets are hidden again.
    var knownPasskeys by remember { mutableStateOf<List<Passkey>?>(null) }
    var revealing by remember { mutableStateOf(false) }
    val revealPrompt = stringResource(R.string.weldpass_lock_reveal_prompt)
    val copyPrompt = stringResource(R.string.weldpass_lock_copy_prompt)

    // Back from the background: everything hidden again.
    val lifecycle = LocalLifecycleOwner.current.lifecycle
    DisposableEffect(lifecycle) {
        val observer = LifecycleEventObserver { _, event ->
            if (event == Lifecycle.Event.ON_STOP) {
                revealed = null
                knownFields = null
                knownPasskeys = null
            }
        }
        lifecycle.addObserver(observer)
        onDispose { lifecycle.removeObserver(observer) }
    }

    /** Keep what a reveal showed of the custom fields, minus the hidden values, and the passkeys. */
    fun learn(source: RevealedFields) {
        knownFields = PassLogic.customFieldRows(source.customFields, revealed = false)
        knownPasskeys = source.passkeys
    }

    /** Reveal every field (after a confirmation), or hide them again and drop them. */
    val toggleReveal: () -> Unit = {
        if (revealed != null) {
            revealed = null
        } else if (!revealing) {
            scope.launch {
                if (!env.lock.confirm(activity, revealPrompt)) return@launch
                revealing = true
                try {
                    val source = repository.reveal(item.vaultId, item.id)
                    revealed = source
                    learn(source)
                } catch (error: ApiException) {
                    notify(context.getString(passErrorMessage(error)))
                } finally {
                    revealing = false
                }
            }
        }
    }

    val copier = rememberItemCopier(env, repository)
    suspend fun copySecret(label: String, pick: (RevealedFields) -> String?): Boolean =
        copier.secret(item, label, revealed, ::learn, pick)

    val usernameLabel = stringResource(R.string.weldpass_item_username)
    val fields = revealed?.fields
    val password = stringResource(R.string.weldpass_item_password)
    val number = stringResource(R.string.weldpass_item_number)
    val cvc = stringResource(R.string.weldpass_item_cvc)
    val content = stringResource(R.string.weldpass_item_content)
    val dash = stringResource(R.string.weldpass_common_dash)
    val href = PassLogic.safeHref(item.url)
    val customRows = revealed?.let { PassLogic.customFieldRows(it.customFields, revealed = true) } ?: knownFields
    val passkeys = revealed?.passkeys ?: knownPasskeys
    val eye: (String) -> RowToggle = { tag -> RowToggle(shown = revealed != null, tag = tag, onClick = toggleReveal) }

    // Details, a login's passkeys when it has any, and the history for who may edit, as on the platform.
    val tabs = buildList {
        add(RecordTab(TAB_DETAILS, stringResource(R.string.weldpass_item_tab_details), R.drawable.lucide_chart_no_axes_gantt))
        if (item.type == Item.Type.LOGIN && (!passkeys.isNullOrEmpty() || PassLogic.showsPasskeysHint(item, known = passkeys != null))) {
            add(RecordTab(TAB_PASSKEYS, stringResource(R.string.weldpass_passkeys_title), R.drawable.lucide_key_round, passkeys?.size))
        }
        if (onEdit != null) add(RecordTab(TAB_HISTORY, stringResource(R.string.weldpass_item_tab_history), R.drawable.lucide_history))
    }
    val active = tab.takeIf { key -> tabs.any { it.key == key } } ?: TAB_DETAILS

    Scaffold(
        topBar = {
            TopAppBar(
                title = { RecordIdentity(item.title, tag = "item-name") { ItemMark(item.type, item.title, item.host, 32.dp, bare = true) } },
                navigationIcon = { BackButton(onBack) },
                actions = {
                    ItemMenu(
                        copies = copier.actions(item, scope, revealed, ::learn),
                        onEdit = onEdit,
                        onDelete = onDelete,
                    )
                },
            )
        },
    ) { padding ->
        Column(Modifier.fillMaxSize().padding(padding)) {
            RecordTabs(tabs, active, onChange = { tab = it })
            PullToRefreshBox(
                isRefreshing = refreshing,
                onRefresh = { scope.launch { repository.refresh() } },
                modifier = Modifier.fillMaxSize(),
            ) {
                Column(Modifier.fillMaxSize().verticalScroll(rememberScrollState()).padding(bottom = 32.dp)) {
                    if (active == TAB_PASSKEYS) {
                        PasskeysTab(passkeys, eye("item-passkeys-toggle"))
                        return@Column
                    }
                    if (active == TAB_HISTORY) {
                        ItemHistory(repository, item, onRestored = { tab = TAB_DETAILS })
                        return@Column
                    }
                    PropertyRows {
                        when (item.type) {
                            Item.Type.LOGIN -> {
                                val username = item.subtitle.orEmpty()
                                ItemRow(
                                    label = usernameLabel,
                                    tag = "field-username",
                                    onClick = if (username.isEmpty()) onEdit else null,
                                    copyLabel = stringResource(R.string.weldpass_item_copy_username),
                                    // The username is on the list already: no reveal needed.
                                    onCopy = if (username.isEmpty()) {
                                        null
                                    } else {
                                        {
                                            copier.plain(usernameLabel, username)
                                            true
                                        }
                                    },
                                ) { PropertyText(username, if (onEdit != null) stringResource(R.string.weldpass_item_set_field, usernameLabel) else dash) }
                                ItemRow(
                                    label = password,
                                    tag = "field-password",
                                    toggle = eye("field-password-toggle"),
                                    copyLabel = stringResource(R.string.weldpass_item_copy_password),
                                    onCopy = { copySecret(password) { it.fields.password } },
                                ) { SecretValue(fields?.let { it.password.orEmpty() }) }
                                if (item.hasTotp) {
                                    CodeRow(repository, item) { code ->
                                        if (!env.lock.confirm(activity, copyPrompt)) return@CodeRow false
                                        SensitiveClipboard.copySecret(context, code)
                                        notify(context.getString(R.string.weldpass_item_copied_secret, context.getString(R.string.weldpass_item_totp)))
                                        true
                                    }
                                }
                                val website = stringResource(R.string.weldpass_item_website)
                                ItemRow(
                                    label = website,
                                    tag = "field-website",
                                    onClick = if (href != null) ({ copier.open(href) }) else onEdit,
                                ) {
                                    PropertyText(
                                        PassLogic.shortUrl(item.url.orEmpty()),
                                        if (onEdit != null) stringResource(R.string.weldpass_item_set_field, website) else dash,
                                        link = href != null,
                                    )
                                }
                            }
                            Item.Type.NOTE -> {
                                ItemRow(
                                    label = content,
                                    tag = "field-content",
                                    toggle = eye("field-content-toggle"),
                                    copyLabel = stringResource(R.string.weldpass_common_copy),
                                    onCopy = { copySecret(content) { it.fields.content } },
                                ) { if (fields == null) SecretValue(null) else PropertyText(fields.content.orEmpty(), dash) }
                            }
                            Item.Type.CARD -> {
                                ItemRow(
                                    label = number,
                                    tag = "field-number",
                                    toggle = eye("field-number-toggle"),
                                    copyLabel = stringResource(R.string.weldpass_item_copy_number),
                                    onCopy = { copySecret(number) { it.fields.number } },
                                ) { SecretValue(fields?.let { it.number.orEmpty() }, mask = item.subtitle?.takeIf { it.isNotBlank() } ?: MASK) }
                                ItemRow(stringResource(R.string.weldpass_item_cardholder), "field-cardholder") {
                                    if (fields == null) SecretValue(null) else PropertyText(fields.cardholder.orEmpty(), dash)
                                }
                                ItemRow(stringResource(R.string.weldpass_item_expiry), "field-expiry") {
                                    SecretValue(fields?.let { it.expiry.orEmpty() }, mask = "••/••")
                                }
                                ItemRow(
                                    label = cvc,
                                    tag = "field-cvc",
                                    copyLabel = stringResource(R.string.weldpass_item_copy_cvc),
                                    onCopy = { copySecret(cvc) { it.fields.cvc } },
                                ) { SecretValue(fields?.let { it.cvc.orEmpty() }, mask = "•••") }
                            }
                        }
                        // Before what only a reveal brings: the rows already there stay where they are.
                        if (vault != null) {
                            ItemRow(stringResource(R.string.weldpass_item_vault), "field-vault") {
                                Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                                    VaultMark(vault, 20.dp)
                                    PropertyText(vaultLabel(vault), dash)
                                }
                            }
                        }
                        fields?.notes?.takeIf { it.isNotEmpty() }?.let { notes ->
                            ItemRow(stringResource(R.string.weldpass_item_notes), "field-notes") { PropertyText(notes, dash) }
                        }
                        fields?.apps?.takeIf { it.isNotEmpty() }?.let { apps ->
                            ItemRow(stringResource(R.string.weldpass_item_apps), "field-apps") { PropertyText(apps.joinToString("\n"), dash) }
                        }
                        customRows.orEmpty().forEachIndexed { index, row ->
                            CustomRow(
                                row = row,
                                tag = "item-custom-field-$index",
                                toggle = eye("item-custom-field-$index-reveal"),
                                onOpen = copier::open,
                                onCopySecret = { copySecret(row.label) { source -> source.customFields.firstOrNull { it.id == row.id }?.value } },
                                onCopyPlain = { copier.plain(row.label, row.value) },
                            )
                        }
                        if (customRows == null && item.templateId != null) CustomFieldsHint()
                    }
                }
            }
        }
    }
}

/** That the item has more to show: one made from a template most likely has fields of its own. */
@Composable
private fun CustomFieldsHint() {
    Text(
        stringResource(R.string.weldpass_custom_fields_reveal_hint),
        style = MaterialTheme.typography.bodySmall,
        color = MaterialTheme.colorScheme.onSurfaceVariant,
        modifier = Modifier.propertyInset().padding(top = Tokens.Spacing.m).tagged("item-custom-fields-hint"),
    )
}

/** The ⋮ button and its menu. */
@Composable
private fun ItemMenu(copies: List<MenuAction>, onEdit: (() -> Unit)?, onDelete: (() -> Unit)?) {
    var open by remember { mutableStateOf(false) }
    Box {
        BarButton(R.drawable.lucide_ellipsis_vertical, stringResource(R.string.weldpass_item_more_actions), "item-actions") { open = true }
        ItemDropdown(open, onDismiss = { open = false }, copies, onEdit, onDelete)
    }
}

/** The eye on a masked row. [label] is what it shows, when that isn't "Reveal". */
private class RowToggle(val shown: Boolean, val tag: String, val label: Int = R.string.weldpass_item_show, val onClick: () -> Unit)

/**
 * A [PropertyRow] for a value that can be shown and copied: a tap on the row
 * does [onClick], or else copies, and the icons at its end say what they do.
 * The copy icon turns into a green check for a moment after a copy. [onCopy]
 * returns whether something was copied.
 */
@Composable
private fun ItemRow(
    label: String,
    tag: String,
    onClick: (() -> Unit)? = null,
    toggle: RowToggle? = null,
    copyLabel: String = "",
    onCopy: (suspend () -> Boolean)? = null,
    value: @Composable () -> Unit,
) {
    var copied by remember { mutableStateOf(false) }
    var busy by remember { mutableStateOf(false) }
    val scope = rememberCoroutineScope()
    val copy by rememberUpdatedState(onCopy)
    val copyNow: () -> Unit = {
        val run = copy
        if (!busy && run != null) {
            scope.launch {
                busy = true
                val done = try {
                    run()
                } finally {
                    busy = false
                }
                if (done) copied = true
            }
        }
    }
    LaunchedEffect(copied) {
        if (copied) {
            delay(1_500)
            copied = false
        }
    }
    PropertyRow(
        label = label,
        tag = tag,
        onClick = onClick ?: if (onCopy != null) copyNow else null,
        trailing = if (toggle == null && onCopy == null) {
            null
        } else {
            {
                if (toggle != null) {
                    FieldIconButton(
                        icon = if (toggle.shown) R.drawable.lucide_eye_off else R.drawable.lucide_eye,
                        label = stringResource(if (toggle.shown) R.string.weldpass_item_hide else toggle.label),
                        onClick = toggle.onClick,
                        modifier = Modifier.tagged(toggle.tag),
                    )
                }
                if (onCopy != null) {
                    FieldIconButton(
                        icon = if (copied) R.drawable.lucide_check else R.drawable.lucide_copy,
                        label = copyLabel,
                        onClick = copyNow,
                        tint = if (copied) PassColors.copied else MaterialTheme.colorScheme.onSurfaceVariant,
                        modifier = Modifier.tagged("$tag-copy"),
                    )
                }
            }
        },
        value = value,
    )
}

/**
 * One of the item's own fields, after its type's, in their order. A hidden
 * value is masked until revealed, through the same reveal and the same
 * 30-second clipboard as the password; other values copy plainly. A link, an
 * email address and a phone number open, a date shows as the phone writes
 * dates, and an empty value is a dash with nothing to do.
 */
@Composable
private fun CustomRow(
    row: CustomFieldRow,
    tag: String,
    toggle: RowToggle,
    onOpen: (String) -> Unit,
    onCopySecret: suspend () -> Boolean,
    onCopyPlain: () -> Unit,
) {
    val context = LocalContext.current
    val locale = LocalConfiguration.current.locales[0]
    val dash = stringResource(R.string.weldpass_common_dash)
    val hidden = row.kind == CustomFieldKinds.HIDDEN
    val href = if (hidden || row.empty) null else PassLogic.customFieldHref(row.kind, row.value)
    ItemRow(
        label = row.label,
        tag = tag,
        onClick = when {
            href == null -> null
            row.kind == CustomFieldKinds.PHONE -> ({ runCatching { context.startActivity(Intent(Intent.ACTION_DIAL, href.toUri())) } })
            else -> ({ onOpen(href) })
        },
        toggle = if (hidden && !row.empty) toggle else null,
        copyLabel = stringResource(R.string.weldpass_custom_fields_copy, row.label),
        onCopy = when {
            row.empty -> null
            hidden -> onCopySecret
            else -> ({
                onCopyPlain()
                true
            })
        },
    ) {
        when {
            hidden -> SecretValue(if (row.masked) null else row.value)
            row.kind == CustomFieldKinds.DATE -> PropertyText(PassLogic.formatFieldDate(row.value, locale), dash)
            else -> PropertyText(row.value, dash, link = href != null)
        }
    }
}

/** What a hidden secret shows, as on the platform. */
private const val MASK = "••••••••••"

private val SecretStyle = TextStyle(fontFamily = FontFamily.Monospace, fontWeight = FontWeight.Medium, fontSize = PropertyTextSize, lineHeight = 24.sp)

/**
 * A secret: dots of one size while it is masked ([value] null), else the value
 * with its digits in blue and its symbols in amber. A number or a date stays plain.
 */
@Composable
private fun SecretValue(value: String?, mask: String = MASK) {
    val ink = MaterialTheme.colorScheme.onSurface
    when {
        value == null -> {
            val hidden = stringResource(R.string.weldpass_item_hidden)
            Row(
                Modifier.clearAndSetSemantics { contentDescription = hidden },
                verticalAlignment = Alignment.CenterVertically,
                horizontalArrangement = Arrangement.spacedBy(4.dp),
            ) {
                // Its dots, its gaps, and what it does show ("4444") as one word.
                Regex("•| |[^• ]+").findAll(mask).forEach { mark ->
                    when (mark.value) {
                        "•" -> Box(Modifier.size(7.dp).background(ink, CircleShape))
                        " " -> Box(Modifier.width(3.dp))
                        else -> Text(mark.value, style = SecretStyle, color = ink)
                    }
                }
            }
        }
        value.isEmpty() -> PropertyText("", stringResource(R.string.weldpass_common_dash))
        else -> Text(coloured(value, PassColors.digit.current(), PassColors.symbol.current()), style = SecretStyle, color = ink)
    }
}

private fun coloured(value: String, digit: Color, symbol: Color): AnnotatedString = buildAnnotatedString {
    if (value.none(Char::isLetter)) {
        append(value)
        return@buildAnnotatedString
    }
    value.forEach { character ->
        when {
            character.isDigit() -> withStyle(SpanStyle(color = digit)) { append(character) }
            character.isLetter() || character.isWhitespace() -> append(character)
            else -> withStyle(SpanStyle(color = symbol)) { append(character) }
        }
    }
}

/**
 * The current 2FA code, minted by the server (PASS-007: the seed stays in
 * the vault) and fetched only when asked for, as on the platform: every
 * fetch is written to the vault's trail, so there's no polling. The code
 * shows with a ring that runs out with it, then hides; it's dropped when the
 * app goes to the background.
 */
@Composable
private fun CodeRow(repository: PassRepository, item: Item, onCopy: suspend (String) -> Boolean) {
    val context = LocalContext.current
    val scope = rememberCoroutineScope()
    var code by remember { mutableStateOf<TotpCode?>(null) }
    var now by remember { mutableLongStateOf(System.currentTimeMillis()) }
    var loading by remember { mutableStateOf(false) }
    var failure by remember { mutableStateOf<String?>(null) }
    val left = code?.let { PassLogic.secondsUntil(it.expiresAt, now) } ?: 0
    val current = code?.takeIf { left > 0 }

    val lifecycle = LocalLifecycleOwner.current.lifecycle
    DisposableEffect(lifecycle) {
        val observer = LifecycleEventObserver { _, event ->
            if (event == Lifecycle.Event.ON_STOP) code = null
        }
        lifecycle.addObserver(observer)
        onDispose { lifecycle.removeObserver(observer) }
    }
    LaunchedEffect(code) {
        val shown = code ?: return@LaunchedEffect
        while (PassLogic.secondsUntil(shown.expiresAt) > 0) {
            delay(500)
            now = System.currentTimeMillis()
        }
        now = System.currentTimeMillis()
    }

    val show: () -> Unit = {
        if (!loading) {
            scope.launch {
                failure = null
                loading = true
                try {
                    code = repository.totp(item.vaultId, item.id)
                    now = System.currentTimeMillis()
                } catch (error: ApiException) {
                    code = null
                    failure = context.getString(if (error.isNetwork) R.string.weldpass_item_totp_offline else R.string.weldpass_item_totp_failed)
                } finally {
                    loading = false
                }
            }
        }
    }
    ItemRow(
        label = stringResource(R.string.weldpass_item_totp),
        tag = "field-totp",
        onClick = if (current == null) show else null,
        toggle = if (current == null) RowToggle(shown = false, tag = "show-totp", label = R.string.weldpass_item_show_code, onClick = show) else null,
        copyLabel = stringResource(R.string.weldpass_item_copy_code),
        onCopy = current?.let { shown -> { onCopy(shown.code) } },
    ) {
        val problem = failure
        when {
            current != null -> Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(Tokens.Spacing.s)) {
                Text(PassLogic.formatTotpCode(current.code), style = SecretStyle.copy(fontWeight = FontWeight.SemiBold), maxLines = 1)
                CodeRing(left, current.period)
            }
            loading -> CircularProgressIndicator(Modifier.size(16.dp), strokeWidth = 2.dp)
            problem != null -> Text(problem, style = MaterialTheme.typography.bodyMedium, color = Tokens.Status.danger.current())
            else -> SecretValue(null, mask = "••• •••")
        }
    }
}

/** How many of the code's seconds are left. */
@Composable
private fun CodeRing(left: Int, period: Int) {
    val track = MaterialTheme.colorScheme.outlineVariant
    val tint = if (left <= 5) Tokens.Status.danger.current() else PassColors.brand
    val words = pluralStringResource(R.plurals.weldpass_item_totp_expires, left, left)
    Box(Modifier.size(22.dp).clearAndSetSemantics { contentDescription = words }, contentAlignment = Alignment.Center) {
        Canvas(Modifier.fillMaxSize().padding(1.dp)) {
            drawCircle(track, style = Stroke(2.dp.toPx()))
            drawArc(
                tint,
                startAngle = -90f,
                sweepAngle = 360f * (left.toFloat() / period.coerceAtLeast(1)).coerceIn(0f, 1f),
                useCenter = false,
                style = Stroke(2.dp.toPx(), cap = StrokeCap.Round),
            )
        }
        Text("$left", style = TextStyle(fontSize = 9.sp, lineHeight = 11.sp, fontWeight = FontWeight.SemiBold))
    }
}

/**
 * A login's passkeys (PASS-013), read-only: the site, the account and when it
 * was made. They come with the reveal. The phone never holds a passkey's key
 * and can't use, add or delete one; the browser extension signs in with them.
 */
@Composable
private fun PasskeysTab(passkeys: List<Passkey>?, toggle: RowToggle) {
    val locale = LocalConfiguration.current.locales[0]
    val muted = MaterialTheme.colorScheme.onSurfaceVariant
    if (passkeys == null) {
        PropertyRows {
            ItemRow(stringResource(R.string.weldpass_passkeys_title), "item-passkeys", onClick = toggle.onClick, toggle = toggle) {
                SecretValue(null)
            }
            Text(
                stringResource(R.string.weldpass_passkeys_reveal_hint),
                style = MaterialTheme.typography.bodySmall,
                color = muted,
                modifier = Modifier.propertyInset().padding(top = Tokens.Spacing.m).tagged("item-passkeys-hint"),
            )
        }
        return
    }
    passkeys.forEachIndexed { index, passkey ->
        Row(
            Modifier
                .fillMaxWidth()
                .semantics(mergeDescendants = true) {}
                .tagged("item-passkey-$index")
                .padding(horizontal = Tokens.Spacing.l, vertical = RowPadding),
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.spacedBy(Tokens.Spacing.m),
        ) {
            IconTile(R.drawable.lucide_key_round, PassColors.brand)
            Column(verticalArrangement = Arrangement.spacedBy(2.dp)) {
                Text(passkey.userName.ifEmpty { passkey.rpId }, style = rowTitleStyle(), maxLines = 1, overflow = TextOverflow.Ellipsis)
                val made = stringResource(R.string.weldpass_passkeys_created, PassLogic.formatPasskeyDate(passkey.createdAt, locale))
                Text(
                    if (passkey.userName.isEmpty()) made else "${passkey.rpId} · $made",
                    style = secondaryTextStyle(),
                    color = muted,
                    maxLines = 1,
                    overflow = TextOverflow.Ellipsis,
                )
            }
        }
        RowDivider()
    }
    Text(
        stringResource(R.string.weldpass_passkeys_note),
        style = MaterialTheme.typography.bodySmall,
        color = muted,
        modifier = Modifier.padding(horizontal = Tokens.Spacing.l, vertical = Tokens.Spacing.m),
    )
}

/**
 * The item's saved versions, newest first, and bringing one back. Restoring
 * saves the old version as a new one, so nothing is lost by it.
 */
@OptIn(ExperimentalComposeUiApi::class)
@Composable
private fun ItemHistory(repository: PassRepository, item: Item, onRestored: () -> Unit) {
    val context = LocalContext.current
    val notify = LocalNotify.current
    val scope = rememberCoroutineScope()
    var versions by remember { mutableStateOf<List<ItemVersion>?>(null) }
    var failure by remember { mutableStateOf<String?>(null) }
    var attempt by remember { mutableIntStateOf(0) }
    var asked by remember { mutableStateOf<ItemVersion?>(null) }
    var restoring by remember { mutableStateOf(false) }

    LaunchedEffect(item.version, attempt) {
        try {
            versions = repository.versions(item.vaultId, item.id)
        } catch (error: ApiException) {
            versions = null
            failure = context.getString(if (error.isNetwork) R.string.weldpass_errors_offline else R.string.weldpass_history_load_failed)
        }
    }
    PropertyRows {
        Column(Modifier.propertyInset().padding(top = Tokens.Spacing.xs)) {
            val saved = versions
            val problem = failure
            when {
                saved != null -> {
                    saved.forEachIndexed { index, version ->
                        val current = version.version == item.version
                        RecordTimelineRow(
                            title = historyTitle(version),
                            note = if (current) "v${version.version} (${stringResource(R.string.weldpass_history_current)})" else "v${version.version}",
                            detail = formatAgo(version.createdAt),
                            last = index == saved.lastIndex,
                            tag = "history-${version.version}",
                            trailing = if (current) {
                                null
                            } else {
                                {
                                    OutlinedButton(
                                        onClick = { asked = version },
                                        enabled = !restoring,
                                        contentPadding = PaddingValues(horizontal = Tokens.Spacing.m),
                                        modifier = Modifier.height(36.dp).tagged("restore-${version.version}"),
                                    ) { Text(stringResource(R.string.weldpass_history_restore)) }
                                }
                            },
                        )
                    }
                    Text(
                        stringResource(R.string.weldpass_history_restore_note),
                        style = MaterialTheme.typography.bodySmall,
                        color = MaterialTheme.colorScheme.onSurfaceVariant,
                        modifier = Modifier.padding(top = Tokens.Spacing.xl),
                    )
                }
                problem != null -> {
                    Text(problem, style = MaterialTheme.typography.bodyMedium, color = MaterialTheme.colorScheme.onSurfaceVariant)
                    OutlinedButton(
                        onClick = {
                            failure = null
                            attempt++
                        },
                        modifier = Modifier.padding(top = Tokens.Spacing.m).tagged("history-retry"),
                    ) { Text(stringResource(R.string.weldpass_common_try_again)) }
                }
                else -> Box(Modifier.fillMaxWidth().padding(top = Tokens.Spacing.l), contentAlignment = Alignment.Center) {
                    CircularProgressIndicator(Modifier.size(24.dp), strokeWidth = 2.dp)
                }
            }
        }
    }

    asked?.let { version ->
        AlertDialog(
            onDismissRequest = { asked = null },
            // A window of its own, as the menu.
            modifier = Modifier.semantics { testTagsAsResourceId = true },
            title = { Text("${historyTitle(version)} · v${version.version}") },
            text = { Text(stringResource(R.string.weldpass_history_restore_note)) },
            confirmButton = {
                TextButton(
                    onClick = {
                        asked = null
                        restoring = true
                        scope.launch {
                            try {
                                repository.restore(item.vaultId, item.id, version.version)
                                notify(context.getString(R.string.weldpass_history_restored))
                                onRestored()
                            } catch (error: ApiException) {
                                notify(context.getString(if (error.isNetwork) R.string.weldpass_errors_offline else R.string.weldpass_history_restore_failed))
                            } finally {
                                restoring = false
                            }
                        }
                    },
                    modifier = Modifier.tagged("confirm-restore"),
                ) { Text(stringResource(R.string.weldpass_history_restore)) }
            },
            dismissButton = { TextButton(onClick = { asked = null }) { Text(stringResource(R.string.weldpass_common_cancel)) } },
        )
    }
}

/** What a version did; one this build doesn't know reads as the server calls it. */
@Composable
private fun historyTitle(version: ItemVersion): String = when (version.action) {
    "created" -> stringResource(R.string.weldpass_history_actions_created)
    "updated" -> stringResource(R.string.weldpass_history_actions_updated)
    "restored" -> stringResource(R.string.weldpass_history_actions_restored)
    "deleted" -> stringResource(R.string.weldpass_history_actions_deleted)
    else -> version.action
}
