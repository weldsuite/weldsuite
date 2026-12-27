package com.weldsuite.weldpass.ui

import androidx.activity.compose.LocalActivity
import androidx.annotation.StringRes
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.imePadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.Icon
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Scaffold
import androidx.compose.material3.Text
import androidx.compose.material3.TopAppBar
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.focus.FocusRequester
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.res.painterResource
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.text.input.KeyboardCapitalization
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.text.input.PasswordVisualTransformation
import androidx.compose.ui.text.input.VisualTransformation
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.core.net.toUri
import androidx.fragment.app.FragmentActivity
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import com.weldsuite.weldpass.CustomFieldProblems
import com.weldsuite.weldpass.ItemFormValues
import com.weldsuite.weldpass.NewItem
import com.weldsuite.weldpass.PassForms
import com.weldsuite.weldpass.PassLogic
import com.weldsuite.weldpass.PassRepository
import com.weldsuite.weldpass.R
import com.weldsuite.weldpass.generated.PassBrands
import kotlinx.coroutines.launch
import org.weldsuite.api.weldpass.models.CustomField
import org.weldsuite.api.weldpass.models.Item
import org.weldsuite.api.weldpass.models.Vault
import org.weldsuite.core.AppEnvironment
import org.weldsuite.core.api.ApiException
import org.weldsuite.ui.AvatarShape
import org.weldsuite.ui.CenteredProgress
import org.weldsuite.ui.FormAddButton
import org.weldsuite.ui.FormBox
import org.weldsuite.ui.FormBoxHeight
import org.weldsuite.ui.FormButton
import org.weldsuite.ui.FormField
import org.weldsuite.ui.FormHeading
import org.weldsuite.ui.FormIconButton
import org.weldsuite.ui.FormLabel
import org.weldsuite.ui.IconButton
import org.weldsuite.ui.Tokens
import org.weldsuite.ui.tagged

/**
 * The item form, outlined boxes under headings: a new item ([itemId] null; its
 * [kind] was picked in the + menu) or an edit. Editing starts with a reveal, which asks for biometrics and is audited, to
 * fill in the secret fields; saving sends the whole item. Every item edits its
 * own custom fields.
 */
