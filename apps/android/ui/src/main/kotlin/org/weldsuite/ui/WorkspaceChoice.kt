package org.weldsuite.ui

import androidx.compose.animation.AnimatedVisibility
import androidx.compose.animation.core.FastOutSlowInEasing
import androidx.compose.animation.core.LinearOutSlowInEasing
import androidx.compose.animation.core.animateFloatAsState
import androidx.compose.animation.core.tween
import androidx.compose.animation.fadeIn
import androidx.compose.animation.fadeOut
import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.Canvas
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable as foundationClickable
import androidx.compose.foundation.interaction.MutableInteractionSource
import androidx.compose.foundation.interaction.collectIsPressedAsState
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.systemBarsPadding
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.selection.selectable as foundationSelectable
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Scaffold
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.Path
import androidx.compose.ui.graphics.StrokeCap
import androidx.compose.ui.graphics.StrokeJoin
import androidx.compose.ui.graphics.drawscope.Stroke
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.platform.LocalView
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import kotlinx.coroutines.launch
import org.weldsuite.core.AppEnvironment
import org.weldsuite.core.R
import org.weldsuite.core.auth.Person
import org.weldsuite.core.auth.WorkspaceRef

/**
 * The workspace choice after signing in, as `WorkspaceListView` on iOS: the
 * title and one plain row per workspace. A tap checks a row (another tap
 * unchecks it), and the pill at the bottom then continues into it. With nothing
 * checked the bottom says who is signed in above a bordered pill to sign out,
 * for someone on the wrong account. Test tags: `workspace-<name>`,
 * `workspace-continue`, `sign-out`.
 */
@Composable
internal fun WorkspaceChoice(env: AppEnvironment, person: Person, workspaces: List<WorkspaceRef>) {
    val scope = rememberCoroutineScope()
    var selection by rememberSaveable { mutableStateOf<String?>(null) }
    var signingOut by remember { mutableStateOf(false) }
    // The checked workspace, as long as the list still has it.
    val selected = workspaces.firstOrNull { it.id == selection }
    Column(
        Modifier.fillMaxSize().systemBarsPadding(),
        horizontalAlignment = Alignment.CenterHorizontally,
    ) {
        LazyColumn(
            modifier = Modifier.weight(1f).widthIn(max = 480.dp).fillMaxWidth(),
            contentPadding = PaddingValues(horizontal = Tokens.Spacing.xl),
        ) {
            item { ChoiceTitle() }
            items(workspaces, key = { it.id }) { workspace ->
                WorkspaceRow(
                    workspace = workspace,
                    selected = workspace.id == selection,
                    enabled = !signingOut,
                    onClick = { selection = if (workspace.id == selection) null else workspace.id },
                )
            }
        }
        ChoiceFooter(
            person = person,
            hasSelection = selected != null,
            signingOut = signingOut,
            onContinue = { selected?.let { env.chooseWorkspace(it.id) } },
            onSignOut = {
                signingOut = true
                scope.launch {
                    env.signOut()
                    signingOut = false
                }
            },
        )
    }
}

/**
 * The person's workspaces, to switch from an app's settings: the page after
 * signing in without its pills, the one they are in checked. A tap switches.
 */
@Composable
fun WorkspacePicker(workspaces: List<WorkspaceRef>, current: String?, onChoose: (String) -> Unit, modifier: Modifier = Modifier) {
    Scaffold(modifier = modifier) { padding ->
        Box(Modifier.padding(padding).fillMaxSize(), contentAlignment = Alignment.TopCenter) {
            LazyColumn(
                modifier = Modifier.widthIn(max = 480.dp).fillMaxSize(),
                contentPadding = PaddingValues(horizontal = Tokens.Spacing.xl),
            ) {
                item { ChoiceTitle() }
                items(workspaces, key = { it.id }) { workspace ->
                    WorkspaceRow(workspace, selected = workspace.id == current, enabled = true, onClick = { onChoose(workspace.id) })
                }
            }
        }
    }
}

@Composable
private fun ChoiceTitle() {
    Text(
        stringResource(R.string.core_workspace_choose),
        style = MaterialTheme.typography.headlineLarge.copy(
            fontSize = 31.sp,
            lineHeight = 38.sp,
            fontWeight = FontWeight.Bold,
            letterSpacing = (-0.5).sp,
        ),
        modifier = Modifier.padding(top = 48.dp, bottom = Tokens.Spacing.l).semantics { heading() },
    )
}

@Composable
private fun WorkspaceRow(workspace: WorkspaceRef, selected: Boolean, enabled: Boolean, onClick: () -> Unit) {
    val view = LocalView.current
    val press = remember { MutableInteractionSource() }
    val pressed by press.collectIsPressedAsState()
    val scale by animateFloatAsState(if (pressed) 0.98f else 1f, tween(150), label = "row-press")
    Row(
        modifier = Modifier
            .fillMaxWidth()
            // The row gives a little instead of showing a ripple.
            .foundationSelectable(selected = selected, interactionSource = press, indication = null, enabled = enabled) {
                Haptics.perform(view)
                onClick()
            }
            .graphicsLayer {
                scaleX = scale
                scaleY = scale
            }
            .padding(vertical = Tokens.Spacing.m)
            .tagged("workspace-${workspace.name}"),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(Tokens.Spacing.m),
    ) {
        Avatar(workspace.name, size = 36.dp)
        Text(
            workspace.name,
            style = MaterialTheme.typography.titleLarge.copy(fontWeight = FontWeight.Medium, letterSpacing = 0.sp),
            modifier = Modifier.weight(1f),
        )
        SelectedMark(selected)
    }
}

