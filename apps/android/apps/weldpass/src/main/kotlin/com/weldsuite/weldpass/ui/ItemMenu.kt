package com.weldsuite.weldpass.ui

import android.content.Context
import android.content.Intent
import androidx.activity.compose.LocalActivity
import androidx.annotation.DrawableRes
import androidx.annotation.StringRes
import androidx.compose.foundation.layout.size
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.DropdownMenu
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.Icon
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.remember
import androidx.compose.ui.ExperimentalComposeUiApi
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.res.painterResource
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.semantics.testTagsAsResourceId
import androidx.compose.ui.unit.DpOffset
import androidx.compose.ui.unit.dp
import androidx.core.net.toUri
import androidx.fragment.app.FragmentActivity
import com.weldsuite.weldpass.PassLogic
import com.weldsuite.weldpass.PassRepository
import com.weldsuite.weldpass.R
import com.weldsuite.weldpass.RevealedFields
import com.weldsuite.weldpass.SensitiveClipboard
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.launch
import org.weldsuite.api.weldpass.models.Item
import org.weldsuite.api.weldpass.models.Vault
import org.weldsuite.core.AppEnvironment
import org.weldsuite.core.api.ApiException
import org.weldsuite.ui.DropdownMenuItem
import org.weldsuite.ui.TextButton
import org.weldsuite.ui.Tokens
import org.weldsuite.ui.tagged

/** Copies what an item holds, from its page or from a held row in a list. */
class ItemCopier(
    private val context: Context,
    private val activity: FragmentActivity,
    private val env: AppEnvironment,
    private val repository: PassRepository,
    private val notify: (String) -> Unit,
) {
    fun plain(label: String, value: String) {
        SensitiveClipboard.copyPlain(context, value)
        notify(context.getString(R.string.weldpass_item_copied, label))
    }

    /**
     * Copies a secret, after a confirmation. Read from [revealed] when it's on
     * screen; otherwise fetched ([onFetched]), copied and dropped, so the field
     * stays masked. Returns whether something was copied.
     */
    suspend fun secret(
        item: Item,
        label: String,
        revealed: RevealedFields? = null,
        onFetched: (RevealedFields) -> Unit = {},
        pick: (RevealedFields) -> String?,
    ): Boolean {
        if (!env.lock.confirm(activity, context.getString(R.string.weldpass_lock_copy_prompt))) return false
        val source = revealed ?: try {
            repository.reveal(item.vaultId, item.id).also(onFetched)
        } catch (error: ApiException) {
            notify(context.getString(passErrorMessage(error)))
            return false
        }
        val value = pick(source)
        if (value.isNullOrEmpty()) return false
        SensitiveClipboard.copySecret(context, value)
        repository.recordCopy(item.vaultId, item.id)
        notify(context.getString(R.string.weldpass_item_copied_secret, label))
        return true
    }

    fun open(href: String) {
        runCatching { context.startActivity(Intent(Intent.ACTION_VIEW, href.toUri())) }
    }

    /** What a menu offers to copy or open, by the item's type. */
    fun actions(
        item: Item,
        scope: CoroutineScope,
        revealed: RevealedFields? = null,
        onFetched: (RevealedFields) -> Unit = {},
    ): List<MenuAction> {
        fun copy(@StringRes label: Int, @DrawableRes icon: Int, @StringRes field: Int, pick: (RevealedFields) -> String?) =
            MenuAction(label, icon) { scope.launch { secret(item, context.getString(field), revealed, onFetched, pick) } }
        return when (item.type) {
            Item.Type.LOGIN -> listOfNotNull(
                item.subtitle?.takeIf { it.isNotEmpty() }?.let { username ->
                    MenuAction(R.string.weldpass_item_copy_username, R.drawable.lucide_user) {
                        plain(context.getString(R.string.weldpass_item_username), username)
                    }
                },
                copy(R.string.weldpass_item_copy_password, R.drawable.lucide_key_round, R.string.weldpass_item_password) { it.fields.password },
                PassLogic.safeHref(item.url)?.let { href ->
                    MenuAction(R.string.weldpass_item_open_website, R.drawable.lucide_external_link) { open(href) }
                },
            )
            Item.Type.NOTE -> listOf(copy(R.string.weldpass_common_copy, R.drawable.lucide_copy, R.string.weldpass_item_content) { it.fields.content })
            Item.Type.CARD -> listOf(copy(R.string.weldpass_item_copy_number, R.drawable.lucide_copy, R.string.weldpass_item_number) { it.fields.number })
        }
    }
}