@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun ItemFormScreen(
    env: AppEnvironment,
    repository: PassRepository,
    vaultId: String?,
    itemId: String?,
    onDone: () -> Unit,
    /** What a new item is. */
    kind: NewItem = NewItem.LOGIN,
    /** A new item's values to start from (a login autofill asked to save). */
    draft: ItemFormValues? = null,
) {
    val context = LocalContext.current
    val activity = LocalActivity.current as FragmentActivity
    val notify = LocalNotify.current
    val scope = rememberCoroutineScope()
    val vaults by repository.vaults.collectAsStateWithLifecycle()
    val items by repository.items.collectAsStateWithLifecycle()
    val writable = vaults.data.orEmpty().filter(PassLogic::canEditVault)
    var values by remember { mutableStateOf<ItemFormValues?>(null) }
    var failed by remember { mutableStateOf<Int?>(null) }
    var saving by remember { mutableStateOf(false) }
    /** How often saving was tried: the form checks and sends itself on every one. */
    var attempts by remember { mutableIntStateOf(0) }
    val editPrompt = stringResource(R.string.weldpass_lock_edit_prompt)

    LaunchedEffect(itemId, vaults.data) {
        if (values != null) return@LaunchedEffect
        if (itemId == null) {
            val target = PassLogic.defaultCreateVaultId(vaults.data.orEmpty(), vaultId)
            if (vaults.data != null) {
                values = target?.let { draft?.copy(vaultId = it) ?: kind.values(it, context::getString) }
                if (target == null) failed = R.string.weldpass_form_no_writable_vault
            }
            return@LaunchedEffect
        }
        val item = items.data?.firstOrNull { it.id == itemId } ?: return@LaunchedEffect
        if (!env.lock.confirm(activity, editPrompt)) {
            onDone()
            return@LaunchedEffect
        }
        values = try {
            PassForms.fromItem(item, repository.reveal(item.vaultId, item.id))
        } catch (error: ApiException) {
            failed = passErrorMessage(error)
            null
        }
    }

    val title = when {
        itemId != null -> stringResource(R.string.weldpass_common_edit)
        draft != null -> stringResource(R.string.weldpass_form_from_autofill)
        else -> stringResource(newItemName(kind))
    }

    Scaffold(
        topBar = {
            TopAppBar(
                title = { Text(title, maxLines = 1, overflow = TextOverflow.Ellipsis) },
                navigationIcon = { BarButton(R.drawable.lucide_x, stringResource(R.string.weldpass_common_cancel), "form-cancel", onDone) },
                actions = { SaveButton(saving, enabled = values != null && failed == null) { attempts++ } },
            )
        },
    ) { padding ->
        val current = values
        when {
            failed != null -> EmptyMessage(
                icon = R.drawable.lucide_triangle_alert,
                title = stringResource(failed!!),
                modifier = Modifier.padding(padding),
            )
            current == null -> CenteredProgress(Modifier.padding(padding))
            else -> ItemForm(
                initial = current,
                editing = itemId != null,
                vaults = if (itemId == null) writable else emptyList(),
                attempts = attempts,
                modifier = Modifier.padding(padding),
                onSubmit = { submitted ->
                    saving = true
                    scope.launch {
                        try {
                            val input = PassForms.toInput(submitted, editing = itemId != null)
                            if (itemId == null) {
                                repository.create(submitted.vaultId, input)
                                notify(context.getString(R.string.weldpass_form_created))
                            } else {
                                repository.update(submitted.vaultId, itemId, input)
                                notify(context.getString(R.string.weldpass_form_saved))
                            }
                            onDone()
                        } catch (error: ApiException) {
                            notify(context.getString(passErrorMessage(error)))
                        } finally {
                            saving = false
                        }
                    }
                },
            )
        }
    }
}

/** "Save": the bar's check, on the main buttons' colour. */
@Composable
private fun SaveButton(saving: Boolean, enabled: Boolean, onClick: () -> Unit) {
    val colors = MaterialTheme.colorScheme
    IconButton(onClick, Modifier.padding(end = Tokens.Spacing.s).tagged("form-save"), enabled = enabled && !saving) {
        Box(
            Modifier.size(40.dp).background(colors.primary.copy(alpha = if (enabled) 1f else 0.4f), CircleShape),
            contentAlignment = Alignment.Center,
        ) {
            if (saving) {
                CircularProgressIndicator(Modifier.size(18.dp), color = colors.onPrimary, strokeWidth = 2.dp)
            } else {
                Icon(painterResource(R.drawable.lucide_check), stringResource(R.string.weldpass_common_save), Modifier.size(20.dp), tint = colors.onPrimary)
            }
        }
    }
}

