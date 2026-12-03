package com.weldsuite.weldmeet.ui

import androidx.compose.foundation.clickable
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.WindowInsets
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.imePadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.text.KeyboardActions
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.filled.ArrowBack
import androidx.compose.material.icons.outlined.Videocam
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.DatePicker
import androidx.compose.material3.DatePickerDialog
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.FilterChip
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.ListItem
import androidx.compose.material3.ListItemDefaults
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Scaffold
import androidx.compose.material3.SelectableDates
import androidx.compose.material3.Switch
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.material3.TimePicker
import androidx.compose.material3.TopAppBar
import androidx.compose.material3.rememberDatePickerState
import androidx.compose.material3.rememberTimePickerState
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.text.input.ImeAction
import androidx.compose.ui.text.input.KeyboardCapitalization
import com.weldsuite.weldmeet.MeetLogic
import com.weldsuite.weldmeet.MeetRepository
import com.weldsuite.weldmeet.R
import com.weldsuite.weldmeet.room.MeetingRoom
import java.time.Instant
import java.time.LocalDate
import java.time.LocalTime
import java.time.ZoneId
import java.time.ZoneOffset
import java.time.format.DateTimeFormatter
import java.time.format.FormatStyle
import java.util.Locale
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.launch
import org.weldsuite.core.api.ApiException
import org.weldsuite.ui.Button
import org.weldsuite.ui.Card
import org.weldsuite.ui.MessageAction
import org.weldsuite.ui.MessageScreen
import org.weldsuite.ui.OutlinedButton
import org.weldsuite.ui.Tokens
import org.weldsuite.ui.tagged
import org.weldsuite.core.R as CoreR

/** The lengths a scheduled meeting can have, in minutes. */
private val DURATIONS = listOf(15, 30, 45, 60, 90, 120)

/**
 * New meeting (the web's `new`): start one now and go straight in, join one
 * by its code or link, or schedule one for later.
 */
