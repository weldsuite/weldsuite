package com.weldsuite.weldcrm.ui

import android.icu.text.DateFormat
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.statusBarsPadding
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.outlined.Add
import androidx.compose.material.icons.outlined.CheckBox
import androidx.compose.material.icons.outlined.Description
import androidx.compose.material.icons.outlined.Email
import androidx.compose.material.icons.outlined.Phone
import androidx.compose.material.icons.outlined.Timeline
import androidx.compose.material.icons.outlined.Videocam
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.Icon
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.material3.pulltorefresh.PullToRefreshBox
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import com.weldsuite.weldcrm.Activity
import com.weldsuite.weldcrm.CrmLogic
import com.weldsuite.weldcrm.CrmRepository
import com.weldsuite.weldcrm.CrmRoute
import com.weldsuite.weldcrm.CrmTask
import com.weldsuite.weldcrm.R
import com.weldsuite.weldcrm.RecordKind
import com.weldsuite.weldcrm.TaskInput
import java.time.Instant
import java.time.LocalTime
import java.util.Date
import java.util.Locale
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.async
import kotlinx.coroutines.coroutineScope
import kotlinx.coroutines.launch
import org.weldsuite.core.WeldDate
import org.weldsuite.ui.CircularProgressIndicator
import org.weldsuite.ui.FilledIconButton
import org.weldsuite.ui.TextButton
import org.weldsuite.ui.Tokens
import org.weldsuite.ui.clickable
import org.weldsuite.ui.tagged

/** Home's day: the open tasks due today or earlier, the latest activity, and whether part of it failed. */
private data class HomeDay(val tasks: List<CrmTask>, val activities: List<Activity>, val partlyFailed: Boolean)

private const val HOME_TASK_LIMIT = 100
private const val HOME_ACTIVITY_LIMIT = 6

/** What the create button offers, in the Expo app's order. */
private val HOME_CREATE_ACTIONS = listOf("person", "company", "task", "note", "deal", "activity")

/** A call's outcome, without letting a cancellation pass as a failure. */
private suspend fun <T> homeAttempt(block: suspend () -> T): Result<T> =
    try {
        Result.success(block())
    } catch (cancelled: CancellationException) {
        throw cancelled
    } catch (error: Exception) {
        Result.failure(error)
    }

private fun homeGreeting(now: LocalTime): Int = when {
    now.hour < 12 -> R.string.weldcrm_home_greeting_morning
    now.hour < 18 -> R.string.weldcrm_home_greeting_afternoon
    else -> R.string.weldcrm_home_greeting_evening
}

/** A date or time in the phone's locale from an ICU skeleton (`EEEEdMMMM`), as `toLocaleString` with options. */
private fun homeFormat(skeleton: String, instant: Instant, locale: Locale = Locale.getDefault()): String =
    DateFormat.getInstanceForSkeleton(skeleton, locale).format(Date(instant.toEpochMilli()))

private fun homeActivityIcon(type: String): ImageVector = when (type) {
    "call" -> Icons.Outlined.Phone
    "email" -> Icons.Outlined.Email
    "meeting" -> Icons.Outlined.Videocam
    "note" -> Icons.Outlined.Description
    "task" -> Icons.Outlined.CheckBox
    else -> Icons.Outlined.Timeline
}

/**
 * The Home tab (the Expo app's `(tabs)/index`): a greeting and today's date,
 * the create button, the person's open tasks due today or earlier, and the
 * workspace's latest activity. Tags `home-create`, `home-all-tasks`,
 * `task-row`, `activity-row`.
 */