@Composable
fun rememberItemCopier(env: AppEnvironment, repository: PassRepository): ItemCopier {
    val context = LocalContext.current
    val activity = LocalActivity.current as FragmentActivity
    val notify = LocalNotify.current
    return remember(context, activity, env, repository, notify) { ItemCopier(context, activity, env, repository, notify) }
}

class MenuAction(@param:StringRes val label: Int, @param:DrawableRes val icon: Int, val onClick: () -> Unit)

/**
 * An item's menu: copy its fields, open the site, then edit and delete for
 * who may. Under the ⋮ button on its page, and under a held row in a list.
 */
@OptIn(ExperimentalComposeUiApi::class)
@Composable
fun ItemDropdown(
    open: Boolean,
    onDismiss: () -> Unit,
    copies: List<MenuAction>,
    onEdit: (() -> Unit)?,
    onDelete: (() -> Unit)?,
    offset: DpOffset = DpOffset.Zero,
) {
    @Composable
    fun entry(action: MenuAction, tag: String? = null, color: Color = MaterialTheme.colorScheme.onSurface) {
        DropdownMenuItem(
            text = { Text(stringResource(action.label), color = color) },
            onClick = {
                onDismiss()
                action.onClick()
            },
            leadingIcon = { Icon(painterResource(action.icon), contentDescription = null, tint = color, modifier = Modifier.size(20.dp)) },
            modifier = Modifier.tagged(tag),
        )
    }

    // A window of its own: it doesn't inherit `testTagsAsResourceId` from SessionGate.
    DropdownMenu(open, onDismissRequest = onDismiss, offset = offset, modifier = Modifier.semantics { testTagsAsResourceId = true }) {
        copies.forEach { entry(it) }
        if (onEdit != null || onDelete != null) HorizontalDivider(color = MaterialTheme.colorScheme.outlineVariant)
        if (onEdit != null) entry(MenuAction(R.string.weldpass_common_edit, R.drawable.lucide_pencil, onEdit), "edit-item")
        if (onDelete != null) {
            entry(MenuAction(R.string.weldpass_common_delete, R.drawable.lucide_trash_2, onDelete), "delete-item", Tokens.Status.danger.current())
        }
    }
}

/** Asks before an item is deleted, and says who else loses it. */
@Composable
fun DeleteItemDialog(item: Item, vault: Vault?, onDismiss: () -> Unit, onConfirm: () -> Unit) {
    AlertDialog(
        onDismissRequest = onDismiss,
        title = { Text(stringResource(R.string.weldpass_item_delete_title, item.title)) },
        // A personal vault has no one else to remove it for.
        text = {
            Text(
                stringResource(
                    if (vault?.kind == Vault.Kind.PERSONAL) {
                        R.string.weldpass_item_delete_personal_message
                    } else {
                        R.string.weldpass_item_delete_message
                    },
                ),
            )
        },
        confirmButton = {
            TextButton(onClick = onConfirm, modifier = Modifier.tagged("confirm-delete")) {
                Text(stringResource(R.string.weldpass_common_delete), color = Tokens.Status.danger.current())
            }
        },
        dismissButton = {
            TextButton(onClick = onDismiss) {
                Text(stringResource(R.string.weldpass_common_cancel), color = MaterialTheme.colorScheme.onSurface)
            }
        },
    )
}
