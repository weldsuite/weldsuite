package org.weldsuite.ui

import androidx.annotation.DrawableRes
import androidx.compose.animation.core.animateFloatAsState
import androidx.compose.animation.core.tween
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.interaction.MutableInteractionSource
import androidx.compose.foundation.interaction.collectIsFocusedAsState
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.RowScope
import androidx.compose.foundation.layout.WindowInsets
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.ime
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.relocation.BringIntoViewRequester
import androidx.compose.foundation.relocation.bringIntoViewRequester
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.BasicTextField
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.material3.Icon
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.runtime.snapshotFlow
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.alpha
import androidx.compose.ui.draw.clip
import androidx.compose.ui.draw.drawBehind
import androidx.compose.ui.focus.FocusRequester
import androidx.compose.ui.focus.focusRequester
import androidx.compose.ui.focus.onFocusChanged
import androidx.compose.ui.geometry.CornerRadius
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.PathEffect
import androidx.compose.ui.graphics.SolidColor
import androidx.compose.ui.graphics.drawscope.Stroke
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.res.painterResource
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.clearAndSetSemantics
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.VisualTransformation
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import kotlinx.coroutines.flow.collectLatest

// The form of a page that adds or edits a record, `FormField.swift` in the iOS
// apps' WeldUI: outlined boxes with the field's name inside, under headings,
// and dashed rows for what can be added.

/** Every one-line box is as high, empty or filled, so typing moves nothing. */
val FormBoxHeight = 60.dp
private val Inset = 16.dp
private val Shape = RoundedCornerShape(Tokens.Radius.xlarge)

@Composable
private fun lineColor(): Color = MaterialTheme.colorScheme.onSurfaceVariant.copy(alpha = 0.5f)

@Composable
private fun formText(): TextStyle =
    MaterialTheme.typography.bodyLarge.copy(fontSize = 17.sp, lineHeight = 24.sp, color = MaterialTheme.colorScheme.onSurface)

/**
 * The outlined box around one thing that is typed or picked, darker while it
 * is typed in and red with an [error]. The error stands in the [hint]'s place.
 */
@Composable
fun FormBox(
    modifier: Modifier = Modifier,
    focused: Boolean = false,
    hint: String? = null,
    error: String? = null,
    onClick: (() -> Unit)? = null,
    content: @Composable RowScope.() -> Unit,
) {
    val colors = MaterialTheme.colorScheme
    val danger = Tokens.Status.danger.current()
    var holdsFocus by remember { mutableStateOf(false) }
    val line = if (error != null) danger else if (focused || holdsFocus) colors.onSurface else lineColor()
    // The keyboard leaves the whole box in view, not only the line that is typed.
    val view = remember { BringIntoViewRequester() }
    val keyboard = WindowInsets.ime
    val density = LocalDensity.current
    LaunchedEffect(holdsFocus) {
        if (holdsFocus) snapshotFlow { keyboard.getBottom(density) }.collectLatest { view.bringIntoView() }
    }
    Column(modifier.fillMaxWidth(), verticalArrangement = Arrangement.spacedBy(Tokens.Spacing.s)) {
        Row(
            Modifier
                .fillMaxWidth()
                .bringIntoViewRequester(view)
                .onFocusChanged { holdsFocus = it.hasFocus }
                .clip(Shape)
                .background(Tokens.Palette.secondary.current())
                .border(1.5.dp, line, Shape)
                .then(if (onClick == null) Modifier else Modifier.clickable(role = Role.Button, onClick = onClick))
                .heightIn(min = FormBoxHeight),
            content = content,
        )
        val note = error ?: hint
        if (note != null) {
            val tint = if (error != null) danger else colors.onSurfaceVariant
            Row(Modifier.padding(horizontal = Inset), horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                Icon(painterResource(R.drawable.lucide_info), null, Modifier.padding(top = 2.dp).size(14.dp), tint = tint)
                Text(note, style = MaterialTheme.typography.bodyMedium.copy(fontSize = 13.sp, lineHeight = 18.sp), color = tint)
            }
        }
    }
}

