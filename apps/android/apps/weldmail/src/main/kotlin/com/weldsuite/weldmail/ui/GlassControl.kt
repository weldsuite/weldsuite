package com.weldsuite.weldmail.ui

import androidx.compose.ui.unit.dp
import org.weldsuite.ui.Tokens

/**
 * One height for WeldMail's floating controls: the composer's tool pills, the
 * same as the top bar's 48dp icon buttons. (iOS uses 44pt, the height it gives
 * its header's glass buttons.)
 */
internal val GlassControlSize = 48.dp

/** The inbox's compose button: the one large floating action, a size up. */
internal val ComposeButtonSize = 56.dp

/** A button inside a tool pill: the pill's height less its padding. */
internal val GlassControlInner = GlassControlSize - Tokens.Spacing.xs * 2