@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun NewMeetingScreen(
    repository: MeetRepository,
    room: MeetingRoom,
    userId: String,
    workspaceId: String,
    onBack: () -> Unit,
    onStarted: (String) -> Unit,
    onCreated: (String) -> Unit,
    onJoinCode: (String) -> Unit,
    notify: (String) -> Unit,
) {
    val context = LocalContext.current
    val scope = rememberCoroutineScope()
    val zone = remember { ZoneId.systemDefault() }
    val defaultStart = remember { MeetLogic.defaultStart(Instant.now(), zone) }
    var title by rememberSaveable { mutableStateOf("") }
    var description by rememberSaveable { mutableStateOf("") }
    var date by rememberSaveable { mutableStateOf(defaultStart.toLocalDate().toString()) }
    var time by rememberSaveable { mutableStateOf(defaultStart.toLocalTime().toString()) }
    var duration by rememberSaveable { mutableIntStateOf(30) }
    var audioOnly by rememberSaveable { mutableStateOf(false) }
    var waitingRoom by rememberSaveable { mutableStateOf(false) }
    var tried by rememberSaveable { mutableStateOf(false) }
    var busy by remember { mutableStateOf(false) }
    val failed = stringResource(R.string.weldmeet_new_meeting_failed)

    fun startNow() {
        busy = true
        scope.launch {
            try {
                val name = title.trim()
                val started = repository.startInstant(name)
                room.enterInstant(started, name, userId)
                onStarted(started.meetingId)
            } catch (cancelled: CancellationException) {
                throw cancelled
            } catch (_: Exception) {
                notify(failed)
            } finally {
                busy = false
            }
        }
    }

    fun create() {
        tried = true
        if (title.isBlank()) return
        busy = true
        scope.launch {
            try {
                val start = LocalDate.parse(date).atTime(LocalTime.parse(time)).atZone(zone).toInstant()
                val end = start.plusSeconds(duration * 60L)
                val id = repository.create(title, description, start, end, audioOnly, waitingRoom)
                notify(context.getString(R.string.weldmeet_new_meeting_created))
                onCreated(id)
            } catch (cancelled: CancellationException) {
                throw cancelled
            } catch (_: Exception) {
                notify(failed)
            } finally {
                busy = false
            }
        }
    }

    Scaffold(
        topBar = {
            TopAppBar(
                title = { Text(stringResource(R.string.weldmeet_new_meeting_title)) },
                navigationIcon = {
                    IconButton(onClick = onBack, modifier = Modifier.tagged("new-back")) {
                        Icon(Icons.AutoMirrored.Filled.ArrowBack, contentDescription = null)
                    }
                },
            )
        },
        contentWindowInsets = WindowInsets(0, 0, 0, 0),
    ) { padding ->
        Column(
            Modifier.padding(padding).fillMaxSize().imePadding().verticalScroll(rememberScrollState()).padding(Tokens.Spacing.l).tagged("new-meeting"),
            verticalArrangement = Arrangement.spacedBy(Tokens.Spacing.l),
        ) {
            OutlinedTextField(
                value = title,
                onValueChange = { title = it },
                label = { Text(stringResource(R.string.weldmeet_new_meeting_name_label)) },
                singleLine = true,
                isError = tried && title.isBlank(),
                supportingText = if (tried && title.isBlank()) ({ Text(stringResource(R.string.weldmeet_new_meeting_name_required)) }) else null,
                keyboardOptions = KeyboardOptions(capitalization = KeyboardCapitalization.Sentences),
                modifier = Modifier.fillMaxWidth().tagged("new-title"),
            )

            Card(Modifier.fillMaxWidth()) {
                Column(Modifier.padding(Tokens.Spacing.l), verticalArrangement = Arrangement.spacedBy(Tokens.Spacing.s)) {
                    Text(stringResource(R.string.weldmeet_new_meeting_start_now), style = MaterialTheme.typography.titleMedium)
                    Text(stringResource(R.string.weldmeet_new_meeting_start_now_hint), color = MaterialTheme.colorScheme.onSurfaceVariant)
                    Button(onClick = ::startNow, enabled = !busy, modifier = Modifier.fillMaxWidth().tagged("new-start-now")) {
                        Icon(Icons.Outlined.Videocam, contentDescription = null)
                        Text(stringResource(R.string.weldmeet_new_meeting_start_now), modifier = Modifier.padding(start = Tokens.Spacing.s))
                    }
                }
            }

            JoinForm(workspaceId, onCode = onJoinCode)

            HorizontalDivider()
            Text(stringResource(R.string.weldmeet_new_meeting_schedule), style = MaterialTheme.typography.titleMedium)
            OutlinedTextField(
                value = description,
                onValueChange = { description = it },
                label = { Text(stringResource(R.string.weldmeet_new_meeting_description)) },
                minLines = 2,
                maxLines = 5,
                modifier = Modifier.fillMaxWidth().tagged("new-description"),
            )
            Row(horizontalArrangement = Arrangement.spacedBy(Tokens.Spacing.l)) {
                DayField(stringResource(R.string.weldmeet_new_meeting_date), date, onChange = { date = it }, tag = "new-date", modifier = Modifier.weight(1f))
                ClockField(stringResource(R.string.weldmeet_new_meeting_start), time, onChange = { time = it }, tag = "new-time", modifier = Modifier.weight(1f))
            }
            Column(verticalArrangement = Arrangement.spacedBy(Tokens.Spacing.xs)) {
                Text(stringResource(R.string.weldmeet_new_meeting_duration), style = MaterialTheme.typography.labelMedium, color = MaterialTheme.colorScheme.onSurfaceVariant)
                Row(Modifier.horizontalScroll(rememberScrollState()), horizontalArrangement = Arrangement.spacedBy(Tokens.Spacing.s)) {
                    DURATIONS.forEach { minutes ->
                        FilterChip(
                            selected = duration == minutes,
                            onClick = { duration = minutes },
                            label = { Text(stringResource(R.string.weldmeet_new_meeting_minutes, minutes.toString())) },
                            modifier = Modifier.tagged("duration-$minutes"),
                        )
                    }
                }
            }
            SwitchRow(stringResource(R.string.weldmeet_new_meeting_audio_only), audioOnly, { audioOnly = it }, "new-audio-only")
            SwitchRow(stringResource(R.string.weldmeet_new_meeting_waiting_room), waitingRoom, { waitingRoom = it }, "new-waiting-room")
            Button(onClick = ::create, enabled = !busy, modifier = Modifier.fillMaxWidth().tagged("new-create")) {
                Text(stringResource(R.string.weldmeet_new_meeting_create))
            }
        }
    }
}

