package com.weldsuite.weldagent.ui

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Row
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.outlined.Savings
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.res.pluralStringResource
import androidx.compose.ui.res.stringResource
import com.weldsuite.weldagent.AgentRepository
import com.weldsuite.weldagent.Credits
import com.weldsuite.weldagent.R
import org.weldsuite.ui.Tokens
import kotlin.math.roundToInt

/**
 * The workspace's AI credits: the balance, the monthly allocation and how
 * much of it is used and when it resets. It says nothing about buying more:
 * Google Play's payments policy doesn't allow a link to a purchase on the web.
 */
@Composable
fun CreditsScreen(repository: AgentRepository, onBack: () -> Unit) {
    val model = rememberLoad("credits") { repository.credits() }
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
                    if (credits.isExhausted || credits.isLow) {
                        Row(horizontalArrangement = Arrangement.spacedBy(Tokens.Spacing.m), verticalAlignment = Alignment.Top) {
                            IconTile(Icons.Outlined.Savings)
                            Hint(
                                stringResource(if (credits.isExhausted) R.string.weldagent_credits_exhausted else R.string.weldagent_credits_low),
                                Modifier.weight(1f),
                            )
                        }
                    }
                    DetailRow(stringResource(R.string.weldagent_credits_balance), credits.currentBalance.toString(), strong = true, tag = "credits-balance")
                    DetailRow(stringResource(R.string.weldagent_credits_allocation), credits.monthlyAllocation.toString(), tag = "credits-allocation")
                    DetailRow(
                        stringResource(R.string.weldagent_credits_resets),
                        credits.daysRemaining?.let { pluralStringResource(R.plurals.weldagent_credits_days_remaining, it, it) }
                            ?: stringResource(R.string.weldagent_common_dash),
                    )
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
