package com.weldsuite.weldagent.ui

import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.outlined.KeyboardArrowRight
import androidx.compose.material.icons.outlined.Business
import androidx.compose.material.icons.outlined.Savings
import androidx.compose.material.icons.outlined.Settings
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.Icon
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.material3.TopAppBar
import androidx.compose.runtime.Composable
import androidx.compose.ui.Modifier
import androidx.compose.ui.res.stringResource
import com.weldsuite.weldagent.AgentRoute
import com.weldsuite.weldagent.R
import org.weldsuite.core.SessionState
import org.weldsuite.ui.Tokens
import org.weldsuite.ui.tagged

/** The workspace, and the way to the credits and the settings. */
@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun MoreScreen(session: SessionState.Ready, open: (AgentRoute) -> Unit) {
    Column(Modifier.fillMaxSize().tagged("more")) {
        TopAppBar(title = { Text(stringResource(R.string.weldagent_more_title)) })
        Column(Modifier.verticalScroll(rememberScrollState())) {
            SectionLabel(stringResource(R.string.weldagent_more_workspace))
            ListRow(title = session.workspace.name, leading = { IconTile(Icons.Outlined.Business) }, tag = "more-workspace")
            Spacer(Modifier.height(Tokens.Spacing.xl))
            ListRow(
                title = stringResource(R.string.weldagent_more_credits),
                subtitle = stringResource(R.string.weldagent_more_credits_sub),
                leading = { IconTile(Icons.Outlined.Savings) },
                badge = { Chevron() },
                tag = "more-credits",
                onClick = { open(AgentRoute.Credits) },
            )
            ListRow(
                title = stringResource(R.string.weldagent_more_settings),
                subtitle = stringResource(R.string.weldagent_more_settings_sub),
                leading = { IconTile(Icons.Outlined.Settings) },
                badge = { Chevron() },
                tag = "more-settings",
                onClick = { open(AgentRoute.Settings) },
            )
        }
    }
}

@Composable
private fun Chevron() {
    Icon(Icons.AutoMirrored.Outlined.KeyboardArrowRight, contentDescription = null, tint = MaterialTheme.colorScheme.onSurfaceVariant)
}