/** The small name at the top of a box that holds something. */
@Composable
fun FormLabel(text: String, modifier: Modifier = Modifier) {
    Text(
        text,
        modifier,
        style = MaterialTheme.typography.bodyMedium.copy(fontSize = 13.sp, lineHeight = 18.sp),
        color = MaterialTheme.colorScheme.onSurfaceVariant,
        maxLines = 1,
        overflow = TextOverflow.Ellipsis,
    )
}

/**
 * A box that is typed in. Empty, its [label] fills it; typed in or filled, the
 * label stands small above the value. A tap anywhere in the box starts typing.
 * [required] puts a star behind the label, [startsFocused] is for a field that
 * was just added. [leading] is a mark before the text, [note] stands behind
 * the small label (a password's strength), [heading] in its place where the
 * name is typed too, and [trailing] holds buttons (show).
 */
@Composable
fun FormField(
    label: String,
    value: String,
    onValueChange: (String) -> Unit,
    tag: String,
    modifier: Modifier = Modifier,
    required: Boolean = false,
    placeholder: String = "",
    hint: String? = null,
    error: String? = null,
    singleLine: Boolean = true,
    minLines: Int = 1,
    monospace: Boolean = false,
    visualTransformation: VisualTransformation = VisualTransformation.None,
    keyboardOptions: KeyboardOptions = KeyboardOptions.Default,
    focus: FocusRequester = remember { FocusRequester() },
    startsFocused: Boolean = false,
    leading: (@Composable () -> Unit)? = null,
    note: (@Composable () -> Unit)? = null,
    heading: (@Composable () -> Unit)? = null,
    trailing: (@Composable RowScope.() -> Unit)? = null,
) {
    val interaction = remember { MutableInteractionSource() }
    val focused by interaction.collectIsFocusedAsState()
    val raised = focused || value.isNotEmpty() || heading != null
    val small by animateFloatAsState(if (raised) 1f else 0f, tween(150), label = "label")
    val style = formText()
    val shownLabel = if (required) "$label*" else label
    // A box of several lines has its label where the text starts.
    val tall = !singleLine && minLines > 1
    if (startsFocused) LaunchedEffect(Unit) { focus.requestFocus() }

    FormBox(modifier, focused = focused, hint = hint, error = error) {
        if (leading != null) Box(Modifier.height(FormBoxHeight).padding(start = Tokens.Spacing.m), Alignment.Center) { leading() }
        Box(
            Modifier.weight(1f).silentClickable { focus.requestFocus() }.heightIn(min = FormBoxHeight),
            contentAlignment = if (tall) Alignment.TopStart else Alignment.CenterStart,
        ) {
            Column(Modifier.fillMaxWidth().padding(horizontal = Inset, vertical = Tokens.Spacing.s), Arrangement.spacedBy(2.dp)) {
                if (heading != null) {
                    heading()
                } else {
                    Row(
                        Modifier.alpha(small),
                        verticalAlignment = Alignment.CenterVertically,
                        horizontalArrangement = Arrangement.spacedBy(Tokens.Spacing.s),
                    ) {
                        // The field is called by its name already.
                        FormLabel(shownLabel, Modifier.clearAndSetSemantics {})
                        if (value.isNotEmpty()) note?.invoke()
                    }
                }
                BasicTextField(
                    value = value,
                    onValueChange = onValueChange,
                    modifier = Modifier.fillMaxWidth().focusRequester(focus).semantics { contentDescription = label }.tagged(tag),
                    textStyle = if (monospace) style.copy(fontFamily = FontFamily.Monospace, fontWeight = FontWeight.Medium) else style,
                    singleLine = singleLine,
                    minLines = if (singleLine) 1 else minLines,
                    visualTransformation = visualTransformation,
                    keyboardOptions = keyboardOptions,
                    interactionSource = interaction,
                    cursorBrush = SolidColor(MaterialTheme.colorScheme.onSurface),
                    decorationBox = { inner ->
                        Box {
                            if (value.isEmpty() && raised) {
                                Text(
                                    placeholder,
                                    style = style,
                                    color = MaterialTheme.colorScheme.onSurfaceVariant.copy(alpha = 0.7f),
                                    maxLines = 1,
                                    overflow = TextOverflow.Ellipsis,
                                )
                            }
                            inner()
                        }
                    },
                )
            }
            if (small < 1f) {
                Text(
                    shownLabel,
                    Modifier.padding(horizontal = Inset).padding(top = if (tall) 18.dp else 0.dp).alpha(1f - small).clearAndSetSemantics {},
                    style = style,
                    color = MaterialTheme.colorScheme.onSurfaceVariant,
                    maxLines = 1,
                    overflow = TextOverflow.Ellipsis,
                )
            }
        }
        if (trailing != null) {
            Row(Modifier.height(FormBoxHeight).padding(end = Tokens.Spacing.s), verticalAlignment = Alignment.CenterVertically, content = trailing)
        }
    }
}

