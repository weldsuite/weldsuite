package org.weldsuite.ui

import androidx.compose.foundation.interaction.MutableInteractionSource
import androidx.compose.foundation.isSystemInDarkTheme
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.text.KeyboardActions
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.material3.ColorScheme
import androidx.compose.material3.DatePickerColors
import androidx.compose.material3.DatePickerDefaults
import androidx.compose.material3.DatePickerState
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.LocalTextStyle
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedTextFieldDefaults
import androidx.compose.material3.ProgressIndicatorDefaults
import androidx.compose.material3.TextFieldColors
import androidx.compose.material3.TextFieldDefaults
import androidx.compose.runtime.Composable
import androidx.compose.runtime.ReadOnlyComposable
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.Shape
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.input.TextFieldValue
import androidx.compose.ui.text.input.VisualTransformation
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import androidx.compose.material3.CircularProgressIndicator as MaterialCircularProgressIndicator
import androidx.compose.material3.DatePicker as MaterialDatePicker
import androidx.compose.material3.OutlinedTextField as MaterialOutlinedTextField
import androidx.compose.material3.TextField as MaterialTextField

// In dark mode the platform's primary is a blue that only fills buttons,
// switches and selected dates, and colours links. Material also uses primary
// for text, icons and spinners; these put those in the foreground. In light
// mode primary is near black, so every one of them looks as Material's does.

@Composable
@ReadOnlyComposable
private fun drawsDark(): Boolean = LocalWeldDark.current ?: isSystemInDarkTheme()

/** Text and icons that would be primary: white when dark. */
val ColorScheme.ink: Color
    @Composable @ReadOnlyComposable get() = if (drawsDark()) onSurface else primary

/** A section heading: muted when dark. */
val ColorScheme.headingInk: Color
    @Composable @ReadOnlyComposable get() = if (drawsDark()) onSurfaceVariant else primary

/** A link, or a value that opens something: the platform's link blue when dark. */
val ColorScheme.linkInk: Color
    @Composable @ReadOnlyComposable get() = if (drawsDark()) Tokens.Palette.link.dark else primary

/** The border of the field being typed in: the platform's focus ring when dark. */
@Composable
@ReadOnlyComposable
private fun focusLine(): Color = if (drawsDark()) Tokens.Palette.ring.dark else MaterialTheme.colorScheme.primary

@Composable
fun outlinedFieldColors(): TextFieldColors = OutlinedTextFieldDefaults.colors(
    focusedBorderColor = focusLine(),
    focusedLabelColor = MaterialTheme.colorScheme.ink,
    cursorColor = MaterialTheme.colorScheme.ink,
)

@Composable
fun filledFieldColors(): TextFieldColors = TextFieldDefaults.colors(
    focusedIndicatorColor = focusLine(),
    focusedLabelColor = MaterialTheme.colorScheme.ink,
    cursorColor = MaterialTheme.colorScheme.ink,
)

@Composable
fun OutlinedTextField(
    value: String,
    onValueChange: (String) -> Unit,
    modifier: Modifier = Modifier,
    enabled: Boolean = true,
    readOnly: Boolean = false,
    textStyle: TextStyle = LocalTextStyle.current,
    label: @Composable (() -> Unit)? = null,
    placeholder: @Composable (() -> Unit)? = null,
    leadingIcon: @Composable (() -> Unit)? = null,
    trailingIcon: @Composable (() -> Unit)? = null,
    prefix: @Composable (() -> Unit)? = null,
    suffix: @Composable (() -> Unit)? = null,
    supportingText: @Composable (() -> Unit)? = null,
    isError: Boolean = false,
    visualTransformation: VisualTransformation = VisualTransformation.None,
    keyboardOptions: KeyboardOptions = KeyboardOptions.Default,
    keyboardActions: KeyboardActions = KeyboardActions.Default,
    singleLine: Boolean = false,
    maxLines: Int = if (singleLine) 1 else Int.MAX_VALUE,
    minLines: Int = 1,
    interactionSource: MutableInteractionSource? = null,
    shape: Shape = OutlinedTextFieldDefaults.shape,
    colors: TextFieldColors = outlinedFieldColors(),
) = MaterialOutlinedTextField(
    value, onValueChange, modifier, enabled, readOnly, textStyle, label, placeholder, leadingIcon, trailingIcon, prefix, suffix,
    supportingText, isError, visualTransformation, keyboardOptions, keyboardActions, singleLine, maxLines, minLines,
    interactionSource, shape, colors,
)

