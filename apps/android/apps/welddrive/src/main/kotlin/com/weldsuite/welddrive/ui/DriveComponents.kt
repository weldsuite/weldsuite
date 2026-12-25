package com.weldsuite.welddrive.ui

import org.weldsuite.ui.ink
import androidx.annotation.DrawableRes
import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.RowScope
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.text.BasicTextField
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.ButtonDefaults
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.Icon
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.material3.TopAppBar
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.ExperimentalComposeUiApi
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.SolidColor
import androidx.compose.ui.res.painterResource
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.semantics.testTagsAsResourceId
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import com.weldsuite.welddrive.R
import org.weldsuite.ui.IconButton
import org.weldsuite.ui.TextButton
import org.weldsuite.ui.Tokens
import org.weldsuite.ui.clickable
import org.weldsuite.ui.tagged

@Composable
fun BarButton(@DrawableRes icon: Int, label: String, tag: String, onClick: () -> Unit) {
    IconButton(onClick, Modifier.tagged(tag)) { Icon(painterResource(icon), label, Modifier.size(22.dp)) }
}

/** The bar of a screen that was opened from another one. */
@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun DriveBar(title: String, onBack: () -> Unit, actions: @Composable RowScope.() -> Unit = {}) {
    TopAppBar(
        title = { Text(title, maxLines = 1, overflow = TextOverflow.Ellipsis) },
        navigationIcon = { BarButton(R.drawable.lucide_arrow_left, stringResource(R.string.welddrive_browser_back), "back", onBack) },
        actions = actions,
    )
}

/** The capsule at the top of a tab: looks like the search field, and opens it. */
@Composable
fun SearchCapsule(onClick: () -> Unit, modifier: Modifier = Modifier) {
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
            stringResource(R.string.welddrive_browser_search_placeholder),
            style = MaterialTheme.typography.bodyLarge,
            color = colors.onSurfaceVariant,
            maxLines = 1,
            overflow = TextOverflow.Ellipsis,
        )
    }
}

@Composable
fun SearchField(value: String, onValueChange: (String) -> Unit, placeholder: String, tag: String, modifier: Modifier = Modifier) {
    val colors = MaterialTheme.colorScheme
    BasicTextField(
        value = value,
        onValueChange = onValueChange,
        singleLine = true,
        textStyle = MaterialTheme.typography.bodyLarge.copy(color = colors.onSurface),
        cursorBrush = SolidColor(colors.onSurface),
        modifier = modifier.tagged(tag),
        decorationBox = { field ->
            Row(
                Modifier
                    .fillMaxWidth()
                    .height(48.dp)
                    .background(colors.background, CircleShape)
                    .border(BorderStroke(1.dp, colors.outlineVariant), CircleShape)
                    .padding(start = Tokens.Spacing.l),
                verticalAlignment = Alignment.CenterVertically,
            ) {
                Box(Modifier.weight(1f), contentAlignment = Alignment.CenterStart) {
                    if (value.isEmpty()) {
                        Text(placeholder, style = MaterialTheme.typography.bodyLarge, color = colors.onSurfaceVariant, maxLines = 1, overflow = TextOverflow.Ellipsis)
                    }
                    field()
                }
                if (value.isNotEmpty()) {
                    BarButton(R.drawable.lucide_x, stringResource(R.string.welddrive_browser_clear_search), "$tag-clear") { onValueChange("") }
                }
            }
        },
    )
}

/** One choice of a bottom sheet: an icon and what it does. */
@Composable
fun SheetRow(
    label: String,
    tag: String,
    @DrawableRes icon: Int? = null,
    color: Color = MaterialTheme.colorScheme.onSurface,
    leading: (@Composable () -> Unit)? = null,
    trailing: (@Composable () -> Unit)? = null,
    enabled: Boolean = true,
    onClick: () -> Unit,
) {
    Row(
        Modifier
            .fillMaxWidth()
            .heightIn(min = 52.dp)
            .clickable(enabled = enabled, onClick = onClick)
            .padding(horizontal = Tokens.Spacing.l)
            .tagged(tag),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(Tokens.Spacing.l),
    ) {
        val shown = if (enabled) color else color.copy(alpha = 0.45f)
        if (leading != null) leading() else icon?.let { Icon(painterResource(it), null, Modifier.size(20.dp), tint = shown) }
        Text(label, style = MaterialTheme.typography.bodyLarge, color = shown, maxLines = 1, overflow = TextOverflow.Ellipsis, modifier = Modifier.weight(1f))
        trailing?.invoke()
    }
}

/** An icon for an empty list, on the platform's neutral square. */
@Composable
fun EmptyIcon(@DrawableRes icon: Int) {
    Box(
        Modifier.size(56.dp).background(MaterialTheme.colorScheme.surfaceVariant, androidx.compose.foundation.shape.RoundedCornerShape(Tokens.Radius.xlarge)),
        contentAlignment = Alignment.Center,
    ) {
        Icon(painterResource(icon), null, Modifier.size(26.dp), tint = MaterialTheme.colorScheme.onSurfaceVariant)
    }
}

/** Material's dialog, with test tags Maestro can find: a dialog is a window of its own. */
@OptIn(ExperimentalComposeUiApi::class)
@Composable
fun DriveDialog(
    title: String,
    confirm: String,
    onDismiss: () -> Unit,
    onConfirm: () -> Unit,
    enabled: Boolean = true,
    destructive: Boolean = false,
    content: @Composable () -> Unit,
) {
    AlertDialog(
        onDismissRequest = onDismiss,
        title = { Text(title) },
        text = content,
        confirmButton = {
            TextButton(
                onClick = onConfirm,
                enabled = enabled,
                colors = if (destructive) ButtonDefaults.textButtonColors(contentColor = MaterialTheme.colorScheme.error) else ButtonDefaults.textButtonColors(contentColor = MaterialTheme.colorScheme.ink),
                modifier = Modifier.tagged("dialog-confirm"),
            ) { Text(confirm) }
        },
        dismissButton = {
            TextButton(onDismiss, Modifier.tagged("dialog-cancel")) { Text(stringResource(org.weldsuite.core.R.string.core_common_cancel)) }
        },
        modifier = Modifier.semantics { testTagsAsResourceId = true },
    )
}
