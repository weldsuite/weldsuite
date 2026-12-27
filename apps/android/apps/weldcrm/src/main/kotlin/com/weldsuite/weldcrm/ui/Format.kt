package com.weldsuite.weldcrm.ui

import android.icu.text.CompactDecimalFormat
import androidx.compose.runtime.Composable
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.res.pluralStringResource
import androidx.compose.ui.res.stringResource
import com.weldsuite.weldcrm.Ago
import com.weldsuite.weldcrm.CrmLogic
import com.weldsuite.weldcrm.FieldError
import com.weldsuite.weldcrm.NoteSection
import com.weldsuite.weldcrm.R
import com.weldsuite.weldcrm.StatusOption
import com.weldsuite.weldcrm.TaskSection
import org.weldsuite.core.WeldDate
import java.text.NumberFormat
import java.time.LocalDate
import java.time.ZoneId
import java.time.format.DateTimeFormatter
import java.util.Currency
import java.util.Locale
import org.weldsuite.core.WorkspaceClock

/** A `#RRGGBB` (or a named colour) as a colour; [fallback] when it isn't one. */
fun hexColor(hex: String?, fallback: Color = Color(0xFF9CA3AF)): Color = CrmLogic.argb(hex)?.let { Color(it) } ?: fallback

/**
 * An amount in the phone's locale: `€ 1.250,50`; [compact] shortens from a
 * thousand on (`€ 1,3K`, one decimal at most), as the Expo app's `formatMoney`.
 */
fun formatMoney(amount: Double, currency: String?, compact: Boolean = false, locale: Locale = Locale.getDefault()): String {
    val code = CrmLogic.usableCurrency(currency)
    val known = code?.let { runCatching { Currency.getInstance(it) }.getOrNull() }
    if (compact && kotlin.math.abs(amount) >= 1_000) {
        val number = CompactDecimalFormat.getInstance(locale, CompactDecimalFormat.CompactStyle.SHORT).apply { maximumFractionDigits = 1 }.format(amount)
        if (known == null) return if (code != null) "$code $number" else number
        // The currency's place and spacing in this locale, around the short number.
        val pattern = NumberFormat.getCurrencyInstance(locale).apply {
            this.currency = known
            maximumFractionDigits = 0
            minimumFractionDigits = 0
        }.format(0)
        return pattern.replace("0", number)
    }
    val format = if (known != null) {
        NumberFormat.getCurrencyInstance(locale).apply { this.currency = known }
    } else {
        NumberFormat.getNumberInstance(locale)
    }
    format.minimumFractionDigits = 0
    format.maximumFractionDigits = 2
    val text = format.format(amount)
    return if (known == null && code != null) "$code $text" else text
}

/** The currency's sign in this locale (`€`), else its code. */
fun currencySymbol(currency: String?, locale: Locale = Locale.getDefault()): String {
    val code = CrmLogic.resolveCurrency(currency)
    return runCatching { Currency.getInstance(code).getSymbol(locale) }.getOrDefault(code)
}

/** A day as the phone writes it (`27 nov. 2026`). */
fun dayText(day: LocalDate): String = WeldDate.date(day)

/** A day without the year: `27 nov.`. */
fun shortDayText(day: LocalDate, locale: Locale = Locale.getDefault()): String = day.format(DateTimeFormatter.ofPattern("d MMM", locale))

/** A timestamp's day, as [dayText]; empty when it can't be read. */
fun timestampDay(value: String?): String =
    WeldDate.parse(value)?.atZone(ZoneId.systemDefault())?.toLocalDate()?.let(::dayText).orEmpty()

/** A timestamp with its time. */
fun timestampText(value: String?): String = WeldDate.parse(value)?.let { WeldDate.dateTime(it) }.orEmpty()