@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun HomeScreen(repository: CrmRepository, userId: String, userName: String?, nav: CrmNav) {
    val scope = rememberCoroutineScope()
    val loader = rememberLoader(repository, userId) {
        coroutineScope {
            val tasks = async { homeAttempt { repository.tasks(limit = HOME_TASK_LIMIT, assigneeId = userId).items } }
            val activities = async { homeAttempt { repository.activities(limit = HOME_ACTIVITY_LIMIT).items } }
            val taskResult = tasks.await()
            val activityResult = activities.await()
            // Nothing came back: the loader keeps what it had and reports the failure.
            if (taskResult.isFailure && activityResult.isFailure) taskResult.getOrThrow()
            HomeDay(
                tasks = taskResult.getOrDefault(emptyList()),
                activities = activityResult.getOrDefault(emptyList()),
                partlyFailed = taskResult.isFailure || activityResult.isFailure,
            )
        }
    }
    var createOpen by remember { mutableStateOf(false) }
    var sheetOpen by remember { mutableStateOf(false) }
    var sheetTask by remember { mutableStateOf<CrmTask?>(null) }
    // Tasks ticked here stay on the list (struck through) until the next pull or visit, as in the Expo app.
    var toggled by remember { mutableStateOf(mapOf<String, CrmTask>()) }
    var pending by remember { mutableStateOf(setOf<String>()) }

    val loadFailed = stringResource(R.string.weldcrm_home_load_failed)
    val updateFailed = stringResource(R.string.weldcrm_tasks_update_failed)
    val state = loader.state
    LaunchedEffect(state.error) { if (state.error != null) nav.notify(loadFailed) }
    LaunchedEffect(state.data) { if (state.data?.partlyFailed == true) nav.notify(loadFailed) }

    // Here, not in the load: the workspace's time zone can arrive after the tasks.
    val loaded = CrmLogic.dueToday(state.data?.tasks.orEmpty())
    val tasks = remember(loaded, toggled, pending) {
        val ids = loaded.map { it.id }.toSet()
        val shown = loaded.map { task -> if (task.id in pending) toggled[task.id] ?: task else task }
        (shown + toggled.values.filter { it.id !in ids }).sortedBy { WeldDate.parse(it.dueDate) ?: Instant.EPOCH }
    }
    val activities = state.data?.activities.orEmpty()
    val firstLoad = state.data == null && state.error == null

    val toggle: (CrmTask) -> Unit = { task ->
        val next = if (task.completed) "todo" else "done"
        val before = toggled[task.id]
        toggled = toggled + (task.id to task.copy(status = next, completed = next == "done"))
        pending = pending + task.id
        scope.launch {
            try {
                val saved = repository.updateTask(task.id, TaskInput(status = next))
                toggled = toggled + (saved.id to saved)
            } catch (cancelled: CancellationException) {
                throw cancelled
            } catch (_: Exception) {
                toggled = if (before != null) toggled + (task.id to before) else toggled - task.id
                nav.notify(updateFailed)
            } finally {
                pending = pending - task.id
            }
        }
    }

    val openActivity: (Activity) -> Unit = { activity ->
        val record = activity.record
        when {
            activity.type == "note" -> nav.open(CrmRoute.Note(activity.id))
            record?.kind == RecordKind.COMPANY -> nav.open(CrmRoute.Company(record.id, record.name, tab = "activity"))
            record != null -> nav.open(CrmRoute.Person(record.id, record.name, tab = "activity"))
        }
    }

    PullToRefreshBox(
        isRefreshing = loader.refreshing,
        onRefresh = {
            toggled = emptyMap()
            loader.refresh()
        },
        modifier = Modifier.fillMaxSize().statusBarsPadding(),
    ) {
        LazyColumn(
            Modifier.fillMaxSize().tagged("home"),
            contentPadding = PaddingValues(start = 20.dp, end = 20.dp, top = Tokens.Spacing.l, bottom = 32.dp),
        ) {
            item("header") {
                HomeHeader(userName, onCreate = { createOpen = true })
            }
            item("today-header") {
                HomeSectionTitle(stringResource(R.string.weldcrm_home_today)) {
                    TextButton(onClick = { nav.open(CrmRoute.Tasks()) }, modifier = Modifier.tagged("home-all-tasks")) {
                        Text(stringResource(R.string.weldcrm_home_all_tasks), color = MaterialTheme.colorScheme.onSurfaceVariant)
                    }
                }
            }
            when {
                firstLoad -> item("today-loading") {
                    Box(Modifier.fillMaxWidth().padding(vertical = Tokens.Spacing.xl), contentAlignment = Alignment.Center) { CircularProgressIndicator() }
                }
                tasks.isEmpty() -> item("today-empty") { HomeEmptyText(stringResource(R.string.weldcrm_home_nothing_due)) }
                else -> items(tasks, key = { "task-${it.id}" }) { task ->
                    TaskItem(task, onToggle = { toggle(task) }, onClick = {
                        sheetTask = task
                        sheetOpen = true
                    })
                }
            }
            item("activity-header") {
                Box(Modifier.padding(top = 28.dp)) { HomeSectionTitle(stringResource(R.string.weldcrm_home_recent_activities)) {} }
            }
            if (!firstLoad && activities.isEmpty()) {
                item("activity-empty") { HomeEmptyText(stringResource(R.string.weldcrm_home_no_activity)) }
            }
            items(activities, key = { "activity-${it.id}" }) { activity ->
                HomeActivityRow(activity, onClick = { openActivity(activity) })
            }
        }
    }

    if (createOpen) {
        val labels = mapOf(
            "person" to stringResource(R.string.weldcrm_home_actions_add_person),
            "company" to stringResource(R.string.weldcrm_home_actions_add_company),
            "task" to stringResource(R.string.weldcrm_home_actions_new_task),
            "note" to stringResource(R.string.weldcrm_home_actions_new_note),
            "deal" to stringResource(R.string.weldcrm_home_actions_create_deal),
            "activity" to stringResource(R.string.weldcrm_home_actions_log_activity),
        )
        OptionSheet(
            title = stringResource(R.string.weldcrm_home_create),
            options = HOME_CREATE_ACTIONS.map { SheetOption(it, labels[it].orEmpty()) },
            selected = emptySet(),
            onSelect = { action ->
                createOpen = false
                when (action) {
                    "person" -> nav.open(CrmRoute.NewPerson())
                    "company" -> nav.open(CrmRoute.NewCompany)
                    "task" -> {
                        sheetTask = null
                        sheetOpen = true
                    }
                    "note" -> nav.open(CrmRoute.Note(null))
                    "deal" -> nav.open(CrmRoute.NewDeal())
                    "activity" -> nav.open(CrmRoute.NewActivity())
                }
            },
            onDismiss = { createOpen = false },
        )
    }

    if (sheetOpen) {
        TaskSheet(
            repository = repository,
            userId = userId,
            task = sheetTask,
            startEditing = false,
            defaultRecord = null,
            onDismiss = { sheetOpen = false },
            nav = nav,
        )
    }
}