/**
 * "Code or link": a code, the platform's join link or a meeting portal link
 * (the web's `parseMeetingJoinInput`). A link to another workspace's meeting
 * says so: the app is in one workspace at a time.
 */
@Composable
fun JoinForm(workspaceId: String, onCode: (String) -> Unit) {
    var input by rememberSaveable { mutableStateOf("") }
    var error by remember { mutableStateOf<String?>(null) }
    val invalid = stringResource(R.string.weldmeet_join_invalid)
    val otherWorkspace = stringResource(R.string.weldmeet_join_other_workspace)
    fun submit() {
        val target = MeetLogic.parseJoinInput(input)
        error = when {
            target == null -> invalid
            target.workspaceId != null && target.workspaceId != workspaceId -> otherWorkspace
            else -> null
        }
        if (target != null && error == null) onCode(target.code)
    }
    Column(verticalArrangement = Arrangement.spacedBy(Tokens.Spacing.s)) {
        Text(stringResource(R.string.weldmeet_new_meeting_join_title), style = MaterialTheme.typography.titleMedium)
        Text(stringResource(R.string.weldmeet_new_meeting_join_hint), color = MaterialTheme.colorScheme.onSurfaceVariant)
        OutlinedTextField(
            value = input,
            onValueChange = {
                input = it
                error = null
            },
            placeholder = { Text(stringResource(R.string.weldmeet_new_meeting_join_placeholder)) },
            singleLine = true,
            isError = error != null,
            supportingText = error?.let { message -> { Text(message) } },
            keyboardOptions = KeyboardOptions(imeAction = ImeAction.Go),
            keyboardActions = KeyboardActions(onGo = { submit() }),
            modifier = Modifier.fillMaxWidth().tagged("new-join-input"),
        )
        OutlinedButton(onClick = ::submit, enabled = input.isNotBlank(), modifier = Modifier.fillMaxWidth().tagged("new-join-button")) {
            Text(stringResource(R.string.weldmeet_new_meeting_join))
        }
    }
}

/**
 * Joining by code (a `weldmeet://join/<code>` link, or the join field):
 * finds the meeting and opens its page. Without a code it asks for one.
 */
@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun JoinScreen(repository: MeetRepository, code: String?, workspaceId: String, onBack: () -> Unit, onFound: (String) -> Unit, onCode: (String) -> Unit) {
    var problem by remember(code) { mutableStateOf<Int?>(null) }
    var attempt by remember { mutableIntStateOf(0) }
    LaunchedEffect(code, attempt) {
        if (code == null) return@LaunchedEffect
        problem = null
        problem = try {
            onFound(repository.meetingByCode(code).id)
            null
        } catch (cancelled: CancellationException) {
            throw cancelled
        } catch (error: ApiException) {
            if (error.status == 404) R.string.weldmeet_join_not_found else R.string.weldmeet_meeting_load_error
        } catch (_: Exception) {
            R.string.weldmeet_meeting_load_error
        }
    }
    Scaffold(
        topBar = {
            TopAppBar(
                title = { Text(stringResource(R.string.weldmeet_join_title)) },
                navigationIcon = {
                    IconButton(onClick = onBack, modifier = Modifier.tagged("join-back")) {
                        Icon(Icons.AutoMirrored.Filled.ArrowBack, contentDescription = null)
                    }
                },
            )
        },
        contentWindowInsets = WindowInsets(0, 0, 0, 0),
    ) { padding ->
        val failure = problem
        when {
            code == null -> Column(Modifier.padding(padding).fillMaxSize().padding(Tokens.Spacing.l).tagged("join")) {
                JoinForm(workspaceId, onCode)
            }
            failure != null -> MessageScreen(
                title = stringResource(failure),
                description = null,
                primary = if (failure == R.string.weldmeet_join_not_found) null else MessageAction(stringResource(CoreR.string.core_common_try_again), "join-retry") { attempt++ },
                secondary = MessageAction(stringResource(CoreR.string.core_common_close), "join-close", onBack),
                modifier = Modifier.padding(padding).tagged("join-failed"),
            )
            else -> MessageScreen(
                title = stringResource(R.string.weldmeet_join_looking),
                description = code,
                header = { InlineProgress() },
                modifier = Modifier.padding(padding).tagged("join-looking"),
            )
        }
    }
}