@Composable
fun OutlinedTextField(
    value: TextFieldValue,
    onValueChange: (TextFieldValue) -> Unit,
    modifier: Modifier = Modifier,
    enabled: Boolean = true,
    readOnly: Boolean = false,
    textStyle: TextStyle = LocalTextStyle.current,
    label: @Composable (() -> Unit)? = null,
    placeholder: @Composable (() -> Unit)? = null,
    leadingIcon: @Composable (() -> Unit)? = null,
    trailingIcon: @Composable (() -> Unit)? = null,
    prefix: @Composable (() -> Unit)? = null,
    suffix: @Composable (() -> Unit)? = null,
    supportingText: @Composable (() -> Unit)? = null,
    isError: Boolean = false,
    visualTransformation: VisualTransformation = VisualTransformation.None,
    keyboardOptions: KeyboardOptions = KeyboardOptions.Default,
    keyboardActions: KeyboardActions = KeyboardActions.Default,
    singleLine: Boolean = false,
    maxLines: Int = if (singleLine) 1 else Int.MAX_VALUE,
    minLines: Int = 1,
    interactionSource: MutableInteractionSource? = null,
    shape: Shape = OutlinedTextFieldDefaults.shape,
    colors: TextFieldColors = outlinedFieldColors(),
) = MaterialOutlinedTextField(
    value, onValueChange, modifier, enabled, readOnly, textStyle, label, placeholder, leadingIcon, trailingIcon, prefix, suffix,
    supportingText, isError, visualTransformation, keyboardOptions, keyboardActions, singleLine, maxLines, minLines,
    interactionSource, shape, colors,
)

@Composable
fun TextField(
    value: String,
    onValueChange: (String) -> Unit,
    modifier: Modifier = Modifier,
    enabled: Boolean = true,
    readOnly: Boolean = false,
    textStyle: TextStyle = LocalTextStyle.current,
    label: @Composable (() -> Unit)? = null,
    placeholder: @Composable (() -> Unit)? = null,
    leadingIcon: @Composable (() -> Unit)? = null,
    trailingIcon: @Composable (() -> Unit)? = null,
    prefix: @Composable (() -> Unit)? = null,
    suffix: @Composable (() -> Unit)? = null,
    supportingText: @Composable (() -> Unit)? = null,
    isError: Boolean = false,
    visualTransformation: VisualTransformation = VisualTransformation.None,
    keyboardOptions: KeyboardOptions = KeyboardOptions.Default,
    keyboardActions: KeyboardActions = KeyboardActions.Default,
    singleLine: Boolean = false,
    maxLines: Int = if (singleLine) 1 else Int.MAX_VALUE,
    minLines: Int = 1,
    interactionSource: MutableInteractionSource? = null,
    shape: Shape = TextFieldDefaults.shape,
    colors: TextFieldColors = filledFieldColors(),
) = MaterialTextField(
    value, onValueChange, modifier, enabled, readOnly, textStyle, label, placeholder, leadingIcon, trailingIcon, prefix, suffix,
    supportingText, isError, visualTransformation, keyboardOptions, keyboardActions, singleLine, maxLines, minLines,
    interactionSource, shape, colors,
)

@Composable
fun CircularProgressIndicator(
    modifier: Modifier = Modifier,
    color: Color = MaterialTheme.colorScheme.ink,
    strokeWidth: Dp = ProgressIndicatorDefaults.CircularStrokeWidth,
) = MaterialCircularProgressIndicator(modifier = modifier, color = color, strokeWidth = strokeWidth)

/** A spinner that fills as far as [progress] says. */
@Composable
fun CircularProgressIndicator(
    progress: () -> Float,
    modifier: Modifier = Modifier,
    color: Color = MaterialTheme.colorScheme.ink,
    strokeWidth: Dp = ProgressIndicatorDefaults.CircularStrokeWidth,
) = MaterialCircularProgressIndicator(progress = progress, modifier = modifier, color = color, strokeWidth = strokeWidth)

/** The date picker with today marked in [ink]; the picked date stays primary. */
@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun DatePicker(
    state: DatePickerState,
    modifier: Modifier = Modifier,
    title: (@Composable () -> Unit)? = {
        DatePickerDefaults.DatePickerTitle(
            displayMode = state.displayMode,
            modifier = Modifier.padding(PaddingValues(start = 24.dp, end = 12.dp, top = 16.dp)),
        )
    },
    colors: DatePickerColors = DatePickerDefaults.colors(
        todayContentColor = MaterialTheme.colorScheme.ink,
        todayDateBorderColor = MaterialTheme.colorScheme.ink,
    ),
) = MaterialDatePicker(state = state, modifier = modifier, title = title, colors = colors)
