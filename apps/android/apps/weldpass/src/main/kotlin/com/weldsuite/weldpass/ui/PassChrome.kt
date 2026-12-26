package com.weldsuite.weldpass.ui

import androidx.annotation.DrawableRes
import androidx.annotation.StringRes
import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ColumnScope
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.statusBarsPadding
import androidx.compose.foundation.lazy.LazyRow
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.text.BasicTextField
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.material3.DropdownMenu
import androidx.compose.material3.Icon
import androidx.compose.material3.LocalContentColor
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.MutableState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.ExperimentalComposeUiApi
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.focus.FocusRequester
import androidx.compose.ui.focus.focusRequester
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.SolidColor
import androidx.compose.ui.res.painterResource
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.selected
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.semantics.stateDescription
import androidx.compose.ui.semantics.testTagsAsResourceId
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.ImeAction
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import com.weldsuite.weldpass.NewItem
import com.weldsuite.weldpass.PassRepository
import com.weldsuite.weldpass.R
import org.weldsuite.api.weldpass.models.Item
import org.weldsuite.core.AppEnvironment
import org.weldsuite.core.auth.Person
import org.weldsuite.ui.Avatar
import org.weldsuite.ui.AvatarShape
import org.weldsuite.ui.DayNight
import org.weldsuite.ui.DropdownMenuItem
import org.weldsuite.ui.FloatingActionButton
import org.weldsuite.ui.IconButton
import org.weldsuite.ui.Tokens
import org.weldsuite.ui.clickable
import org.weldsuite.ui.tagged

/** What the header of each tab opens. */
data class HeaderActions(val person: Person, val search: () -> Unit, val settings: () -> Unit)

/** The top of a tab, as WeldDrive's: the search capsule, the list's filter and the person. */
@Composable
fun TabHeader(actions: HeaderActions, filter: (@Composable () -> Unit)? = null) {
    Row(
        Modifier.statusBarsPadding().fillMaxWidth().padding(horizontal = Tokens.Spacing.l, vertical = Tokens.Spacing.s),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(Tokens.Spacing.s),
    ) {
        SearchCapsule(actions.search, Modifier.weight(1f))
        filter?.invoke()
        AccountButton(actions.person, actions.settings)
    }
}

@Composable
fun BarButton(@DrawableRes icon: Int, label: String, tag: String, onClick: () -> Unit) {
    IconButton(onClick, Modifier.tagged(tag)) { Icon(painterResource(icon), label, Modifier.size(22.dp)) }
}

@Composable
fun SearchButton(onClick: () -> Unit) {
    BarButton(R.drawable.lucide_search, stringResource(org.weldsuite.core.R.string.core_common_search), "search-open", onClick)
}

/** Its name in the menu, which is the form's title. */
@StringRes
fun newItemName(item: NewItem): Int = when (item) {
    NewItem.LOGIN -> R.string.weldpass_form_password
    NewItem.NOTE -> R.string.weldpass_types_note
    NewItem.CARD -> R.string.weldpass_new_item_card
    NewItem.CONTACT -> R.string.weldpass_new_item_contact
    NewItem.ID_CARD -> R.string.weldpass_new_item_id_card
    NewItem.DRIVERS_LICENSE -> R.string.weldpass_new_item_drivers_license
    NewItem.PASSPORT -> R.string.weldpass_new_item_passport
    NewItem.OTHER_DOCUMENT -> R.string.weldpass_new_item_other_document
}

@DrawableRes
private fun newItemIcon(item: NewItem): Int = when (item) {
    NewItem.LOGIN -> R.drawable.lucide_lock_keyhole
    NewItem.NOTE, NewItem.CARD -> typeIcon(item.type)
    NewItem.CONTACT -> R.drawable.lucide_contact
    NewItem.ID_CARD -> R.drawable.lucide_id_card
    NewItem.DRIVERS_LICENSE -> R.drawable.lucide_car
    NewItem.PASSPORT -> R.drawable.lucide_book_user
    NewItem.OTHER_DOCUMENT -> R.drawable.lucide_file
}

/**
 * "Add item"'s menu, over the [button] that opens it: what it can be. "Document"
 * opens the kinds of document in the menu's place.
 */