/** "Today", "Tomorrow" or the short date: a task's due date. */
@Composable
fun dueLabel(value: String?): String {
    val day = CrmLogic.dueDay(value) ?: return ""
    val today = WorkspaceClock.today()
    return when (day) {
        today -> stringResource(R.string.weldcrm_common_today)
        today.plusDays(1) -> stringResource(R.string.weldcrm_common_tomorrow)
        else -> shortDayText(day)
    }
}

/** How long ago, as the Expo app words it ("3 days ago"). */
@Composable
fun agoText(value: String?): String = when (val ago = CrmLogic.ago(value)) {
    Ago.Unknown -> stringResource(R.string.weldcrm_common_dash)
    Ago.Today -> stringResource(R.string.weldcrm_common_today)
    Ago.Yesterday -> stringResource(R.string.weldcrm_common_yesterday)
    is Ago.Days -> stringResource(R.string.weldcrm_common_days_ago, ago.count)
    Ago.Week -> stringResource(R.string.weldcrm_common_week_ago)
    is Ago.Weeks -> stringResource(R.string.weldcrm_common_weeks_ago, ago.count)
    Ago.Month -> stringResource(R.string.weldcrm_common_month_ago)
    is Ago.Months -> stringResource(R.string.weldcrm_common_months_ago, ago.count)
    is Ago.On -> dayText(ago.day)
}

/** A field's validation message: "First name is required", "Enter a valid email". */
@Composable
fun errorText(error: FieldError?, field: String): String? = when (error) {
    null -> null
    FieldError.REQUIRED -> stringResource(R.string.weldcrm_validation_required, field)
    FieldError.INVALID_EMAIL -> stringResource(R.string.weldcrm_validation_invalid_email)
    FieldError.INVALID_DATE -> stringResource(R.string.weldcrm_validation_invalid_date)
    FieldError.INVALID_NUMBER -> stringResource(R.string.weldcrm_validation_invalid_number)
    FieldError.INVALID_URL -> stringResource(R.string.weldcrm_validation_invalid_url)
    FieldError.INVALID_EMPLOYEES -> stringResource(R.string.weldcrm_validation_invalid_employees)
}

@Composable
fun taskStatusLabel(status: String): String = stringResource(
    when (status) {
        "backlog" -> R.string.weldcrm_tasks_status_backlog
        "in_progress" -> R.string.weldcrm_tasks_status_in_progress
        "review" -> R.string.weldcrm_tasks_status_review
        "testing" -> R.string.weldcrm_tasks_status_testing
        "done" -> R.string.weldcrm_tasks_status_done
        "cancelled" -> R.string.weldcrm_tasks_status_cancelled
        else -> R.string.weldcrm_tasks_status_todo
    },
)

/** A task status's colour, as the platform's task board. */
fun taskStatusColor(status: String): Color = Color(
    when (status) {
        "backlog" -> 0xFF9CA3AF
        "in_progress" -> 0xFF3B82F6
        "review" -> 0xFFA855F7
        "testing" -> 0xFFF59E0B
        "done" -> 0xFF10B981
        "cancelled" -> 0xFFEF4444
        else -> 0xFF6B7280
    },
)

@Composable
fun priorityLabel(priority: String?): String = when (priority) {
    "low" -> stringResource(R.string.weldcrm_tasks_priority_low)
    "medium" -> stringResource(R.string.weldcrm_tasks_priority_medium)
    "high" -> stringResource(R.string.weldcrm_tasks_priority_high)
    "urgent" -> stringResource(R.string.weldcrm_tasks_priority_urgent)
    else -> stringResource(R.string.weldcrm_tasks_no_priority)
}

@Composable
fun repeatLabel(frequency: String?): String = when (frequency) {
    "daily" -> stringResource(R.string.weldcrm_tasks_repeat_daily)
    "weekly" -> stringResource(R.string.weldcrm_tasks_repeat_weekly)
    "biweekly" -> stringResource(R.string.weldcrm_tasks_repeat_biweekly)
    "monthly" -> stringResource(R.string.weldcrm_tasks_repeat_monthly)
    "yearly" -> stringResource(R.string.weldcrm_tasks_repeat_yearly)
    "custom" -> stringResource(R.string.weldcrm_tasks_repeat_custom)
    else -> stringResource(R.string.weldcrm_tasks_repeat_never)
}

