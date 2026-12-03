package com.weldsuite.weldagent.ui

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.outlined.Savings
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalUriHandler
import androidx.compose.ui.res.pluralStringResource
import androidx.compose.ui.res.stringResource
import com.weldsuite.weldagent.AgentLogic
import com.weldsuite.weldagent.AgentRepository
import com.weldsuite.weldagent.Credits
import com.weldsuite.weldagent.R
import org.weldsuite.core.AppEnvironment
import org.weldsuite.ui.OutlinedButton
import org.weldsuite.ui.Tokens
import org.weldsuite.ui.tagged
import kotlin.math.roundToInt

/** The server's feature for buying credits on the web; an install without it has no top-up page. */
const val CREDIT_TOP_UP = "credit-top-up"

/**
 * The workspace's AI credits: the balance, the monthly allocation and how
 * much of it is used, when it resets, and the way to the web to buy more.
 * Loaded again when the app comes back from the browser.
 */
@Composable
fun CreditsScreen(env: AppEnvironment, repository: AgentRepository, onBack: () -> Unit) {
    val model = rememberLoad("credits") { repository.credits() }
    val canTopUp = env.isAvailable(CREDIT_TOP_UP)
    val uri = LocalUriHandler.current
    Page(
        title = stringResource(R.string.weldagent_credits_title),
        refreshing = model.refreshing,
        onRefresh = model::refresh,
        tag = "credits",
        onBack = onBack,
    ) {
        query(model.state, model::load) { credits ->
            item("kpis") { CreditTiles(credits) }
            item("panel") {
                Panel(stringResource(R.string.weldagent_credits_title)) {
                    Row(horizontalArrangement = Arrangement.spacedBy(Tokens.Spacing.m), verticalAlignment = Alignment.Top) {
                        IconTile(Icons.Outlined.Savings)
                        Hint(
                            stringResource(
                                when {
                                    credits.isExhausted -> R.string.weldagent_credits_exhausted
                                    credits.isLow -> R.string.weldagent_credits_low
                                    else -> R.string.weldagent_credits_top_up_hint
                                },
                            ),
                            Modifier.weight(1f),
                        )
                    }
                    DetailRow(stringResource(R.string.weldagent_credits_balance), credits.currentBalance.toString(), strong = true, tag = "credits-balance")
                    DetailRow(stringResource(R.string.weldagent_credits_allocation), credits.monthlyAllocation.toString(), tag = "credits-allocation")
                    DetailRow(
                        stringResource(R.string.weldagent_credits_resets),
                        credits.daysRemaining?.let { pluralStringResource(R.plurals.weldagent_credits_days_remaining, it, it) }
                            ?: stringResource(R.string.weldagent_common_dash),
                    )
                    if (canTopUp) {
                        OutlinedButton(
                            onClick = { uri.openUri(AgentLogic.topUpUrl(env.serverOrigin)) },
                            modifier = Modifier.fillMaxWidth().padding(top = Tokens.Spacing.s).tagged("credits-top-up"),
                        ) { Text(stringResource(R.string.weldagent_credits_top_up_web)) }
                    }
                }
            }
        }
    }
}

@Composable
private fun CreditTiles(credits: Credits) {
    KpiGrid(count = 2) { index, modifier ->
        if (index == 0) {
            KpiCard(
                label = stringResource(R.string.weldagent_credits_balance),
                value = credits.currentBalance.toString(),
                sub = pluralStringResource(R.plurals.weldagent_credits_remaining, credits.currentBalance, credits.currentBalance),
                warn = credits.isExhausted || credits.isLow,
                modifier = modifier,
            )
        } else {
            KpiCard(
                label = stringResource(R.string.weldagent_credits_allocation),
                value = credits.monthlyAllocation.toString(),
                // "0% used" says nothing when there is no balance and no allocation.
                sub = if (credits.monthlyAllocation > 0 || credits.currentBalance > 0) {
                    stringResource(R.string.weldagent_credits_used, credits.usagePercentage.roundToInt().toString())
                } else {
                    null
                },
                modifier = modifier,
            )
        }
    }
}