@Composable
fun AddItemMenu(add: (NewItem) -> Unit, button: @Composable (open: () -> Unit) -> Unit) {
    var open by remember { mutableStateOf(false) }
    var documents by remember { mutableStateOf(false) }

    @Composable
    fun entry(@StringRes name: Int, @DrawableRes icon: Int, tag: String, trailing: (@Composable () -> Unit)? = null, action: () -> Unit) {
        DropdownMenuItem(
            text = { Text(stringResource(name), maxLines = 1, overflow = TextOverflow.Ellipsis) },
            onClick = {
                open = false
                documents = false
                action()
            },
            leadingIcon = { Icon(painterResource(icon), contentDescription = null, modifier = Modifier.size(20.dp)) },
            trailingIcon = trailing,
            modifier = Modifier.tagged("new-$tag"),
        )
    }

    @Composable
    fun kind(item: NewItem) = entry(newItemName(item), newItemIcon(item), item.id) { add(item) }

    Box {
        button { open = true }
        FormMenu(open, { open = false }) {
            kind(NewItem.LOGIN)
            kind(NewItem.NOTE)
            kind(NewItem.CARD)
            kind(NewItem.CONTACT)
            entry(
                R.string.weldpass_new_item_document,
                R.drawable.lucide_file_text,
                "document",
                trailing = { Icon(painterResource(R.drawable.lucide_chevron_right), contentDescription = null, modifier = Modifier.size(18.dp)) },
            ) { documents = true }
        }
        FormMenu(documents, { documents = false }) { NewItem.documents.forEach { kind(it) } }
    }
}

/** "Add item", floating over a list. */
@Composable
fun AddButton(add: (NewItem) -> Unit, tag: String) {
    AddItemMenu(add) { open ->
        FloatingActionButton(onClick = open, modifier = Modifier.tagged(tag)) {
            Icon(painterResource(R.drawable.lucide_plus), stringResource(R.string.weldpass_items_add))
        }
    }
}

/** A menu under a button or a form's row. */
@OptIn(ExperimentalComposeUiApi::class)
@Composable
internal fun FormMenu(open: Boolean, onDismiss: () -> Unit, content: @Composable ColumnScope.() -> Unit) {
    // A window of its own: it doesn't inherit `testTagsAsResourceId` from SessionGate.
    DropdownMenu(open, onDismissRequest = onDismiss, modifier = Modifier.semantics { testTagsAsResourceId = true }, content = content)
}

/** The capsule at the top of a tab: looks like the search field, and opens it. */
@Composable
private fun SearchCapsule(onClick: () -> Unit, modifier: Modifier) {
    val colors = MaterialTheme.colorScheme
    Row(
        modifier
            .height(48.dp)
            .background(colors.surfaceVariant, CircleShape)
            .clickable(onClick = onClick)
            .padding(horizontal = Tokens.Spacing.l)
            .tagged("search-open"),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(Tokens.Spacing.m),
    ) {
        Icon(painterResource(R.drawable.lucide_search), null, Modifier.size(20.dp), tint = colors.onSurfaceVariant)
        Text(
            stringResource(R.string.weldpass_items_search),
            style = MaterialTheme.typography.bodyLarge,
            color = colors.onSurfaceVariant,
            maxLines = 1,
            overflow = TextOverflow.Ellipsis,
        )
    }
}

/** The signed-in person: the settings. */
@Composable
private fun AccountButton(person: Person, onClick: () -> Unit) {
    val label = stringResource(R.string.weldpass_settings_title)
    Box(
        Modifier.size(48.dp).clip(AvatarShape).clickable(onClick = onClick).semantics { contentDescription = label }.tagged("open-settings"),
        contentAlignment = Alignment.Center,
    ) {
        Avatar(person.name ?: person.email, size = 36.dp)
    }
}

/** The list's filter: logins, notes or cards. The icon is blue while one is chosen. */
@Composable
fun TypeFilterButton(type: Item.Type?, onType: (Item.Type?) -> Unit) {
    var open by remember { mutableStateOf(false) }
    val chosen = stringResource(typeFilterName(type))
    Box {
        IconButton({ open = true }, Modifier.tagged("list-filter").semantics { stateDescription = chosen }) {
            Icon(
                painterResource(R.drawable.lucide_list_filter),
                stringResource(R.string.weldpass_form_type),
                Modifier.size(22.dp),
                tint = if (type == null) LocalContentColor.current else FilterTint.current(),
            )
        }
        DropdownMenu(open, onDismissRequest = { open = false }) {
            TypeFilters.forEach { option ->
                DropdownMenuItem(
                    text = { Text(stringResource(typeFilterName(option))) },
                    onClick = {
                        onType(option)
                        open = false
                    },
                    trailingIcon = if (option == type) {
                        { Icon(painterResource(R.drawable.lucide_check), null, Modifier.size(18.dp)) }
                    } else {
                        null
                    },
                )
            }
        }
    }
}

/** Every item, or those of one type. */
private val TypeFilters = listOf(null, Item.Type.LOGIN, Item.Type.NOTE, Item.Type.CARD)

@StringRes
private fun typeFilterName(type: Item.Type?): Int = when (type) {
    null -> R.string.weldpass_items_all
    Item.Type.NOTE -> R.string.weldpass_types_note_plural
    Item.Type.CARD -> R.string.weldpass_types_card_plural
    else -> R.string.weldpass_types_login_plural
}

/** The filter icon while a type is chosen, as WeldChat's. */
private val FilterTint = DayNight(Color(0xFF2563EB), Color(0xFF3B82F6))

