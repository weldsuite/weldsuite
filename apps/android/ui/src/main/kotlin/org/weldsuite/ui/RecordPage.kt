package org.weldsuite.ui

import androidx.annotation.DrawableRes
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ColumnScope
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.RowScope
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.Icon
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.draw.drawBehind
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.res.painterResource
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp

// A record's page after the platform's object panel, `RecordPage.swift` in the
// iOS apps' WeldUI: the avatar and name beside the back button
// ([RecordIdentity]), the tabs with their icons under the bar ([RecordTabs]),
// the Details tab as a row per field ([PropertyRows], [PropertyRow]) and the
// History tab as a timeline ([RecordTimelineRow]).
// WeldPass's items are on it; WeldCRM's companies and people are on iOS.

/** The panel's words: 14. */
@Composable
private fun panelText(): TextStyle = MaterialTheme.typography.bodyMedium.copy(fontSize = 14.sp, lineHeight = 20.sp)

/** A row's value: 17. */
@Composable
private fun valueText(): TextStyle = MaterialTheme.typography.bodyLarge.copy(fontSize = PropertyTextSize, lineHeight = 24.sp)

/** The record's avatar and name, as the title of the bar. */
@Composable
fun RecordIdentity(name: String, tag: String = "record-name", mark: @Composable () -> Unit) {
    Row(
        Modifier.semantics(mergeDescendants = true) { heading() }.tagged(tag),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(Tokens.Spacing.m),
    ) {
        mark()
        Text(
            name,
            style = panelText().copy(fontSize = 16.sp, fontWeight = FontWeight.SemiBold),
            maxLines = 1,
            overflow = TextOverflow.Ellipsis,
        )
    }
}

/** One of the page's tabs: its key, words, icon and a count. */
data class RecordTab(val key: String, val label: String, @param:DrawableRes val icon: Int, val count: Int? = null)

/**
 * The page's tabs: a 16 dp icon and 14 sp medium words, the open tab in the
 * foreground over a 2 dp underline, the others muted, a count chip where the
 * tab has one, and a line under them all. Tags `tab-<key>`.
 */
@Composable
fun RecordTabs(tabs: List<RecordTab>, active: String, onChange: (String) -> Unit, modifier: Modifier = Modifier) {
    val colors = MaterialTheme.colorScheme
    Column(modifier.fillMaxWidth().background(colors.background)) {
        Row(
            Modifier.horizontalScroll(rememberScrollState()).padding(horizontal = Tokens.Spacing.l),
            horizontalArrangement = Arrangement.spacedBy(20.dp),
        ) {
            tabs.forEach { tab ->
                val on = tab.key == active
                val ink = if (on) colors.onSurface else colors.onSurfaceVariant
                Row(
                    Modifier
                        .selectable(on, role = Role.Tab) { onChange(tab.key) }
                        .height(48.dp)
                        .drawBehind {
                            if (on) drawRect(ink, Offset(0f, size.height - 2.dp.toPx()), Size(size.width, 2.dp.toPx()))
                        }
                        .tagged("tab-${tab.key}"),
                    verticalAlignment = Alignment.CenterVertically,
                    horizontalArrangement = Arrangement.spacedBy(6.dp),
                ) {
                    Icon(painterResource(tab.icon), contentDescription = null, tint = ink, modifier = Modifier.size(16.dp))
                    Text(tab.label, style = panelText().copy(fontWeight = FontWeight.Medium), color = ink, maxLines = 1)
                    if (tab.count != null) RecordTabCount(tab.count)
                }
            }
        }
        HorizontalDivider(thickness = 1.dp, color = colors.outlineVariant)
    }
}

/** A tab's count: 10 sp mono figures in a bordered muted chip. */
@Composable
private fun RecordTabCount(count: Int) {
    val shape = RoundedCornerShape(5.dp)
    Box(
        Modifier
            .heightIn(min = 16.dp)
            .widthIn(min = 16.dp)
            .background(Tokens.Palette.muted.current(), shape)
            .border(1.dp, MaterialTheme.colorScheme.outlineVariant, shape)
            .padding(horizontal = 4.dp),
        contentAlignment = Alignment.Center,
    ) {
        Text(
            "$count",
            style = TextStyle(fontFamily = FontFamily.Monospace, fontSize = 10.sp, lineHeight = 14.sp),
            color = MaterialTheme.colorScheme.onSurfaceVariant,
        )
    }
}

/** How far a row reaches into the page's margin on both sides: what lights up under the finger. */
private val RowReach = 8.dp

