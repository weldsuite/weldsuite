package com.weldsuite.weldpass.ui

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.BoxWithConstraints
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.WindowInsets
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.Icon
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.ModalBottomSheet
import androidx.compose.material3.Scaffold
import androidx.compose.material3.Slider
import androidx.compose.material3.SliderDefaults
import androidx.compose.material3.SwitchDefaults
import androidx.compose.material3.Text
import androidx.compose.material3.rememberModalBottomSheetState
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.ExperimentalComposeUiApi
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.res.painterResource
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.LiveRegionMode
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.clearAndSetSemantics
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.liveRegion
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.semantics.testTagsAsResourceId
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.LifecycleEventObserver
import androidx.lifecycle.compose.LocalLifecycleOwner
import com.weldsuite.weldpass.NewItem
import com.weldsuite.weldpass.PassForms
import com.weldsuite.weldpass.R
import com.weldsuite.weldpass.SensitiveClipboard
import com.weldsuite.weldpass.Strength
import kotlin.math.roundToInt
import kotlinx.coroutines.delay
import org.weldsuite.ui.Button
import org.weldsuite.ui.IconButton
import org.weldsuite.ui.Switch
import org.weldsuite.ui.Tokens
import org.weldsuite.ui.tagged
import org.weldsuite.ui.toggleable

private const val MIN_LENGTH = 8
private const val MAX_LENGTH = 64

/** The generator's choices, as the platform's (`GeneratePasswordOptions`). */
data class GeneratorOptions(
    val length: Int = 20,
    val uppercase: Boolean = true,
    val digits: Boolean = true,
    val symbols: Boolean = true,
) {
    fun generate(): String = PassForms.generatePassword(length, uppercase, digits, symbols)
}

/**
 * The password generator tab, on the phone's SecureRandom: the password alone
 * in the middle, the settings in one card below it, and "Copy password" above
 * the tabs. Nothing here is stored or sent; a copy is cleared from the
 * clipboard after 30 seconds, and the password on screen is replaced when the
 * app goes to the background.
 */
@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun GeneratorScreen(header: HeaderActions, add: (NewItem) -> Unit) {
    var options by remember { mutableStateOf(GeneratorOptions()) }
    var password by remember { mutableStateOf(options.generate()) }

    val lifecycle = LocalLifecycleOwner.current.lifecycle
    DisposableEffect(lifecycle) {
        val observer = LifecycleEventObserver { _, event ->
            if (event == Lifecycle.Event.ON_STOP) password = options.generate()
        }
        lifecycle.addObserver(observer)
        onDispose { lifecycle.removeObserver(observer) }
    }

    Scaffold(
        // Adding is in the header here: a floating button would cover "Copy password".
        topBar = {
            TabHeader(header) {
                AddItemMenu(add) { open ->
                    BarButton(R.drawable.lucide_plus, stringResource(R.string.weldpass_items_add), "add-item", open)
                }
            }
        },
        contentWindowInsets = WindowInsets(0, 0, 0, 0),
    ) { padding ->
        BoxWithConstraints(Modifier.padding(padding).fillMaxSize(), contentAlignment = Alignment.TopCenter) {
            Column(
                Modifier
                    .verticalScroll(rememberScrollState())
                    .heightIn(min = maxHeight)
                    .widthIn(max = 520.dp)
                    .fillMaxWidth()
                    .padding(horizontal = 20.dp),
                horizontalAlignment = Alignment.CenterHorizontally,
                verticalArrangement = Arrangement.SpaceBetween,
            ) {
                Spacer(Modifier.height(Tokens.Spacing.xl))
                Column(horizontalAlignment = Alignment.CenterHorizontally, verticalArrangement = Arrangement.spacedBy(22.dp)) {
                    PasswordGrid(password)
                    StrengthLabel(password)
                }
                Column(Modifier.padding(top = Tokens.Spacing.xl, bottom = 20.dp), verticalArrangement = Arrangement.spacedBy(18.dp)) {
                    GeneratorCard(options) { next ->
                        options = next
                        password = next.generate()
                    }
                    Row(horizontalArrangement = Arrangement.spacedBy(10.dp), verticalAlignment = Alignment.CenterVertically) {
                        RegenerateButton { password = options.generate() }
                        CopyPasswordButton(password, Modifier.weight(1f))
                    }
                }
            }
        }
    }
}

/**
 * How a password of some length is set: characters in a row and in a group,
 * the type size, and the room for a character, between groups and between
 * rows, in dp. The longest still fits a small phone.
 */
data class PasswordLayout(val row: Int, val group: Int, val size: Float, val cell: Float, val gap: Float, val line: Float) {
    /** A new group starts here, not at the start of a row. */
    fun startsGroup(index: Int) = index % row != 0 && index % row % group == 0