@Composable
private fun ItemForm(
    initial: ItemFormValues,
    editing: Boolean,
    vaults: List<Vault>,
    attempts: Int,
    modifier: Modifier,
    onSubmit: (ItemFormValues) -> Unit,
) {
    var values by remember { mutableStateOf(initial) }
    var appsText by rememberSaveable { mutableStateOf(initial.apps.joinToString("\n")) }
    var titleError by remember { mutableStateOf<String?>(null) }
    var appsError by remember { mutableStateOf<String?>(null) }
    /** The custom fields' problems at the last save, by field id. */
    var fieldErrors by remember { mutableStateOf<Map<String, CustomFieldProblems>>(emptyMap()) }
    val titleRequired = stringResource(R.string.weldpass_form_title_required)
    val titleFocus = remember { FocusRequester() }
    val context = LocalContext.current

    LaunchedEffect(attempts) {
        if (attempts == 0) return@LaunchedEffect
        val apps = if (values.type == Item.Type.LOGIN) PassForms.parseAppList(appsText) else emptyList()
        val wrongApps = PassForms.invalidApps(apps)
        titleError = if (values.title.isBlank()) titleRequired else null
        appsError = if (wrongApps.isEmpty()) {
            null
        } else {
            context.getString(R.string.weldpass_form_apps_invalid, wrongApps.joinToString(", "))
        }
        fieldErrors = values.customFields
            .zip(PassForms.customFieldProblems(values.customFields))
            .filterNot { (_, problems) -> problems.ok }
            .associate { (field, problems) -> field.id to problems }
        // The form may be scrolled past the missing title: typing in it brings it back.
        if (titleError != null) titleFocus.requestFocus()
        if (titleError == null && appsError == null && fieldErrors.isEmpty()) onSubmit(values.copy(apps = apps))
    }

    val onChange: ((ItemFormValues) -> ItemFormValues) -> Unit = { change -> values = change(values) }
    val onFields: ((List<CustomField>) -> List<CustomField>) -> Unit = { change -> values = values.copy(customFields = change(values.customFields)) }
    val note = values.type == Item.Type.NOTE
    val hasOwnFields = values.customFields.any { it.id in NewItem.ownFieldIds }

    Column(
        modifier.fillMaxSize().imePadding().verticalScroll(rememberScrollState()).padding(horizontal = Tokens.Spacing.l),
        verticalArrangement = Arrangement.spacedBy(Tokens.Spacing.l),
    ) {
        Spacer(Modifier.height(0.dp))
        FormField(
            stringResource(R.string.weldpass_form_title),
            values.title,
            { text ->
                values = values.copy(title = text)
                titleError = null
            },
            "form-title",
            required = true,
            hint = "* ${stringResource(R.string.weldpass_form_required)}",
            error = titleError,
            keyboardOptions = KeyboardOptions(capitalization = KeyboardCapitalization.Sentences),
            focus = titleFocus,
            leading = { FormMark(values.type, values.title, values.url) },
        )
        when {
            values.type == Item.Type.LOGIN -> LoginFields(values, onChange, appsText, { appsText = it }, appsError)
            values.type == Item.Type.CARD -> CardFields(values, onChange)
            hasOwnFields -> {
                FormHeading(stringResource(R.string.weldpass_item_tab_details))
                OwnFields(values.customFields, fieldErrors, onFields)
            }
            else -> LongField(R.string.weldpass_form_content, "form-content", values.content, minLines = 6) { text -> onChange { it.copy(content = text) } }
        }
        FormHeading(stringResource(R.string.weldpass_custom_fields_title))
        if (!note) OwnFields(values.customFields, fieldErrors, onFields)
        CustomFieldsEditor(values.customFields, fieldErrors, onFields)
        // The notes, and where a new item goes: an existing one stays in its vault.
        if (!note || hasOwnFields || !editing) FormHeading(stringResource(R.string.weldpass_form_other))
        if (!note) {
            LongField(R.string.weldpass_form_notes, "form-notes", values.notes) { text -> onChange { it.copy(notes = text) } }
        } else if (hasOwnFields) {
            LongField(R.string.weldpass_form_content, "form-content", values.content) { text -> onChange { it.copy(content = text) } }
        }
        if (!editing) VaultField(vaults, values.vaultId) { id -> onChange { it.copy(vaultId = id) } }
        Spacer(Modifier.height(Tokens.Spacing.xl))
    }
}

private val FormMarkSize = 36.dp

/**
 * The mark the item will have, while it is typed: the company's logo or colour
 * once the site is known, else its first letter. A login without a name or a
 * known site has a grey globe.
 */
@Composable
private fun FormMark(type: Item.Type, title: String, url: String) {
    val host = remember(url) { PassLogic.safeHref(url)?.toUri()?.host }
    if (type == Item.Type.LOGIN && title.isBlank() && PassBrands.ofHost(host) == null) {
        Box(Modifier.size(FormMarkSize).background(Tokens.Palette.input.current(), AvatarShape), contentAlignment = Alignment.Center) {
            TypeIcon(type, size = 20.dp)
        }
    } else {
        ItemMark(type, title, host, FormMarkSize)
    }
}