/** The Details tab's rows, in the page's margin. What isn't a row takes [propertyInset]. */
@Composable
fun PropertyRows(modifier: Modifier = Modifier, content: @Composable ColumnScope.() -> Unit) {
    Column(
        modifier.fillMaxWidth().padding(horizontal = Tokens.Spacing.l - RowReach, vertical = Tokens.Spacing.s),
        verticalArrangement = Arrangement.spacedBy(4.dp),
        content = content,
    )
}

/** Lines a text up with the rows' own words in [PropertyRows]. */
fun Modifier.propertyInset(): Modifier = padding(horizontal = RowReach)

/**
 * One row of the Details tab: the label over the value, so a long value has the
 * page's whole width, and no lines between the rows: the space around them
 * keeps them apart. With [onClick] the whole row is the tap target; [trailing]
 * holds buttons of its own beside it (show, copy).
 */
@Composable
fun PropertyRow(
    label: String,
    tag: String,
    modifier: Modifier = Modifier,
    onClick: (() -> Unit)? = null,
    trailing: (@Composable RowScope.() -> Unit)? = null,
    value: @Composable () -> Unit,
) {
    Row(modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically) {
        Column(
            Modifier
                .weight(1f)
                .clip(RoundedCornerShape(12.dp))
                .then(if (onClick != null) Modifier.clickable(onClick = onClick) else Modifier.semantics(mergeDescendants = true) {})
                .tagged(tag)
                .heightIn(min = 60.dp)
                .padding(horizontal = RowReach, vertical = 8.dp),
            verticalArrangement = Arrangement.spacedBy(2.dp, Alignment.CenterVertically),
        ) {
            PropertyLabel(label)
            // One line of anything is as high: a masked value and a shown one don't move the row.
            Box(Modifier.heightIn(min = 24.dp), contentAlignment = Alignment.CenterStart) { value() }
        }
        trailing?.invoke(this)
    }
}

/** A row's label: 14, muted. */
@Composable
fun PropertyLabel(text: String) {
    Text(text, style = panelText(), color = MaterialTheme.colorScheme.onSurfaceVariant, maxLines = 1, overflow = TextOverflow.Ellipsis)
}

/** The size of a row's value, also for the values an app draws itself. */
val PropertyTextSize = 17.sp

/** A row's value in words: a link in the link colour, and for an empty one the muted "Set …" the app passes. */
@Composable
fun PropertyText(value: String, placeholder: String, link: Boolean = false) {
    if (value.isBlank()) {
        Text(
            placeholder,
            style = valueText(),
            color = MaterialTheme.colorScheme.onSurfaceVariant.copy(alpha = 0.7f),
            maxLines = 1,
            overflow = TextOverflow.Ellipsis,
        )
    } else {
        Text(value, style = valueText(), color = if (link) MaterialTheme.colorScheme.linkInk else MaterialTheme.colorScheme.onSurface)
    }
}

/**
 * One entry of the History tab, as the platform's audit timeline draws it: a
 * dot on a hairline that runs down to the next entry's, what happened (with a
 * muted [note] behind it) and when; [trailing] holds a button of its own.
 */
@Composable
fun RecordTimelineRow(
    title: String,
    detail: String,
    last: Boolean,
    tag: String,
    note: String? = null,
    trailing: (@Composable () -> Unit)? = null,
) {
    val muted = MaterialTheme.colorScheme.onSurfaceVariant
    val line = MaterialTheme.colorScheme.outlineVariant
    Row(
        Modifier
            .fillMaxWidth()
            .drawBehind {
                // The dot beside the first line; the line starts under it and ends just above the next dot.
                val center = 2.5.dp.toPx()
                if (!last) drawLine(line, Offset(center, 16.dp.toPx()), Offset(center, size.height + 4.dp.toPx()), 1.dp.toPx())
                drawCircle(muted.copy(alpha = 0.5f), radius = center, center = Offset(center, 10.dp.toPx()))
            }
            .padding(start = 21.dp, bottom = if (last) 0.dp else 20.dp),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(Tokens.Spacing.m),
    ) {
        Column(Modifier.weight(1f).semantics(mergeDescendants = true) {}.tagged(tag)) {
            Row(horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                Text(title, style = panelText(), color = MaterialTheme.colorScheme.onSurface, maxLines = 1)
                if (note != null) Text(note, style = panelText(), color = muted, maxLines = 1, overflow = TextOverflow.Ellipsis)
            }
            Text(detail, style = MaterialTheme.typography.bodySmall, color = muted, maxLines = 1, overflow = TextOverflow.Ellipsis)
        }
        trailing?.invoke()
    }
}
