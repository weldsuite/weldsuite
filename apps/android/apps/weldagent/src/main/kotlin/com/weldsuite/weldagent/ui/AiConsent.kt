package com.weldsuite.weldagent.ui

import android.content.Context
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.systemBarsPadding
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.layout.wrapContentSize
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.dp
import com.weldsuite.weldagent.R
import kotlinx.coroutines.launch
import org.weldsuite.core.AppEnvironment
import org.weldsuite.core.R as CoreR
import org.weldsuite.ui.Button
import org.weldsuite.ui.TextButton
import org.weldsuite.ui.Tokens
import org.weldsuite.ui.tagged

/**
 * Asks each person once, before anything goes to an AI model, to agree to
 * what is sent and to whom (Google Play's User Data policy, and
 * `AIConsentGate` on iOS). The providers are the ones a workspace admin can
 * choose from: name a new one here too.
 */
@Composable
fun AiConsentGate(env: AppEnvironment, personId: String, content: @Composable () -> Unit) {
    val context = LocalContext.current
    val preferences = remember { context.getSharedPreferences("weldagent.aiConsent", Context.MODE_PRIVATE) }
    var agreed by remember(personId) { mutableStateOf(preferences.getBoolean(personId, false)) }
    if (agreed) {
        content()
        return
    }
    val scope = rememberCoroutineScope()
    Column(
        Modifier
            .fillMaxSize()
            .systemBarsPadding()
            .wrapContentSize()
            .widthIn(max = 420.dp)
            .verticalScroll(rememberScrollState())
            .padding(Tokens.Spacing.xl)
            .tagged("ai-consent"),
        horizontalAlignment = Alignment.CenterHorizontally,
        verticalArrangement = Arrangement.spacedBy(Tokens.Spacing.m),
    ) {
        Text(
            stringResource(R.string.weldagent_ai_consent_title),
            style = MaterialTheme.typography.headlineSmall,
            fontWeight = FontWeight.Bold,
            textAlign = TextAlign.Center,
        )
        Text(
            stringResource(R.string.weldagent_ai_consent_message),
            style = MaterialTheme.typography.bodyLarge,
            color = MaterialTheme.colorScheme.onSurfaceVariant,
            textAlign = TextAlign.Center,
        )
        Button(
            onClick = {
                preferences.edit().putBoolean(personId, true).apply()
                agreed = true
            },
            modifier = Modifier.padding(top = Tokens.Spacing.s).tagged("ai-consent-agree"),
        ) { Text(stringResource(R.string.weldagent_ai_consent_agree)) }
        TextButton(onClick = { scope.launch { env.signOut() } }) { Text(stringResource(CoreR.string.core_settings_sign_out)) }
    }
}