/** The type a list is filtered by, kept over a rotation. */
@Composable
fun rememberTypeFilter(): MutableState<Item.Type?> = rememberSaveable { mutableStateOf(null) }

/**
 * The search, over every item or one vault's: the field beside the back
 * button, the types under it. It runs on the phone over what a list carries
 * (titles, usernames, sites), never a secret, so a keystroke costs no request.
 */
@Composable
fun SearchScreen(
    env: AppEnvironment,
    repository: PassRepository,
    vaultId: String?,
    onBack: () -> Unit,
    onOpen: (vaultId: String, itemId: String) -> Unit,
    onEdit: (vaultId: String, itemId: String) -> Unit,
) {
    var query by rememberSaveable { mutableStateOf("") }
    var type by rememberTypeFilter()
    val focus = remember { FocusRequester() }
    LaunchedEffect(Unit) { if (query.isEmpty()) focus.requestFocus() }
    Column(Modifier.fillMaxSize().statusBarsPadding()) {
        Row(
            Modifier.fillMaxWidth().padding(start = Tokens.Spacing.xs, end = Tokens.Spacing.l).padding(vertical = Tokens.Spacing.s),
            verticalAlignment = Alignment.CenterVertically,
        ) {
            BackButton(onBack)
            SearchField(query, { query = it }, Modifier.weight(1f).focusRequester(focus))
        }
        LazyRow(
            horizontalArrangement = Arrangement.spacedBy(Tokens.Spacing.s),
            contentPadding = PaddingValues(start = Tokens.Spacing.l, end = Tokens.Spacing.l, bottom = Tokens.Spacing.s),
        ) {
            items(TypeFilters) { option ->
                QuickFilter(
                    stringResource(typeFilterName(option)),
                    option?.let(::typeIcon) ?: R.drawable.lucide_list,
                    selected = type == option,
                    onClick = { type = option },
                    modifier = Modifier.tagged("search-filter-${option?.value ?: "all"}"),
                )
            }
        }
        // Nothing to look for until there are words or a type.
        if (query.isNotBlank() || type != null) {
            ItemList(env, repository, vaultId, type, onOpen, onEdit, query = query)
        }
    }
}

@Composable
private fun SearchField(value: String, onValueChange: (String) -> Unit, modifier: Modifier) {
    val colors = MaterialTheme.colorScheme
    BasicTextField(
        value = value,
        onValueChange = onValueChange,
        singleLine = true,
        textStyle = MaterialTheme.typography.bodyLarge.copy(color = colors.onSurface),
        cursorBrush = SolidColor(colors.onSurface),
        keyboardOptions = KeyboardOptions(autoCorrectEnabled = false, imeAction = ImeAction.Search),
        modifier = modifier.tagged("search-field"),
        decorationBox = { field ->
            Row(
                Modifier
                    .fillMaxWidth()
                    .height(48.dp)
                    .background(colors.background, CircleShape)
                    .border(BorderStroke(1.dp, colors.outlineVariant), CircleShape)
                    .padding(start = Tokens.Spacing.l),
                verticalAlignment = Alignment.CenterVertically,
                horizontalArrangement = Arrangement.spacedBy(Tokens.Spacing.m),
            ) {
                Icon(painterResource(R.drawable.lucide_search), null, Modifier.size(20.dp), tint = colors.onSurfaceVariant)
                Box(Modifier.weight(1f), contentAlignment = Alignment.CenterStart) {
                    if (value.isEmpty()) {
                        Text(
                            stringResource(R.string.weldpass_items_search),
                            style = MaterialTheme.typography.bodyLarge,
                            color = colors.onSurfaceVariant,
                            maxLines = 1,
                            overflow = TextOverflow.Ellipsis,
                        )
                    }
                    field()
                }
                if (value.isNotEmpty()) {
                    BarButton(R.drawable.lucide_x, stringResource(R.string.weldpass_common_close), "search-field-clear") { onValueChange("") }
                }
            }
        },
    )
}

/** WeldMail's quick filter: a Lucide icon and the name on a capsule, filled black while on (white in the dark). */
@Composable
private fun QuickFilter(title: String, @DrawableRes icon: Int, selected: Boolean, onClick: () -> Unit, modifier: Modifier) {
    val content = if (selected) MaterialTheme.colorScheme.background else MaterialTheme.colorScheme.onSurface.copy(alpha = 0.8f)
    Row(
        modifier
            .height(34.dp)
            .clip(CircleShape)
            .background(if (selected) MaterialTheme.colorScheme.onSurface else Tokens.Palette.secondary.current(), CircleShape)
            .clickable(role = Role.Tab, onClick = onClick)
            .semantics { this.selected = selected }
            .padding(start = 14.dp, end = 15.dp),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(8.dp),
    ) {
        Icon(painterResource(icon), contentDescription = null, tint = content, modifier = Modifier.size(17.dp))
        Text(title, color = content, fontSize = 14.5.sp, fontWeight = FontWeight.SemiBold, maxLines = 1)
    }
}