    companion object {
        fun of(length: Int) = when {
            length <= 12 -> PasswordLayout(row = 12, group = 4, size = 36f, cell = 23f, gap = 14f, line = 10f)
            length <= 20 -> PasswordLayout(row = 10, group = 5, size = 38f, cell = 25f, gap = 20f, line = 10f)
            length <= 36 -> PasswordLayout(row = 12, group = 4, size = 30f, cell = 20f, gap = 17f, line = 9f)
            else -> PasswordLayout(row = 16, group = 4, size = 23f, cell = 15.5f, gap = 14f, line = 8f)
        }
    }
}

/**
 * The password in large type, in groups that are easy to read out or type
 * over, with digits in blue and symbols in amber.
 */
@Composable
private fun PasswordGrid(password: String) {
    val layout = PasswordLayout.of(password.length)
    val letter = MaterialTheme.colorScheme.onSurface
    val digit = PassColors.digit.current()
    val symbol = PassColors.symbol.current()
    // The cells have a fixed width, so the type does not follow the text size: it is large as it is.
    val size = with(LocalDensity.current) { layout.size.dp.toSp() }
    val height = with(LocalDensity.current) { (layout.size * 1.2f).dp.toSp() }
    Column(
        Modifier.tagged("generated-password").clearAndSetSemantics { contentDescription = password.toList().joinToString(" ") },
        verticalArrangement = Arrangement.spacedBy(layout.line.dp),
    ) {
        password.chunked(layout.row).forEach { row ->
            Row {
                row.forEachIndexed { index, character ->
                    if (layout.startsGroup(index)) Spacer(Modifier.width(layout.gap.dp))
                    Text(
                        "$character",
                        color = when {
                            character.isDigit() -> digit
                            character.isLetter() -> letter
                            else -> symbol
                        },
                        fontFamily = FontFamily.Monospace,
                        fontWeight = FontWeight.Medium,
                        fontSize = size,
                        lineHeight = height,
                        textAlign = TextAlign.Center,
                        maxLines = 1,
                        softWrap = false,
                        overflow = TextOverflow.Visible,
                        modifier = Modifier.width(layout.cell.dp),
                    )
                }
            }
        }
    }
}

/** How strong the password is, in a word of [size] sp with a shield or a warning before it. */
@Composable
fun StrengthLabel(password: String, size: Int = 15) {
    val (icon, color, label) = when (PassForms.strength(password)) {
        Strength.WEAK -> Triple(R.drawable.lucide_triangle_alert, PassColors.weakText, R.string.weldpass_strength_weak)
        Strength.FAIR -> Triple(R.drawable.lucide_triangle_alert, PassColors.fairText, R.string.weldpass_strength_fair)
        Strength.STRONG -> Triple(R.drawable.lucide_shield_check, PassColors.strongText, R.string.weldpass_strength_strong)
    }
    Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy((size * 0.4f).dp)) {
        Icon(painterResource(icon), null, Modifier.size((size + 1).dp), tint = color.current())
        Text(stringResource(label), color = color.current(), fontSize = size.sp, lineHeight = 20.sp, fontWeight = FontWeight.SemiBold)
    }
}

/**
 * The generator's settings in one card: the length over a slider, and a
 * switch for each kind of character.
 */
@Composable
private fun GeneratorCard(options: GeneratorOptions, onChange: (GeneratorOptions) -> Unit) {
    Column(
        Modifier
            .fillMaxWidth()
            .background(Tokens.Palette.muted.current(), RoundedCornerShape(26.dp))
            .padding(horizontal = 18.dp),
    ) {
        Column(Modifier.padding(top = 15.dp, bottom = 4.dp)) {
            Row(Modifier.fillMaxWidth().clearAndSetSemantics {}, horizontalArrangement = Arrangement.SpaceBetween) {
                SettingLabel(stringResource(R.string.weldpass_generator_length_label))
                SettingLabel("${options.length}", FontWeight.SemiBold)
            }
            LengthSlider(options, onChange)
        }
        SwitchRow(R.string.weldpass_generator_uppercase, options.uppercase) { onChange(options.copy(uppercase = it)) }
        SwitchRow(R.string.weldpass_generator_digits, options.digits) { onChange(options.copy(digits = it)) }
        SwitchRow(R.string.weldpass_generator_symbols, options.symbols) { onChange(options.copy(symbols = it)) }
    }
}

@Composable
private fun SettingLabel(text: String, weight: FontWeight = FontWeight.Medium, modifier: Modifier = Modifier) {
    Text(text, modifier, color = MaterialTheme.colorScheme.onSurface, fontSize = 16.sp, fontWeight = weight)
}