/** The mark on the chosen row: a filled circle with a check, which fades in almost at its full size. */
@Composable
private fun SelectedMark(isOn: Boolean) {
    val shown by animateFloatAsState(
        targetValue = if (isOn) 1f else 0f,
        animationSpec = tween(if (isOn) 200 else 140, easing = LinearOutSlowInEasing),
        label = "selected-mark",
    )
    val circle = MaterialTheme.colorScheme.onSurface
    val check = MaterialTheme.colorScheme.background
    Canvas(
        Modifier
            .size(24.dp)
            .graphicsLayer {
                alpha = shown
                scaleX = 0.92f + 0.08f * shown
                scaleY = 0.92f + 0.08f * shown
            },
    ) {
        drawCircle(circle)
        // Lucide's check, 11 by 7.5 in the middle.
        val width = 11.dp.toPx()
        val height = 7.5.dp.toPx()
        val left = (size.width - width) / 2
        val top = (size.height - height) / 2
        val path = Path().apply {
            moveTo(left, top + height * 6 / 11)
            lineTo(left + width * 5 / 16, top + height)
            lineTo(left + width, top)
        }
        drawPath(path, check, style = Stroke(width = 2.dp.toPx(), cap = StrokeCap.Round, join = StrokeJoin.Round))
    }
}

/** The two pills sit on the same spot, so one fades into the other in place; the old one goes a little ahead. */
private val swapIn = fadeIn(tween(260, delayMillis = 60, easing = FastOutSlowInEasing))
private val swapOut = fadeOut(tween(140, easing = LinearOutSlowInEasing))

@Composable
private fun ChoiceFooter(
    person: Person,
    hasSelection: Boolean,
    signingOut: Boolean,
    onContinue: () -> Unit,
    onSignOut: () -> Unit,
) {
    Box(
        Modifier
            .widthIn(max = 480.dp)
            .fillMaxWidth()
            .padding(horizontal = Tokens.Spacing.xl, vertical = Tokens.Spacing.m),
        contentAlignment = Alignment.BottomCenter,
    ) {
        AnimatedVisibility(visible = !hasSelection, enter = swapIn, exit = swapOut) {
            Column(horizontalAlignment = Alignment.CenterHorizontally, verticalArrangement = Arrangement.spacedBy(Tokens.Spacing.l)) {
                (person.email ?: person.name)?.let { who ->
                    Text(
                        stringResource(R.string.core_workspace_signed_in_as, who),
                        style = MaterialTheme.typography.bodyMedium,
                        color = MaterialTheme.colorScheme.onSurfaceVariant,
                        maxLines = 1,
                        overflow = TextOverflow.MiddleEllipsis,
                    )
                }
                ChoicePill(
                    text = stringResource(R.string.core_common_sign_out),
                    filled = false,
                    busy = signingOut,
                    tag = "sign-out",
                    onClick = onSignOut,
                )
            }
        }
        AnimatedVisibility(visible = hasSelection, enter = swapIn, exit = swapOut) {
            ChoicePill(
                text = stringResource(R.string.core_common_continue),
                filled = true,
                busy = false,
                tag = "workspace-continue",
                onClick = onContinue,
            )
        }
    }
}

/** A full-width pill, black (white when dark) or bordered; a little smaller and lighter while held. */
@Composable
private fun ChoicePill(text: String, filled: Boolean, busy: Boolean, tag: String, onClick: () -> Unit) {
    val press = remember { MutableInteractionSource() }
    val pressed by press.collectIsPressedAsState()
    val give by animateFloatAsState(if (pressed) 1f else 0f, tween(150), label = "pill-press")
    val foreground = MaterialTheme.colorScheme.onSurface
    val background = MaterialTheme.colorScheme.background
    val content: Color = if (filled) background else foreground
    val view = LocalView.current
    Box(
        Modifier
            .fillMaxWidth()
            .height(56.dp)
            .graphicsLayer {
                scaleX = 1f - 0.02f * give
                scaleY = 1f - 0.02f * give
                alpha = 1f - 0.15f * give
            }
            .clip(CircleShape)
            .background(if (filled) foreground else background)
            .then(if (filled) Modifier else Modifier.border(BorderStroke(1.dp, MaterialTheme.colorScheme.outlineVariant), CircleShape))
            .foundationClickable(interactionSource = press, indication = null, enabled = !busy, role = Role.Button) {
                Haptics.perform(view, HapticKind.ACTION)
                onClick()
            }
            .tagged(tag),
        contentAlignment = Alignment.Center,
    ) {
        if (busy) {
            CircularProgressIndicator(Modifier.size(20.dp), color = content, strokeWidth = 2.dp)
        } else {
            Text(text, style = MaterialTheme.typography.bodyLarge, fontWeight = FontWeight.SemiBold, color = content)
        }
    }
}