/** An icon button at the end of a box. */
@Composable
fun FormIconButton(@DrawableRes icon: Int, label: String, onClick: () -> Unit, modifier: Modifier = Modifier) {
    IconButton(onClick = onClick, modifier = modifier.size(44.dp)) {
        Icon(painterResource(icon), contentDescription = label, tint = MaterialTheme.colorScheme.onSurface, modifier = Modifier.size(22.dp))
    }
}

/** The name over a group of boxes. */
@Composable
fun FormHeading(title: String) {
    Text(
        title,
        Modifier.padding(top = Tokens.Spacing.m).semantics { heading() },
        style = MaterialTheme.typography.titleMedium.copy(fontSize = 17.sp, lineHeight = 24.sp, fontWeight = FontWeight.SemiBold),
        color = MaterialTheme.colorScheme.onSurface,
    )
}

/** The dashed box that adds something to the form. */
@Composable
fun FormAddButton(title: String, tag: String, onClick: () -> Unit) {
    val line = lineColor()
    Row(
        Modifier
            .fillMaxWidth()
            .clip(Shape)
            .clickable(role = Role.Button, onClick = onClick)
            .drawBehind {
                val width = 1.2.dp.toPx()
                drawRoundRect(
                    line,
                    topLeft = Offset(width / 2, width / 2),
                    size = Size(size.width - width, size.height - width),
                    cornerRadius = CornerRadius(Tokens.Radius.xlarge.toPx() - width / 2),
                    style = Stroke(width, pathEffect = PathEffect.dashPathEffect(floatArrayOf(6.dp.toPx(), 5.dp.toPx()))),
                )
            }
            .heightIn(min = FormBoxHeight)
            .padding(horizontal = Inset)
            .tagged(tag),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(14.dp),
    ) {
        Icon(painterResource(R.drawable.lucide_plus), contentDescription = null, modifier = Modifier.size(22.dp))
        Text(title, style = formText().copy(fontSize = 16.sp, fontWeight = FontWeight.Medium))
    }
}

/** A button over the form's whole width that belongs to the box above it. */
@Composable
fun FormButton(title: String, tag: String, onClick: () -> Unit) {
    val shape = RoundedCornerShape(12.dp)
    Box(
        Modifier
            .fillMaxWidth()
            .clip(shape)
            .background(Tokens.Palette.secondary.current())
            .border(1.dp, Tokens.Palette.input.current(), shape)
            .clickable(role = Role.Button, onClick = onClick)
            .heightIn(min = 46.dp)
            .padding(horizontal = Inset)
            .tagged(tag),
        contentAlignment = Alignment.Center,
    ) {
        Text(title, style = formText().copy(fontSize = 15.sp, lineHeight = 20.sp, fontWeight = FontWeight.SemiBold))
    }
}