@Composable
private fun SwitchRow(label: Int, checked: Boolean, onChange: (Boolean) -> Unit) {
    RowDivider()
    Row(
        Modifier.fillMaxWidth().toggleable(value = checked, role = Role.Switch, onValueChange = onChange).heightIn(min = 56.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        SettingLabel(stringResource(label), modifier = Modifier.weight(1f))
        Switch(
            checked = checked,
            onCheckedChange = null,
            // Off, the usual grey track is lost on the card's grey.
            colors = SwitchDefaults.colors(
                uncheckedThumbColor = Color.White,
                uncheckedTrackColor = MaterialTheme.colorScheme.onSurface.copy(alpha = 0.2f),
                uncheckedBorderColor = Color.Transparent,
            ),
        )
    }
}

@Composable
private fun LengthSlider(options: GeneratorOptions, onChange: (GeneratorOptions) -> Unit) {
    val label = stringResource(R.string.weldpass_generator_length, options.length)
    Slider(
        value = options.length.toFloat(),
        onValueChange = { value ->
            val length = value.roundToInt().coerceIn(MIN_LENGTH, MAX_LENGTH)
            if (length != options.length) onChange(options.copy(length = length))
        },
        valueRange = MIN_LENGTH.toFloat()..MAX_LENGTH.toFloat(),
        modifier = Modifier.semantics { contentDescription = label }.tagged("generator-length"),
        // The rest of the track, which is the card's own grey otherwise.
        colors = SliderDefaults.colors(inactiveTrackColor = MaterialTheme.colorScheme.onSurface.copy(alpha = 0.12f)),
    )
}

/** "Generate another", in a round button beside "Copy password". */
@Composable
private fun RegenerateButton(onClick: () -> Unit) {
    IconButton(
        onClick,
        Modifier.size(54.dp).background(Tokens.Palette.muted.current(), CircleShape).tagged("regenerate"),
    ) {
        Icon(painterResource(R.drawable.lucide_refresh_cw), stringResource(R.string.weldpass_generator_regenerate), Modifier.size(21.dp))
    }
}

/** "Copy password", which says "Copied" for a moment. It has no message at the bottom: that would cover the button. */
@Composable
private fun CopyPasswordButton(password: String, modifier: Modifier = Modifier) {
    val context = LocalContext.current
    var copied by remember(password) { mutableStateOf(false) }
    LaunchedEffect(copied) {
        if (copied) {
            delay(1_600)
            copied = false
        }
    }
    val said = stringResource(R.string.weldpass_item_copied_secret, stringResource(R.string.weldpass_item_password))
    Button(
        onClick = {
            SensitiveClipboard.copySecret(context, password)
            copied = true
        },
        modifier = modifier.height(54.dp).tagged("copy-generated"),
        shape = CircleShape,
    ) {
        Icon(painterResource(if (copied) R.drawable.lucide_check else R.drawable.lucide_copy), null, Modifier.size(18.dp))
        Text(
            stringResource(if (copied) R.string.weldpass_generator_copied else R.string.weldpass_generator_copy),
            modifier = Modifier
                .padding(start = 9.dp)
                .semantics {
                    liveRegion = LiveRegionMode.Polite
                    if (copied) contentDescription = said
                },
            fontSize = 16.sp,
            fontWeight = FontWeight.SemiBold,
            maxLines = 1,
            overflow = TextOverflow.Ellipsis,
        )
    }
}

/**
 * The generator over the item form: the tab's own parts in a sheet, with "Use
 * this password" in place of the copy.
 */
@OptIn(ExperimentalMaterial3Api::class, ExperimentalComposeUiApi::class)
@Composable
fun GeneratorSheet(onDismiss: () -> Unit, onUse: (String) -> Unit) {
    var options by remember { mutableStateOf(GeneratorOptions()) }
    var password by remember { mutableStateOf(options.generate()) }
    ModalBottomSheet(
        onDismissRequest = onDismiss,
        sheetState = rememberModalBottomSheetState(skipPartiallyExpanded = true),
        containerColor = MaterialTheme.colorScheme.background,
        // A window of its own: it doesn't inherit `testTagsAsResourceId` from SessionGate.
        modifier = Modifier.semantics { testTagsAsResourceId = true },
    ) {
        Column(
            Modifier.fillMaxWidth().verticalScroll(rememberScrollState()).padding(horizontal = 20.dp).padding(bottom = 20.dp),
            horizontalAlignment = Alignment.CenterHorizontally,
        ) {
            // Room for the longest: the card stays put while the length changes.
            Box(Modifier.height(150.dp), contentAlignment = Alignment.Center) { PasswordGrid(password) }
            Box(Modifier.padding(top = 14.dp, bottom = 26.dp)) { StrengthLabel(password) }
            GeneratorCard(options) { next ->
                options = next
                password = next.generate()
            }
            Row(Modifier.padding(top = 18.dp), horizontalArrangement = Arrangement.spacedBy(10.dp), verticalAlignment = Alignment.CenterVertically) {
                RegenerateButton { password = options.generate() }
                Button(
                    onClick = {
                        onUse(password)
                        onDismiss()
                    },
                    modifier = Modifier.weight(1f).height(54.dp).tagged("use-generated"),
                    shape = CircleShape,
                ) {
                    Icon(painterResource(R.drawable.lucide_check), null, Modifier.size(18.dp))
                    Text(
                        stringResource(R.string.weldpass_generator_use),
                        modifier = Modifier.padding(start = 9.dp),
                        fontSize = 16.sp,
                        fontWeight = FontWeight.SemiBold,
                        maxLines = 1,
                        overflow = TextOverflow.Ellipsis,
                    )
                }
            }
        }
    }
}