@Composable
fun taskSectionLabel(section: TaskSection): String = stringResource(
    when (section) {
        TaskSection.OVERDUE -> R.string.weldcrm_tasks_sections_overdue
        TaskSection.TODAY -> R.string.weldcrm_tasks_sections_today
        TaskSection.TOMORROW -> R.string.weldcrm_tasks_sections_tomorrow
        TaskSection.THIS_WEEK -> R.string.weldcrm_tasks_sections_this_week
        TaskSection.LATER -> R.string.weldcrm_tasks_sections_later
        TaskSection.NO_DATE -> R.string.weldcrm_tasks_sections_no_date
        TaskSection.COMPLETED -> R.string.weldcrm_tasks_sections_completed
    },
)

@Composable
fun noteSectionLabel(section: NoteSection): String = stringResource(
    when (section) {
        NoteSection.PINNED -> R.string.weldcrm_notes_sections_pinned
        NoteSection.TODAY -> R.string.weldcrm_notes_sections_today
        NoteSection.YESTERDAY -> R.string.weldcrm_notes_sections_yesterday
        NoteSection.EARLIER -> R.string.weldcrm_notes_sections_earlier
    },
)

@Composable
fun lifecycleLabel(stage: String?): String = when (stage) {
    "subscriber" -> stringResource(R.string.weldcrm_records_lifecycle_subscriber)
    "lead" -> stringResource(R.string.weldcrm_records_lifecycle_lead)
    "marketing_qualified" -> stringResource(R.string.weldcrm_records_lifecycle_marketing_qualified)
    "sales_qualified" -> stringResource(R.string.weldcrm_records_lifecycle_sales_qualified)
    "opportunity" -> stringResource(R.string.weldcrm_records_lifecycle_opportunity)
    "customer" -> stringResource(R.string.weldcrm_records_lifecycle_customer)
    "evangelist" -> stringResource(R.string.weldcrm_records_lifecycle_evangelist)
    null, "" -> ""
    else -> stage
}

/** A built-in status's own label; the workspace's statuses carry theirs. */
@Composable
fun builtInStatusLabel(value: String): String = when (value) {
    "prospect" -> stringResource(R.string.weldcrm_status_prospect)
    "active" -> stringResource(R.string.weldcrm_status_active)
    "inactive" -> stringResource(R.string.weldcrm_status_inactive)
    "churned" -> stringResource(R.string.weldcrm_status_churned)
    "blacklisted" -> stringResource(R.string.weldcrm_status_blacklisted)
    "lead" -> stringResource(R.string.weldcrm_status_lead)
    "customer" -> stringResource(R.string.weldcrm_status_customer)
    "archived" -> stringResource(R.string.weldcrm_status_archived)
    else -> value.replace('_', ' ').replaceFirstChar { it.titlecase() }
}

/**
 * The status choices as the platform shows them: the workspace's
 * (`/api/customer-statuses`, the built-in ones among them unless it deleted
 * them) when it has any, else the built-in five.
 */
@Composable
fun statusOptions(custom: List<StatusOption>?): List<SheetOption> =
    if (!custom.isNullOrEmpty()) {
        custom.map { SheetOption(it.value, statusLabel(it), hexColor(it.color)) }
    } else {
        CrmLogic.BUILT_IN_STATUSES.map { (value, color) -> SheetOption(value, builtInStatusLabel(value), hexColor(color)) }
    }