@Composable
private fun SwitchRow(label: String, checked: Boolean, onChange: (Boolean) -> Unit, tag: String) {
    ListItem(
        headlineContent = { Text(label) },
        trailingContent = { Switch(checked = checked, onCheckedChange = onChange, modifier = Modifier.tagged(tag)) },
        colors = ListItemDefaults.colors(containerColor = Color.Transparent),
        modifier = Modifier.clickable { onChange(!checked) },
    )
}

/** A day from the calendar, as `yyyy-MM-dd`; today or later. */
@OptIn(ExperimentalMaterial3Api::class)
@Composable
private fun DayField(label: String, value: String, onChange: (String) -> Unit, tag: String, modifier: Modifier = Modifier) {
    var open by remember { mutableStateOf(false) }
    val day = remember(value) { runCatching { LocalDate.parse(value) }.getOrNull() }
    Column(modifier.clickable { open = true }.tagged(tag).padding(vertical = Tokens.Spacing.s)) {
        Text(label, style = MaterialTheme.typography.labelMedium, color = MaterialTheme.colorScheme.onSurfaceVariant)
        Text(day?.let { DateTimeFormatter.ofLocalizedDate(FormatStyle.MEDIUM).withLocale(Locale.getDefault()).format(it) }.orEmpty(), style = MaterialTheme.typography.bodyLarge)
    }
    if (open) {
        val today = LocalDate.now().atStartOfDay(ZoneOffset.UTC).toInstant().toEpochMilli()
        val state = rememberDatePickerState(
            initialSelectedDateMillis = day?.atStartOfDay(ZoneOffset.UTC)?.toInstant()?.toEpochMilli(),
            selectableDates = object : SelectableDates {
                override fun isSelectableDate(utcTimeMillis: Long): Boolean = utcTimeMillis >= today
            },
        )
        DatePickerDialog(
            onDismissRequest = { open = false },
            confirmButton = {
                TextButton(onClick = {
                    state.selectedDateMillis?.let { picked -> onChange(Instant.ofEpochMilli(picked).atZone(ZoneOffset.UTC).toLocalDate().toString()) }
                    open = false
                }, modifier = Modifier.tagged("date-done")) { Text(stringResource(CoreR.string.core_common_done)) }
            },
            dismissButton = { TextButton(onClick = { open = false }) { Text(stringResource(CoreR.string.core_common_cancel)) } },
            modifier = Modifier.windowTags(),
        ) { DatePicker(state = state) }
    }
}

/** A time of day, `HH:mm`. */
@OptIn(ExperimentalMaterial3Api::class)
@Composable
private fun ClockField(label: String, value: String, onChange: (String) -> Unit, tag: String, modifier: Modifier = Modifier) {
    var open by remember { mutableStateOf(false) }
    val time = remember(value) { runCatching { LocalTime.parse(value) }.getOrNull() }
    Column(modifier.clickable { open = true }.tagged(tag).padding(vertical = Tokens.Spacing.s)) {
        Text(label, style = MaterialTheme.typography.labelMedium, color = MaterialTheme.colorScheme.onSurfaceVariant)
        Text(time?.let { DateTimeFormatter.ofLocalizedTime(FormatStyle.SHORT).withLocale(Locale.getDefault()).format(it) }.orEmpty(), style = MaterialTheme.typography.bodyLarge)
    }
    if (open) {
        val state = rememberTimePickerState(initialHour = time?.hour ?: 9, initialMinute = time?.minute ?: 0, is24Hour = true)
        AlertDialog(
            onDismissRequest = { open = false },
            confirmButton = {
                TextButton(onClick = {
                    onChange(LocalTime.of(state.hour, state.minute).toString())
                    open = false
                }, modifier = Modifier.tagged("time-done")) { Text(stringResource(CoreR.string.core_common_done)) }
            },
            dismissButton = { TextButton(onClick = { open = false }) { Text(stringResource(CoreR.string.core_common_cancel)) } },
            text = { TimePicker(state = state) },
            modifier = Modifier.windowTags(),
        )
    }
}
