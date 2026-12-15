package com.weldsuite.weldmail.ui

import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.outlined.ArrowBack
import androidx.compose.material.icons.automirrored.outlined.OpenInNew
import androidx.compose.material.icons.outlined.Draw
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Scaffold
import androidx.compose.material3.Text
import androidx.compose.material3.TopAppBar
import androidx.compose.material3.pulltorefresh.PullToRefreshBox
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import com.weldsuite.weldmail.MailSignature
import com.weldsuite.weldmail.MailStore
import com.weldsuite.weldmail.R
import com.weldsuite.weldmail.Signatures
import org.weldsuite.core.AppEnvironment
import org.weldsuite.ui.EmptyState
import org.weldsuite.ui.LoadErrorState
import org.weldsuite.ui.OutlinedButton
import org.weldsuite.ui.StatusBadge
import org.weldsuite.ui.Tokens
import org.weldsuite.ui.tagged

/**
 * The signatures the person can put under their mail, read only: they are
 * made and edited in WeldSuite on the web, which the button opens.
 */
@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun SignaturesScreen(env: AppEnvironment, store: MailStore, onBack: () -> Unit) {
    val context = LocalContext.current
    var items by remember { mutableStateOf<List<MailSignature>>(emptyList()) }
    var loading by remember { mutableStateOf(true) }
    var refreshing by remember { mutableStateOf(false) }
    var error by remember { mutableStateOf<Throwable?>(null) }
    var reload by remember { mutableIntStateOf(0) }

    LaunchedEffect(reload) {
        error = null
        try {
            // Opening the screen reads them again: they may have just been changed on the web.
            items = Signatures.sorted(store.signaturesCached(reload = true))
        } catch (failure: Exception) {
            error = failure
        } finally {
            loading = false
            refreshing = false
        }
    }

    Scaffold(
        topBar = {
            TopAppBar(
                title = { Text(stringResource(R.string.weldmail_signatures_title)) },
                navigationIcon = {
                    IconButton(onClick = onBack) {
                        Icon(Icons.AutoMirrored.Outlined.ArrowBack, contentDescription = stringResource(org.weldsuite.core.R.string.core_common_close))
                    }
                },
            )
        },
    ) { padding ->
        PullToRefreshBox(
            isRefreshing = refreshing,
            onRefresh = {
                refreshing = true
                reload++
            },
            modifier = Modifier.padding(padding).fillMaxSize().tagged("signatures-list"),
        ) {
            when {
                loading -> Box(Modifier.fillMaxSize(), contentAlignment = Alignment.Center) { CircularProgressIndicator() }
                error != null && items.isEmpty() -> LoadErrorState(error, onRetry = { reload++ })
                else -> LazyColumn(Modifier.fillMaxSize()) {
                    item("about") {
                        Column(Modifier.fillMaxWidth().padding(horizontal = Tokens.Spacing.l, vertical = Tokens.Spacing.m)) {
                            Text(
                                stringResource(R.string.weldmail_signatures_about),
                                style = MaterialTheme.typography.bodyMedium,
                                color = MaterialTheme.colorScheme.onSurfaceVariant,
                            )
                            OutlinedButton(
                                onClick = { openInTab(context, Signatures.manageUrl(env.serverOrigin)) },
                                modifier = Modifier.padding(top = Tokens.Spacing.m).tagged("signatures-manage"),
                            ) {
                                Icon(Icons.AutoMirrored.Outlined.OpenInNew, contentDescription = null, modifier = Modifier.size(18.dp))
                                Text(stringResource(R.string.weldmail_signatures_manage_on_web), modifier = Modifier.padding(start = Tokens.Spacing.s))
                            }
                        }
                        HorizontalDivider()
                    }
                    if (items.isEmpty()) {
                        item("empty") {
                            EmptyState(
                                title = stringResource(R.string.weldmail_signatures_empty),
                                description = stringResource(R.string.weldmail_signatures_empty_hint),
                                icon = { Icon(Icons.Outlined.Draw, contentDescription = null, modifier = Modifier.size(40.dp)) },
                            )
                        }
                    }
                    items(items, key = { it.id }) { signature -> SignatureRow(signature) }
                }
            }
        }
    }
}

@Composable
private fun SignatureRow(signature: MailSignature) {
    Column(Modifier.fillMaxWidth().padding(horizontal = Tokens.Spacing.l, vertical = Tokens.Spacing.m).tagged("signature-row")) {
        Row(verticalAlignment = Alignment.CenterVertically) {
            Text(
                signature.name,
                fontWeight = FontWeight.SemiBold,
                maxLines = 1,
                overflow = TextOverflow.Ellipsis,
                modifier = Modifier.weight(1f, fill = false),
            )
            if (signature.isDefault) {
                StatusBadge(
                    stringResource(R.string.weldmail_signatures_default),
                    Tokens.Status.info.current(),
                    modifier = Modifier.padding(start = Tokens.Spacing.s),
                )
            }
        }
        if (signature.text.isNotBlank()) {
            Text(
                signature.text,
                style = MaterialTheme.typography.bodySmall,
                color = MaterialTheme.colorScheme.onSurfaceVariant,
                maxLines = 2,
                overflow = TextOverflow.Ellipsis,
                modifier = Modifier.padding(top = Tokens.Spacing.xs),
            )
        }
    }
}