@Composable
private fun HomeHeader(userName: String?, onCreate: () -> Unit) {
    val greeting = stringResource(homeGreeting(LocalTime.now()))
    val firstName = userName?.trim()?.split(' ')?.firstOrNull()?.takeIf { it.isNotEmpty() }
    val createLabel = stringResource(R.string.weldcrm_home_create)
    Row(Modifier.fillMaxWidth().padding(bottom = 28.dp), verticalAlignment = Alignment.Top, horizontalArrangement = Arrangement.spacedBy(Tokens.Spacing.m)) {
        Column(Modifier.weight(1f)) {
            Text(
                if (firstName != null) "$greeting, $firstName" else greeting,
                style = MaterialTheme.typography.headlineMedium,
                fontWeight = FontWeight.Bold,
                modifier = Modifier.semantics { heading() }.tagged("home-greeting"),
            )
            Text(
                homeFormat("EEEEdMMMM", Instant.now()),
                style = MaterialTheme.typography.bodyLarge,
                color = MaterialTheme.colorScheme.onSurfaceVariant,
                modifier = Modifier.padding(top = Tokens.Spacing.xs),
            )
        }
        FilledIconButton(onClick = onCreate, modifier = Modifier.size(44.dp).tagged("home-create").semantics { contentDescription = createLabel }) {
            Icon(Icons.Outlined.Add, contentDescription = null)
        }
    }
}

@Composable
private fun HomeSectionTitle(title: String, action: @Composable () -> Unit) {
    Row(Modifier.fillMaxWidth().padding(bottom = Tokens.Spacing.s), verticalAlignment = Alignment.CenterVertically) {
        Text(title, style = MaterialTheme.typography.titleMedium, fontWeight = FontWeight.SemiBold, modifier = Modifier.weight(1f).semantics { heading() })
        action()
    }
}

@Composable
private fun HomeEmptyText(text: String) {
    Text(text, style = MaterialTheme.typography.bodyMedium, color = MaterialTheme.colorScheme.onSurfaceVariant, modifier = Modifier.padding(vertical = Tokens.Spacing.s))
}

/** One activity: its type's icon, the subject, and the record and time under it. Opens the note or the record's Activity tab. */
@Composable
private fun HomeActivityRow(activity: Activity, onClick: () -> Unit) {
    val time = WeldDate.parse(activity.createdAt)?.let { homeFormat("dMMMjmm", it) }
    val meta = listOfNotNull(activity.record?.name?.takeIf { it.isNotEmpty() }, time).joinToString(" · ")
    val muted = MaterialTheme.colorScheme.onSurfaceVariant
    Column {
        Row(
            Modifier.fillMaxWidth()
                .clickable(enabled = activity.type == "note" || activity.record != null, onClick = onClick)
                .padding(vertical = Tokens.Spacing.m)
                .tagged("activity-row")
                .semantics(mergeDescendants = true) { contentDescription = activity.subject },
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.spacedBy(Tokens.Spacing.m),
        ) {
            Icon(homeActivityIcon(activity.type), contentDescription = null, tint = muted, modifier = Modifier.size(16.dp))
            Column(Modifier.weight(1f)) {
                Text(activity.subject, style = MaterialTheme.typography.bodyLarge, maxLines = 1, overflow = TextOverflow.Ellipsis)
                if (meta.isNotEmpty()) {
                    Text(meta, style = MaterialTheme.typography.bodySmall, color = muted, maxLines = 1, overflow = TextOverflow.Ellipsis, modifier = Modifier.padding(top = 2.dp))
                }
            }
        }
        HorizontalDivider(color = MaterialTheme.colorScheme.outlineVariant)
    }
}
