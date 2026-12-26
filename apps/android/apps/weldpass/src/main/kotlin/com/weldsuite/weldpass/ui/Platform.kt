package com.weldsuite.weldpass.ui

import androidx.annotation.DrawableRes
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.Icon
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.res.painterResource
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import com.weldsuite.weldpass.NewItem
import com.weldsuite.weldpass.R
import org.weldsuite.api.weldpass.models.Vault
import org.weldsuite.ui.Button
import org.weldsuite.ui.DayNight
import org.weldsuite.ui.IconButton
import org.weldsuite.ui.StatusBadge
import org.weldsuite.ui.Tokens
import org.weldsuite.ui.tagged

// The web platform's building blocks that WeldPass needs and `:ui` doesn't
// have yet: the list's group header, the empty state and labelled inputs.
// Candidates for `:ui`.

/** Tailwind colours the platform's WeldPass code uses by name. */
object PassColors {
    /** `text-emerald-500`: the copy button's check. */
    val copied = Color(0xFF10B981)

    /** The tiles in the lists: a note, a card and the personal vault (WeldPass's own colour). */
    val note = Color(0xFFF59E0B)
    val card = Color(0xFF3B82F6)
    val brand = Color(0xFF4F46E5)

    /** Digits and symbols in a generated password. */
    val digit = DayNight(Color(0xFF2563EB), Color(0xFF709FF5))
    val symbol = DayNight(Color(0xFFD97706), Color(0xFFF5B900))

    /** `text-red-600 dark:text-red-400` and the amber and emerald pairs: the strength word. */
    val weakText = DayNight(Color(0xFFDC2626), Color(0xFFF87171))
    val fairText = DayNight(Color(0xFFD97706), Color(0xFFFBBF24))
    val strongText = DayNight(Color(0xFF059669), Color(0xFF34D399))
}

/** Secondary text: 13, muted. */
@Composable
fun secondaryTextStyle(): TextStyle = MaterialTheme.typography.bodyMedium.copy(fontSize = 13.sp, lineHeight = 18.sp)

/** Above and below a list row's tile: the row is 66 high, easy to hit with a thumb. */
val RowPadding = 13.dp

/** The hairline between two rows, and under a group's header: from edge to edge. */
@Composable
fun RowDivider() {
    HorizontalDivider(thickness = 0.7.dp, color = MaterialTheme.colorScheme.outlineVariant)
}

/**
 * A group's header in a list: its name, with the vault's tile when it is one,
 * how many it holds, and a line over the full width.
 */
@Composable
fun GroupHeader(label: String, count: Int, vault: Vault? = null) {
    Column(Modifier.fillMaxWidth().background(MaterialTheme.colorScheme.background)) {
        Row(
            Modifier.fillMaxWidth().height(44.dp).padding(horizontal = Tokens.Spacing.l),
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.spacedBy(Tokens.Spacing.s),
        ) {
            if (vault != null) VaultMark(vault, 22.dp)
            Text(
                label,
                style = rowTitleStyle().copy(fontWeight = FontWeight.SemiBold),
                maxLines = 1,
                overflow = TextOverflow.Ellipsis,
                modifier = Modifier.weight(1f, fill = false),
            )
            Text("$count", style = secondaryTextStyle(), color = MaterialTheme.colorScheme.onSurfaceVariant)
        }
        RowDivider()
    }
}

/**
 * What a list shows when it has nothing: the icon in a muted rounded square,
 * a semibold title, a muted description and, maybe, the main action.
 */
@Composable
fun EmptyMessage(
    @DrawableRes icon: Int,
    title: String,
    modifier: Modifier = Modifier,
    description: String? = null,
    action: Pair<String, () -> Unit>? = null,
    actionTag: String? = null,
    /** "Add item" with its menu, in place of an [action]. */
    add: ((NewItem) -> Unit)? = null,
) {
    Column(
        modifier.fillMaxWidth().padding(horizontal = Tokens.Spacing.xl, vertical = 48.dp),
        horizontalAlignment = Alignment.CenterHorizontally,
    ) {
        Box(
            Modifier.size(48.dp).background(Tokens.Palette.muted.current(), RoundedCornerShape(Tokens.Radius.large)),
            contentAlignment = Alignment.Center,
        ) {
            Icon(painterResource(icon), contentDescription = null, tint = MaterialTheme.colorScheme.onSurfaceVariant, modifier = Modifier.size(22.dp))
        }
        Text(
            title,
            style = MaterialTheme.typography.titleMedium.copy(fontSize = 15.sp),
            textAlign = TextAlign.Center,
            modifier = Modifier.padding(top = Tokens.Spacing.l),
        )
        if (description != null) {
            Text(
                description,
                style = MaterialTheme.typography.bodyMedium,
                color = MaterialTheme.colorScheme.onSurfaceVariant,
                textAlign = TextAlign.Center,
                modifier = Modifier.widthIn(max = 320.dp).padding(top = 6.dp),
            )
        }
        if (action != null) {
            Button(onClick = action.second, modifier = Modifier.padding(top = Tokens.Spacing.l).tagged(actionTag)) {
                Text(action.first)
            }
        }
        if (add != null) {
            AddItemMenu(add) { open ->
                Button(onClick = open, modifier = Modifier.padding(top = Tokens.Spacing.l).tagged("empty-add-item")) {
                    Text(stringResource(R.string.weldpass_items_add))
                }
            }
        }
    }
}

/** A neutral badge: the platform's `secondary` variant. */
@Composable
fun NeutralBadge(text: String, modifier: Modifier = Modifier) {
    StatusBadge(text, MaterialTheme.colorScheme.onSurfaceVariant, modifier)
}

/** A field's hint or error under it (`FormDescription`, `FormMessage`). */
@Composable
fun FieldHint(text: String, error: Boolean = false) {
    Text(
        text,
        style = secondaryTextStyle(),
        color = if (error) Tokens.Status.danger.current() else MaterialTheme.colorScheme.onSurfaceVariant,
    )
}

/** A small icon button for inside a field (`size="icon-xs"`). */
@Composable
fun FieldIconButton(
    @DrawableRes icon: Int,
    label: String,
    onClick: () -> Unit,
    modifier: Modifier = Modifier,
    enabled: Boolean = true,
    tint: Color = MaterialTheme.colorScheme.onSurfaceVariant,
) {
    IconButton(onClick = onClick, enabled = enabled, modifier = modifier.size(36.dp)) {
        Icon(painterResource(icon), contentDescription = label, tint = tint, modifier = Modifier.size(18.dp))
    }
}

/** Medium-weight text in a row's title: 16. */
@Composable
fun rowTitleStyle(): TextStyle = MaterialTheme.typography.titleSmall.copy(fontSize = 16.sp, fontWeight = FontWeight.Medium)