/** The vault, picked from a menu. */
@Composable
private fun VaultField(vaults: List<Vault>, vaultId: String, onVault: (String) -> Unit) {
    val vault = vaults.firstOrNull { it.id == vaultId }
    var open by remember { mutableStateOf(false) }
    Box {
        FormBox(
            Modifier.tagged("form-vault"),
            hint = if (vault?.kind == Vault.Kind.SHARED) stringResource(R.string.weldpass_form_shared_vault_hint) else null,
            onClick = { open = true },
        ) {
            Column(
                Modifier.weight(1f).heightIn(min = FormBoxHeight).padding(horizontal = Tokens.Spacing.l, vertical = Tokens.Spacing.s),
                verticalArrangement = Arrangement.spacedBy(2.dp),
            ) {
                FormLabel(stringResource(R.string.weldpass_form_vault))
                Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(Tokens.Spacing.s)) {
                    if (vault != null) VaultMark(vault, 20.dp)
                    Text(
                        vault?.let { vaultLabel(it) }.orEmpty(),
                        style = MaterialTheme.typography.bodyLarge.copy(fontSize = 17.sp, lineHeight = 24.sp),
                        maxLines = 1,
                        overflow = TextOverflow.Ellipsis,
                    )
                }
            }
            Box(Modifier.height(FormBoxHeight).padding(end = Tokens.Spacing.l), contentAlignment = Alignment.Center) {
                Icon(painterResource(R.drawable.lucide_chevron_down), null, Modifier.size(18.dp), tint = MaterialTheme.colorScheme.onSurfaceVariant)
            }
        }
        FormMenu(open, { open = false }) {
            vaults.forEach { option ->
                ChoiceItem(vaultLabel(option), chosen = option.id == vaultId) {
                    open = false
                    onVault(option.id)
                }
            }
        }
    }
}

@Composable
private fun LoginFields(
    values: ItemFormValues,
    onChange: ((ItemFormValues) -> ItemFormValues) -> Unit,
    appsText: String,
    onApps: (String) -> Unit,
    appsError: String?,
) {
    var showPassword by rememberSaveable { mutableStateOf(false) }
    var generating by remember { mutableStateOf(false) }
    // The 2FA code and the Android apps have a field once they are added.
    var hasTotp by rememberSaveable { mutableStateOf(values.totp.isNotEmpty()) }
    var hasApps by rememberSaveable { mutableStateOf(appsText.isNotEmpty()) }
    var added by remember { mutableStateOf(false) }

    FormHeading(stringResource(R.string.weldpass_form_login_details))
    LineField(R.string.weldpass_form_username, "form-username", values.username, typed(KeyboardType.Email)) { text -> onChange { it.copy(username = text) } }
    FormField(
        stringResource(R.string.weldpass_form_password),
        values.password,
        { text -> onChange { it.copy(password = text) } },
        "form-password",
        monospace = true,
        visualTransformation = if (showPassword) VisualTransformation.None else PasswordVisualTransformation(),
        keyboardOptions = typed(KeyboardType.Password),
        note = { StrengthLabel(values.password, 13) },
        trailing = { ShowButton(showPassword, "form-password-toggle") { showPassword = !showPassword } },
    )
    FormButton(stringResource(R.string.weldpass_form_generate), "form-generate") { generating = true }
    if (generating) {
        GeneratorSheet(
            onDismiss = { generating = false },
            onUse = { generated ->
                onChange { it.copy(password = generated) }
                showPassword = true
            },
        )
    }
    if (hasTotp) {
        FormField(
            stringResource(R.string.weldpass_form_totp),
            values.totp,
            { text -> onChange { it.copy(totp = text) } },
            "form-totp",
            placeholder = stringResource(R.string.weldpass_form_totp_placeholder),
            monospace = true,
            visualTransformation = PasswordVisualTransformation(),
            keyboardOptions = typed(KeyboardType.Password),
            startsFocused = added,
        )
    } else {
        FormAddButton(stringResource(R.string.weldpass_form_add_totp), "form-add-totp") {
            added = true
            hasTotp = true
        }
    }

    FormHeading(stringResource(R.string.weldpass_form_url))
    FormField(
        stringResource(R.string.weldpass_form_url),
        values.url,
        { text -> onChange { it.copy(url = text) } },
        "form-url",
        placeholder = stringResource(R.string.weldpass_form_url_placeholder),
        keyboardOptions = typed(KeyboardType.Uri),
    )
    if (hasApps) {
        FormField(
            stringResource(R.string.weldpass_form_apps),
            appsText,
            onApps,
            "form-apps",
            placeholder = stringResource(R.string.weldpass_form_apps_placeholder),
            error = appsError,
            singleLine = false,
            keyboardOptions = typed(),
            startsFocused = added,
        )
    } else {
        FormAddButton(stringResource(R.string.weldpass_form_add_app), "form-add-app") {
            added = true
            hasApps = true
        }
    }
}

