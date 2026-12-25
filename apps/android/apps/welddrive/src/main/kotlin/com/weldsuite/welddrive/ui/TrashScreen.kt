package com.weldsuite.welddrive.ui

import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.WindowInsets
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Scaffold
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.material3.pulltorefresh.PullToRefreshBox
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.remember
import androidx.compose.ui.Modifier
import androidx.compose.ui.res.stringResource
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import androidx.lifecycle.viewmodel.compose.viewModel
import com.weldsuite.welddrive.DriveItem
import com.weldsuite.welddrive.DriveLogic
import com.weldsuite.welddrive.DriveSource
import com.weldsuite.welddrive.R
import org.weldsuite.ui.CenteredProgress
import org.weldsuite.ui.EmptyState
import org.weldsuite.ui.LoadErrorState
import org.weldsuite.ui.RealtimeRefresh
import org.weldsuite.ui.Tokens
import org.weldsuite.ui.tagged
import java.time.Instant

/** What was thrown away, the last thrown away first; it goes for good after 30 days. */
@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun TrashScreen(drive: Drive) {
    val model = viewModel { DriveListModel(drive.repository, DriveSource.Trash) }
    val state by model.state.collectAsStateWithLifecycle()
    RealtimeRefresh(drive.env, DRIVE_TOPICS) { model.load() }
    val thrown = remember(state.listing) {
        state.listing?.let { (it.folders + it.files).sortedByDescending { item: DriveItem -> item.deletedAt ?: Instant.EPOCH } }
    }
    Scaffold(
        topBar = {
            DriveBar(stringResource(R.string.welddrive_trash_title), drive.go.back) {
                if (!thrown.isNullOrEmpty()) {
                    TextButton({ drive.sheet = DriveSheet.ConfirmEmptyTrash }, Modifier.tagged("empty-trash")) {
                        Text(stringResource(R.string.welddrive_trash_empty_trash))
                    }
                }
            }
        },
        contentWindowInsets = WindowInsets(0, 0, 0, 0),
    ) { padding ->
        Box(Modifier.padding(padding).fillMaxSize()) {
            when {
                thrown == null && state.error != null -> LoadErrorState(state.error, onRetry = model::load)
                thrown == null -> CenteredProgress()
                else -> PullToRefreshBox(state.refreshing, model::refresh, Modifier.fillMaxSize()) {
                    LazyColumn(Modifier.fillMaxSize().tagged("trash-list")) {
                        if (thrown.isEmpty()) {
                            item("empty") {
                                EmptyState(
                                    stringResource(R.string.welddrive_trash_empty),
                                    stringResource(R.string.welddrive_trash_empty_description),
                                    icon = { EmptyIcon(R.drawable.lucide_trash_2) },
                                )
                            }
                        } else {
                            item("hint") {
                                Text(
                                    stringResource(R.string.welddrive_trash_hint),
                                    style = MaterialTheme.typography.bodySmall,
                                    color = MaterialTheme.colorScheme.onSurfaceVariant,
                                    modifier = Modifier.padding(horizontal = Tokens.Spacing.l, vertical = Tokens.Spacing.s),
                                )
                            }
                        }
                        items(thrown, key = { it.key }) { item ->
                            val more = { drive.sheet = DriveSheet.TrashMenu(item) }
                            val days = DriveLogic.daysLeft(item.deletedAt)
                            val left = if (days == 0) {
                                stringResource(R.string.welddrive_trash_deleting_soon)
                            } else {
                                stringResource(R.string.welddrive_trash_deletes_in, days)
                            }
                            ItemRow(item, drive.files, more, more, subtitle = left)
                        }
                    }
                }
            }
        }
    }
}