/** A workspace status's label: a built-in one in the user's language while the workspace keeps the name it started with. */
@Composable
fun statusLabel(status: StatusOption): String =
    if (CrmLogic.isUnrenamedBuiltIn(status.value, status.label)) builtInStatusLabel(status.value) else status.label

@Composable
fun dealStatusLabel(status: String): String = when (status) {
    "won" -> stringResource(R.string.weldcrm_deals_statuses_won)
    "lost" -> stringResource(R.string.weldcrm_deals_statuses_lost)
    "abandoned" -> stringResource(R.string.weldcrm_deals_statuses_abandoned)
    else -> stringResource(R.string.weldcrm_deals_statuses_open)
}

fun dealStatusColor(status: String): Color = Color(
    when (status) {
        "won" -> 0xFF10B981
        "lost" -> 0xFFEF4444
        "abandoned" -> 0xFF9CA3AF
        else -> 0xFF3B82F6
    },
)

@Composable
fun activityTypeLabel(type: String): String = when (type) {
    "call" -> stringResource(R.string.weldcrm_activity_types_call)
    "email" -> stringResource(R.string.weldcrm_activity_types_email)
    "meeting" -> stringResource(R.string.weldcrm_activity_types_meeting)
    "note" -> stringResource(R.string.weldcrm_activity_types_note)
    "task" -> stringResource(R.string.weldcrm_activity_types_task)
    "sms" -> stringResource(R.string.weldcrm_activity_types_sms)
    "linkedin" -> stringResource(R.string.weldcrm_activity_types_linkedin)
    "demo" -> stringResource(R.string.weldcrm_activity_types_demo)
    "presentation" -> stringResource(R.string.weldcrm_activity_types_presentation)
    else -> type.replaceFirstChar { it.titlecase() }
}

@Composable
fun sequenceStatusLabel(status: String): String = when (status) {
    "draft" -> stringResource(R.string.weldcrm_sequences_status_draft)
    "active" -> stringResource(R.string.weldcrm_sequences_status_active)
    "paused" -> stringResource(R.string.weldcrm_sequences_status_paused)
    "archived" -> stringResource(R.string.weldcrm_sequences_status_archived)
    else -> status
}

fun sequenceStatusColor(status: String): Color = Color(
    when (status) {
        "active" -> 0xFF10B981
        "paused" -> 0xFFF59E0B
        "archived" -> 0xFF9CA3AF
        else -> 0xFF6B7280
    },
)

@Composable
fun enrollmentStatusLabel(status: String): String = when (status) {
    "active" -> stringResource(R.string.weldcrm_sequences_enrollment_status_active)
    "completed" -> stringResource(R.string.weldcrm_sequences_enrollment_status_completed)
    "failed" -> stringResource(R.string.weldcrm_sequences_enrollment_status_failed)
    "paused" -> stringResource(R.string.weldcrm_sequences_enrollment_status_paused)
    "pending" -> stringResource(R.string.weldcrm_sequences_enrollment_status_pending)
    "unenrolled" -> stringResource(R.string.weldcrm_sequences_enrollment_status_unenrolled)
    else -> status
}

fun enrollmentStatusColor(status: String): Color = Color(
    when (status) {
        "active" -> 0xFF3B82F6
        "completed" -> 0xFF10B981
        "failed" -> 0xFFEF4444
        "paused" -> 0xFFF59E0B
        else -> 0xFF9CA3AF
    },
)

@Composable
fun meetingStatusLabel(status: String): String = when (status) {
    "scheduled" -> stringResource(R.string.weldcrm_records_meeting_status_scheduled)
    "in_progress" -> stringResource(R.string.weldcrm_records_meeting_status_in_progress)
    "completed" -> stringResource(R.string.weldcrm_records_meeting_status_completed)
    "cancelled" -> stringResource(R.string.weldcrm_records_meeting_status_cancelled)
    else -> status
}

@Composable
fun attendeesText(count: Int): String = pluralStringResource(R.plurals.weldcrm_records_attendees, count, count)