@Composable
private fun CardFields(values: ItemFormValues, onChange: ((ItemFormValues) -> ItemFormValues) -> Unit) {
    FormHeading(stringResource(R.string.weldpass_form_card_details))
    LineField(
        R.string.weldpass_form_cardholder,
        "form-cardholder",
        values.cardholder,
        KeyboardOptions(capitalization = KeyboardCapitalization.Words, autoCorrectEnabled = false),
    ) { text -> onChange { it.copy(cardholder = text) } }
    LineField(R.string.weldpass_form_number, "form-number", values.number, typed(KeyboardType.Number), monospace = true) { text ->
        onChange { it.copy(number = text) }
    }
    Row(horizontalArrangement = Arrangement.spacedBy(Tokens.Spacing.m)) {
        LineField(
            R.string.weldpass_form_expiry,
            "form-expiry",
            values.expiry,
            typed(),
            Modifier.weight(1f),
            placeholder = stringResource(R.string.weldpass_form_expiry_placeholder),
            monospace = true,
        ) { text -> onChange { it.copy(expiry = text) } }
        LineField(R.string.weldpass_form_cvc, "form-cvc", values.cvc, typed(KeyboardType.Number), Modifier.weight(1f), placeholder = "•••", monospace = true) { text ->
            onChange { it.copy(cvc = text) }
        }
    }
}

/** A box of one line. */
@Composable
private fun LineField(
    @StringRes label: Int,
    tag: String,
    value: String,
    keyboardOptions: KeyboardOptions,
    modifier: Modifier = Modifier,
    placeholder: String = "",
    monospace: Boolean = false,
    onChange: (String) -> Unit,
) {
    FormField(stringResource(label), value, onChange, tag, modifier, placeholder = placeholder, monospace = monospace, keyboardOptions = keyboardOptions)
}

/** A note: it grows with its text. */
@Composable
private fun LongField(@StringRes label: Int, tag: String, value: String, minLines: Int = 3, onChange: (String) -> Unit) {
    FormField(
        stringResource(label),
        value,
        onChange,
        tag,
        singleLine = false,
        minLines = minLines,
        keyboardOptions = KeyboardOptions(capitalization = KeyboardCapitalization.Sentences),
    )
}

/** Typed as it is: no capitals, no corrections. */
internal fun typed(type: KeyboardType = KeyboardType.Text) =
    KeyboardOptions(capitalization = KeyboardCapitalization.None, autoCorrectEnabled = false, keyboardType = type)

/** Show or hide what is typed. */
@Composable
internal fun ShowButton(shown: Boolean, tag: String, onToggle: () -> Unit) {
    FormIconButton(
        if (shown) R.drawable.lucide_eye_off else R.drawable.lucide_eye,
        stringResource(if (shown) R.string.weldpass_item_hide else R.string.weldpass_item_show),
        onToggle,
        Modifier.tagged(tag),
    )
}
