package com.weldsuite.weldpass.ui

import androidx.annotation.DrawableRes
import androidx.annotation.StringRes
import androidx.compose.foundation.Image
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.size
import androidx.compose.material3.Icon
import androidx.compose.material3.MaterialTheme
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.res.painterResource
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import com.weldsuite.weldpass.R
import com.weldsuite.weldpass.generated.PassBrands
import org.weldsuite.api.weldpass.models.Item
import org.weldsuite.api.weldpass.models.Vault
import org.weldsuite.core.api.ApiException
import org.weldsuite.ui.Avatar
import org.weldsuite.ui.AvatarShape
import org.weldsuite.ui.DayNight
import org.weldsuite.ui.avatarColor

/** What went wrong with a WeldPass request, in words the person can act on. */
@StringRes
fun passErrorMessage(error: Throwable?): Int {
    val api = error as? ApiException ?: return R.string.weldpass_errors_generic
    return when {
        api.isNetwork -> R.string.weldpass_errors_offline
        api.code == "CRYPTO_ERROR" -> R.string.weldpass_errors_crypto
        api.status == 403 -> R.string.weldpass_errors_forbidden
        api.status == 404 -> R.string.weldpass_errors_not_found
        else -> R.string.weldpass_errors_generic
    }
}

/** The personal vault is named by what it is, not by its stored name. */
@Composable
fun vaultLabel(vault: Vault): String =
    if (vault.kind == Vault.Kind.PERSONAL) stringResource(R.string.weldpass_vaults_personal) else vault.name

@StringRes
fun typeLabel(type: Item.Type): Int = when (type) {
    Item.Type.NOTE -> R.string.weldpass_types_note
    Item.Type.CARD -> R.string.weldpass_types_card
    else -> R.string.weldpass_types_login
}

/** The platform's icon for an item type (`ItemTypeIcon`: globe, sticky note, credit card). */
@DrawableRes
fun typeIcon(type: Item.Type): Int = when (type) {
    Item.Type.NOTE -> R.drawable.lucide_sticky_note
    Item.Type.CARD -> R.drawable.lucide_credit_card
    else -> R.drawable.lucide_globe
}

/** The item type's icon, plain, in the muted colour unless told otherwise. */
@Composable
fun TypeIcon(type: Item.Type, modifier: Modifier = Modifier, size: Dp = 18.dp, tint: Color = MaterialTheme.colorScheme.onSurfaceVariant) {
    Icon(painterResource(typeIcon(type)), contentDescription = null, tint = tint, modifier = modifier.size(size))
}

/** The side of the tile in front of a row. */
val TileSide = 40.dp

/**
 * What stands in front of an item in a list: the company's logo on a white
 * tile, by day and by night, as an app icon. A login of any other site has its
 * first letter, in the company's own colour when we know it and else the one
 * the platform gives that name; a note or a card has its type's icon. With
 * [bare] (the item's page) a logo stands on the page itself, without the tile
 * and its border; by night it keeps the white, or a black logo would be gone.
 */
@Composable
fun ItemMark(type: Item.Type, title: String, host: String?, size: Dp = TileSide, bare: Boolean = false) {
    val logo = when (type) {
        Item.Type.LOGIN -> PassBrands.ofHost(host)
        Item.Type.CARD -> PassBrands.ofCard(title)
        else -> null
    }
    when {
        logo != null && bare -> Box(
            Modifier.size(size).background(BareLogoGround.current(), AvatarShape),
            contentAlignment = Alignment.Center,
        ) {
            Image(painterResource(logo), contentDescription = null, modifier = Modifier.size(size * 3 / 4))
        }
        logo != null -> Box(
            Modifier
                .size(size)
                .background(Color.White, AvatarShape)
                .border(1.dp, MaterialTheme.colorScheme.outlineVariant, AvatarShape),
            contentAlignment = Alignment.Center,
        ) {
            Image(painterResource(logo), contentDescription = null, modifier = Modifier.size(size * 22 / 36))
        }
        type == Item.Type.NOTE -> IconTile(typeIcon(type), PassColors.note, size)
        type == Item.Type.CARD -> IconTile(typeIcon(type), PassColors.card, size)
        else -> Avatar(title, size = size, fill = PassBrands.colorOfHost(host)?.let { Color(it) })
    }
}

private val BareLogoGround = DayNight(Color.Transparent, Color.White)

/**
 * A vault's tile: the personal one in WeldPass's own colour, a shared one in
 * the colour the platform gives its name.
 */
@Composable
fun VaultMark(vault: Vault, size: Dp = TileSide) {
    if (vault.kind == Vault.Kind.PERSONAL) {
        IconTile(R.drawable.lucide_lock_keyhole, PassColors.brand, size)
    } else {
        IconTile(R.drawable.lucide_vault, avatarColor(vault.name), size)
    }
}

/** A white icon on a flat colour, in the shape of the platform's avatars. */
@Composable
fun IconTile(@DrawableRes icon: Int, color: Color, size: Dp = TileSide) {
    Box(Modifier.size(size).background(color, AvatarShape), contentAlignment = Alignment.Center) {
        Icon(painterResource(icon), contentDescription = null, tint = Color.White, modifier = Modifier.size(size * 0.5f))
    }
}

/** A server timestamp as the phone shows dates and times ("26 Nov 2026, 17:40"). */
fun formatWhen(iso: String): String = runCatching {
    java.time.format.DateTimeFormatter.ofLocalizedDateTime(java.time.format.FormatStyle.MEDIUM, java.time.format.FormatStyle.SHORT)
        .format(java.time.Instant.parse(iso).atZone(java.time.ZoneId.systemDefault()))
}.getOrDefault(iso)

/** A server timestamp as time ago ("5 minutes ago", "Yesterday"), like the platform's `TimeAgo`. */
fun formatAgo(iso: String, nowMillis: Long = System.currentTimeMillis()): String = runCatching {
    android.text.format.DateUtils.getRelativeTimeSpanString(
        java.time.Instant.parse(iso).toEpochMilli(),
        nowMillis,
        android.text.format.DateUtils.MINUTE_IN_MILLIS,
    ).toString()
}.getOrDefault(iso)

@Composable
fun BackButton(onBack: () -> Unit) {
    BarButton(R.drawable.lucide_arrow_left, stringResource(R.string.weldpass_common_back), "back", onBack)
}
