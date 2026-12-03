package com.weldsuite.weldmeet.ui

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.semantics.testTagsAsResourceId
import androidx.compose.ui.unit.dp
import com.weldsuite.weldmeet.ChatMessage
import java.time.ZoneId
import org.weldsuite.ui.Avatar
import org.weldsuite.ui.Tokens
import org.weldsuite.ui.tagged

/** A message in the meeting chat: who, when, what. [mine] sits on the right, without a name. */
@Composable
fun ChatBubble(message: ChatMessage, mine: Boolean) {
    Row(
        Modifier.fillMaxWidth().padding(horizontal = Tokens.Spacing.l, vertical = Tokens.Spacing.xs).tagged("chat-message"),
        horizontalArrangement = if (mine) Arrangement.End else Arrangement.Start,
        verticalAlignment = Alignment.Top,
    ) {
        if (!mine) {
            Avatar(message.authorName, message.authorAvatar, size = 28.dp)
        }
        Column(
            Modifier
                .padding(start = if (mine) 0.dp else Tokens.Spacing.s)
                .widthIn(max = 300.dp)
                .background(
                    if (mine) MaterialTheme.colorScheme.primaryContainer else MaterialTheme.colorScheme.surfaceVariant,
                    RoundedCornerShape(Tokens.Radius.medium),
                )
                .padding(horizontal = Tokens.Spacing.m, vertical = Tokens.Spacing.s),
        ) {
            val time = message.createdAt?.let { timeRange(it, null, ZoneId.systemDefault()) }
            val header = listOfNotNull(message.authorName.takeIf { !mine && it.isNotBlank() }, time).joinToString(" · ")
            if (header.isNotEmpty()) {
                Text(header, style = MaterialTheme.typography.labelSmall, color = MaterialTheme.colorScheme.onSurfaceVariant)
            }
            Text(message.content, style = MaterialTheme.typography.bodyMedium)
        }
    }
}

/**
 * A dialog is its own window, so it doesn't inherit `testTagsAsResourceId`
 * from SessionGate: without this Maestro can't find the tags inside it.
 */
fun Modifier.windowTags(): Modifier = semantics { testTagsAsResourceId = true }
