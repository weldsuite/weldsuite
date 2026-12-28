package com.weldsuite.weldflow

import java.time.DayOfWeek
import java.time.Instant
import java.time.LocalDate
import java.time.OffsetDateTime
import java.time.ZoneId
import java.time.temporal.ChronoUnit
import java.time.temporal.TemporalAdjusters
import kotlin.math.max
import kotlin.math.roundToInt
import org.weldsuite.core.WorkspaceClock

/**
 * WeldFlow's rules, free of Android so they are unit-tested: the paging
 * sizes, dates, colours, labels and assignees, the task form, time tracking,
 * the board viewer, and where a link or a notification opens. The same rules
 * as the Expo app (`lib/` there), and as `FlowLogic.swift` on iOS.
 */
object FlowLogic {
    /** Projects per page (`GET /api/projects`). */
    const val PROJECTS_PAGE = 25

    /** Projects per page in the "pick a project" sheet. */
    const val PICKER_PAGE = 50

    /** Tasks per page, in a project and in My tasks. */
    const val TASKS_PAGE = 50

    /** Tasks per page of the sprint board, which loads the whole sprint: the API's cap. */
    const val SPRINT_PAGE = 200

    /** Most pages the sprint board loads. */
    const val SPRINT_MAX_PAGES = 10

    /** Whiteboards of a project: one page of up to this many. */
    const val BOARDS_LIMIT = 100

    /** Labels the task form offers. */
    const val LABELS_LIMIT = 100

    /** A week of time entries, or a task's, fits one page: the API's cap. */
    const val TIME_LIMIT = 500

    /** Width the board is drawn at; the viewer scales it. */
    const val BOARD_RENDER_WIDTH = 2048

    /** Pause after typing in a search field before the list reloads. */
    const val SEARCH_DEBOUNCE_MS = 300L

    /** Statuses "open" leaves out, on Home and My tasks. */
    const val OPEN_EXCLUDED = "done,cancelled"

    /** Longest entry "Log time" takes: one day. */
    const val MAX_LOGGED_MINUTES = 24 * 60

    /** Days "Log time" offers: today and the six before. */
    const val LOGGABLE_DAYS = 7

    /** The task statuses, in the order the status sheet lists them. */
    val TASK_STATUSES = listOf("backlog", "todo", "in_progress", "review", "testing", "done", "cancelled")

    /** The priorities the task form offers. */
    val FORM_PRIORITIES = listOf("critical", "high", "medium", "low", "none")

    /** My tasks' filters: `open` is everything not done or cancelled. */
    val MY_TASK_FILTERS = listOf("open", "todo", "in_progress", "review", "done")

    /** A project's task filters: `all`, or one status. */
    val PROJECT_TASK_FILTERS = listOf("all", "todo", "in_progress", "review", "done")

    /** The projects list's filters, as the server's status filter takes them. */
    val PROJECT_FILTERS = listOf("all", "Planning", "Active", "OnHold", "Completed")

    /** Estimate presets in hours, as the platform's duration popover (15 minutes to 8 hours). */
    val HOUR_PRESETS = listOf("0.25", "0.5", "0.75", "1", "1.5", "2", "4", "8")

    /** The colours a new label can take; blue first picked. */
    val LABEL_COLORS = listOf("#ef4444", "#f97316", "#f59e0b", "#22c55e", "#3b82f6", "#8b5cf6", "#ec4899", "#6b7280")
    const val DEFAULT_LABEL_COLOR = "#3b82f6"

    /** The colour of a board column without one, as the platform's. */
    const val STAGE_RGB = 0x94A3B8

    /** Zoom steps of the board viewer: 1 is the board fitted to the screen's width. */
    val BOARD_ZOOMS = listOf(1.0, 1.5, 2.0, 3.0, 4.0)

    // ── paging ──────────────────────────────────────────────────────────────

    /** Pages joined in order, a row already seen dropped (a keyset page whose cursor row was deleted repeats page 1). */
    fun <T> merge(current: List<T>, next: List<T>, id: (T) -> String): List<T> {
        val seen = current.mapTo(HashSet(), id)
        return current + next.filter { seen.add(id(it)) }
    }

    /** My tasks' query for a filter: `status`, `excludeStatus`. */
    fun myTaskStatus(filter: String): Pair<String?, String?> =
        if (filter == "open") null to OPEN_EXCLUDED else filter to null

    // ── dates ───────────────────────────────────────────────────────────────

    /** A task's or project's date as a day in the workspace's time zone ([WorkspaceClock.day]). */
    fun day(text: String?, zone: ZoneId = WorkspaceClock.zone): LocalDate? = WorkspaceClock.day(text, zone)

    /**
     * Whether a task is overdue: its due day has passed, and it isn't done or
     * cancelled. The server's `dueDateBucket=overdue` rule, so a row and the
     * Overdue count agree.
     */
    fun isOverdue(dueDate: String?, status: String?, today: LocalDate = WorkspaceClock.today()): Boolean {
        if (status == "done" || status == "cancelled") return false
        val due = day(dueDate) ?: return false
        return due.isBefore(today)
    }

    /** A timestamp as an instant; null for anything else. */
    fun instant(text: String?): Instant? {
        val value = text?.trim()?.takeIf { it.isNotEmpty() } ?: return null
        return runCatching { OffsetDateTime.parse(value).toInstant() }.getOrNull()
            ?: runCatching { Instant.parse(value) }.getOrNull()
    }

    // ── rows ────────────────────────────────────────────────────────────────

    /** The non-empty parts of a row's subtitle, joined with " · ". */
    fun joinSubtitle(vararg parts: String?): String? =
        parts.filterNot { it.isNullOrBlank() }.filterNotNull().takeIf { it.isNotEmpty() }?.joinToString(" · ")

    /** A task's number as the platform shows it: the bare number. */
    fun taskNumber(number: Int?): String? = number?.toString()

    /** `"42.5"` → 42 (rounded for the row's percentage); 0 for anything else. */
    fun progress(text: String?): Double = text?.trim()?.toDoubleOrNull()?.takeIf { it.isFinite() } ?: 0.0

    /** A whole percentage, as the rows show it. */
    fun percent(value: Double): String = value.roundToInt().toString()

    // ── colours ─────────────────────────────────────────────────────────────

    /** The 500 shades the web app's project colour picker stores as `bg-<name>-500`. */
    private val TAILWIND_500 = mapOf(
        "red" to 0xEF4444, "pink" to 0xEC4899, "purple" to 0xA855F7, "indigo" to 0x6366F1,
        "blue" to 0x3B82F6, "cyan" to 0x06B6D4, "teal" to 0x14B8A6, "green" to 0x22C55E,
        "yellow" to 0xEAB308, "orange" to 0xF97316, "amber" to 0xF59E0B, "gray" to 0x6B7280,
    )

    /** WeldFlow's coral, for a project without a colour the app can read. */
    const val BRAND_RGB = 0xE84C3D

    /**
     * A stored project or label colour as `0xRRGGBB`: hex (`#abc`,
     * `#aabbcc`, `#aabbccdd`) or a Tailwind `bg-<name>-500` class; anything
     * else is [fallback].
     */
    fun colorRgb(value: String?, fallback: Int = BRAND_RGB): Int {
        val color = value?.trim().orEmpty()
        Regex("^#([0-9a-fA-F]{3}|[0-9a-fA-F]{6}|[0-9a-fA-F]{8})$").find(color)?.let { match ->
            val hex = match.groupValues[1]
            val six = if (hex.length == 3) hex.map { "$it$it" }.joinToString("") else hex.take(6)
            return six.toInt(16)
        }
        val name = Regex("^(?:bg-)?([a-z]+)-500$").find(color)?.groupValues?.get(1)
        return name?.let { TAILWIND_500[it] } ?: fallback
    }

    // ── assignees and labels ────────────────────────────────────────────────

    /** A person's name, else their email, else their id. */
    private fun personLabel(name: String?, email: String?, id: String): String =
        name?.takeIf { it.isNotBlank() } ?: email?.takeIf { it.isNotBlank() } ?: id

    /** The ids a task is assigned to: `assigneeIds`, else `assigneeId`. */
    fun assigneeIds(task: TaskItem): List<String> = when {
        task.assigneeIds.isNotEmpty() -> task.assigneeIds
        task.assigneeId != null -> listOf(task.assigneeId)
        else -> emptyList()
    }

    /**
     * Whom a task is assigned to, by name: the server's enriched people,
     * else the project members, else the ids. Null when unassigned.
     */
    fun assigneeDisplay(task: TaskItem, members: List<ProjectMember>): String? {
        if (task.assignees.isNotEmpty()) {
            return task.assignees.map { personLabel(it.name, it.email, it.id) }.filter { it.isNotEmpty() }
                .takeIf { it.isNotEmpty() }?.joinToString(", ")
        }
        val ids = assigneeIds(task)
        if (ids.isEmpty()) return null
        return ids.joinToString(", ") { id ->
            val member = members.firstOrNull { it.userId == id }
            personLabel(member?.name, member?.email, id)
        }
    }

    /** A member's name in the assignee sheet: name, else email, else the user id. */
    fun memberName(member: ProjectMember): String = personLabel(member.name, member.email, member.userId)

    /**
     * The entries stored on a task as label ids: an id stays, a label name
     * (written by an older build) becomes that label's id, anything else is
     * kept, so a save before the labels load never drops one.
     */
    fun resolveLabelIds(stored: List<String>, labels: List<TaskLabel>): List<String> {
        val ids = labels.mapTo(HashSet()) { it.id }
        val byName = LinkedHashMap<String, String>()
        labels.forEach { byName.putIfAbsent(it.name, it.id) }
        val resolved = ArrayList<String>()
        for (entry in stored) {
            val id = if (entry in ids) entry else byName[entry] ?: entry
            if (id !in resolved) resolved += id
        }
        return resolved
    }

    /** The labels with these ids, in the labels' order. */
    fun labelsFor(ids: List<String>, labels: List<TaskLabel>): List<TaskLabel> = labels.filter { it.id in ids }

    /** Why a new label's name can't be used: empty, or a label already has it (any case). Null when it can. */
    fun newLabelProblem(name: String, labels: List<TaskLabel>): LabelProblem? {
        val trimmed = name.trim()
        if (trimmed.isEmpty()) return LabelProblem.EMPTY
        return if (labels.any { it.name.equals(trimmed, ignoreCase = true) }) LabelProblem.DUPLICATE else null
    }

    enum class LabelProblem { EMPTY, DUPLICATE }

    fun <T> toggle(list: List<T>, item: T): List<T> = if (item in list) list - item else list + item

    // ── the task form ───────────────────────────────────────────────────────

    /** A custom estimate as typed (`"2.5"`, `"2,5"`): the hours, empty for none, null when it isn't a number. */
    fun parseHours(text: String): String? {
        val trimmed = text.trim().replace(',', '.')
        if (trimmed.isEmpty()) return ""
        val value = trimmed.toDoubleOrNull() ?: return null
        return if (value.isFinite() && value >= 0) trimmed else null
    }

    /** An estimate as the form shows it. */
    sealed interface HoursText {
        data object NotSet : HoursText
        data class Minutes(val minutes: Int) : HoursText
        data object OneHour : HoursText
        data class Hours(val hours: String) : HoursText
        data class Raw(val text: String) : HoursText
    }

    fun hoursText(raw: String): HoursText {
        val value = raw.trim()
        if (value.isEmpty()) return HoursText.NotSet
        val number = value.toDoubleOrNull() ?: return HoursText.Raw(value)
        return when {
            number in listOf(0.25, 0.5, 0.75) && value in HOUR_PRESETS -> HoursText.Minutes((number * 60).roundToInt())
            number == 1.0 -> HoursText.OneHour
            else -> HoursText.Hours(trimNumber(number))
        }
    }

    /** `1.50` → `1.5`, `2.0` → `2`. */
    fun trimNumber(value: Double): String =
        if (value == value.toLong().toDouble()) value.toLong().toString() else value.toBigDecimal().stripTrailingZeros().toPlainString()

    /** The form's values for an existing task. */
    fun draftOf(task: TaskItem): TaskDraft = TaskDraft(
        title = task.title,
        description = task.description.orEmpty(),
        status = task.status,
        priority = task.priority,
        startDate = day(task.startDate),
        dueDate = day(task.dueDate),
        estimatedHours = task.estimatedHours?.let { raw -> raw.toDoubleOrNull()?.let(::trimNumber) ?: raw }.orEmpty(),
        labels = task.labels,
        assigneeIds = assigneeIds(task),
    )

    /** Whether an estimate is one of the presets (the hours sheet opens on the list) or custom. */
    fun isPresetHours(raw: String): Boolean = raw.isEmpty() || raw in HOUR_PRESETS

    // ── time tracking ───────────────────────────────────────────────────────

    /** The Monday-to-Sunday week holding [day]. */
    fun weekOf(day: LocalDate): ClosedRange<LocalDate> {
        val monday = day.with(TemporalAdjusters.previousOrSame(DayOfWeek.MONDAY))
        return monday..monday.plusDays(6)
    }

    /** A running timer as a clock: "4:07", "1:04:07". */
    fun elapsed(startedAt: Instant, now: Instant): String {
        val total = max(0L, (now.toEpochMilli() - startedAt.toEpochMilli()) / 1000)
        val hours = total / 3600
        val minutes = (total % 3600) / 60
        val seconds = (total % 60).toString().padStart(2, '0')
        return if (hours == 0L) "$minutes:$seconds" else "$hours:${minutes.toString().padStart(2, '0')}:$seconds"
    }

    /** Whole hours and the minutes left, rounded to the minute. */
    fun splitMinutes(minutes: Double): Pair<Int, Int> {
        val total = max(0, minutes.roundToInt())
        return total / 60 to total % 60
    }

    /** An entry's minutes (sent as a decimal string); 0 for anything else. */
    fun minutes(text: String?): Double = text?.trim()?.toDoubleOrNull()?.takeIf { it.isFinite() } ?: 0.0

    /** Minutes from "Log time"'s fields, or null unless a whole duration of 1 minute to 24 hours. */
    fun parseLoggedMinutes(hours: String, minutes: String): Int? {
        val h = hours.trim().ifEmpty { "0" }.toIntOrNull() ?: return null
        val m = minutes.trim().ifEmpty { "0" }.toIntOrNull() ?: return null
        if (h < 0 || m < 0) return null
        val total = h.toLong() * 60 + m
        return if (total in 1..MAX_LOGGED_MINUTES) total.toInt() else null
    }

    /** A day's entries and their total. */
    data class EntryDay(val date: LocalDate, val minutes: Double, val entries: List<TimeEntry>)

    /** Entries by day, newest first, each with its total. */
    fun groupByDay(entries: List<TimeEntry>): List<EntryDay> =
        entries.groupBy { it.date }
            .map { (date, list) -> EntryDay(date, list.sumOf { it.minutes }, list) }
            .sortedByDescending { it.date }

    /** The days "Log time" offers, today first. */
    fun loggableDays(today: LocalDate): List<LocalDate> = (0 until LOGGABLE_DAYS).map { today.minusDays(it.toLong()) }

    // ── the board viewer ────────────────────────────────────────────────────

    /** The next zoom step up ([up]) or down, staying within the steps. */
    fun nextZoom(zoom: Double, up: Boolean): Double =
        if (up) BOARD_ZOOMS.firstOrNull { it > zoom + 0.001 } ?: BOARD_ZOOMS.last()
        else BOARD_ZOOMS.lastOrNull { it < zoom - 0.001 } ?: BOARD_ZOOMS.first()

    /** The width and height an SVG's root says it has, or null. */
    fun svgSize(svg: String): Pair<Double, Double>? {
        val root = Regex("<svg\\b[^>]*>", RegexOption.IGNORE_CASE).find(svg)?.value ?: return null
        val width = Regex("\\swidth=\"([\\d.]+)\"").find(root)?.groupValues?.get(1)?.toDoubleOrNull() ?: return null
        val height = Regex("\\sheight=\"([\\d.]+)\"").find(root)?.groupValues?.get(1)?.toDoubleOrNull() ?: return null
        return if (width > 0 && height > 0) width to height else null
    }

    /**
     * The page the board viewer's web view loads: the SVG as an image
     * scaled to [zoom] times the view's width, scrolling both ways, nothing
     * else on it (no script, no links).
     */
    fun boardPage(svg: String, zoom: Double, background: String): String {
        val width = "${(zoom * 100).roundToInt()}vw"
        val encoded = java.util.Base64.getEncoder().encodeToString(svg.toByteArray(Charsets.UTF_8))
        return """
            <!doctype html><html><head><meta charset="utf-8">
            <meta name="viewport" content="width=device-width, initial-scale=1, user-scalable=yes">
            <style>html,body{margin:0;padding:0;background:$background}img{display:block;width:$width;height:auto}</style>
            </head><body><img alt="" src="data:image/svg+xml;base64,$encoded"></body></html>
        """.trimIndent()
    }

    // ── links and notifications ─────────────────────────────────────────────

    private val ID = Regex("^[A-Za-z0-9_-]+$")

    private fun String?.id(): String? = this?.trim()?.takeIf { ID.matches(it) }

    /**
     * Where a notification opens, as the Expo app: its task (`taskId`, or
     * `entityId` of a `task`), else its project (`projectId`, or the
     * `/weldflow/project/<id>` in its `actionUrl`). Null when it names neither.
     */
    fun routeForPush(values: Map<String, String>): FlowRoute? {
        val projectId = values["projectId"]?.takeIf { it.isNotBlank() }
            ?: values["actionUrl"]?.let { Regex("/weldflow/project/([^/?#]+)").find(it)?.groupValues?.get(1) }
        val project = projectId.id() ?: return null
        val taskId = values["taskId"]?.takeIf { it.isNotBlank() }
            ?: values["entityId"]?.takeIf { values["entityType"] == "task" && it.isNotBlank() }
        val task = taskId.id()
        return if (task != null) FlowRoute.Task(project, task) else FlowRoute.Project(project)
    }

    /** The task a notification is about, to keep it from popping up over that task's screen. */
    fun taskIdFromPush(values: Map<String, String>): String? = (routeForPush(values) as? FlowRoute.Task)?.taskId

    /**
     * A `weldflow://` link, as the Expo app's routes; null for another link
     * (AppAuth's `weldflow://sso-callback`) or one that names no valid id.
     */
    fun routeForLink(link: String?): FlowRoute? {
        val text = link?.trim() ?: return null
        val prefix = "weldflow://"
        if (!text.startsWith(prefix, ignoreCase = true)) return null
        val path = text.substring(prefix.length).substringBefore('#')
        val query = path.substringAfter('?', "")
        val parts = path.substringBefore('?').split('/').filter { it.isNotEmpty() && it != "(tabs)" }
        val params = query.split('&').mapNotNull { pair ->
            val kv = pair.split('=', limit = 2).takeIf { it.size == 2 } ?: return@mapNotNull null
            runCatching { java.net.URLDecoder.decode(kv[1], "UTF-8") }.getOrNull()?.let { kv[0] to it }
        }.toMap()
        return when (parts.firstOrNull()) {
            null, "index" -> FlowRoute.Home
            "projects" -> FlowRoute.Projects
            "my-tasks" -> if (params["new"] == "1") FlowRoute.PickProjectForTask else FlowRoute.MyTasks
            "more" -> FlowRoute.More
            "time" -> FlowRoute.Time
            "settings" -> if (parts.getOrNull(1) == "privacy") FlowRoute.Privacy else FlowRoute.Settings
            "project" -> parts.getOrNull(1).id()?.takeIf { parts.size == 2 }?.let { FlowRoute.Project(it) }
            "sprint" -> parts.getOrNull(1).id()?.takeIf { parts.size == 2 }?.let { FlowRoute.SprintBoard(it) }
            "boards" -> parts.getOrNull(1).id()?.takeIf { parts.size == 2 }?.let { FlowRoute.Boards(it) }
            "board" -> parts.getOrNull(1).id()?.takeIf { parts.size == 2 }
                ?.let { FlowRoute.Board(it, params["name"]?.takeIf { name -> name.isNotBlank() }, params["legacy"] == "1") }
            "task" -> when (parts.getOrNull(1)) {
                "new" -> parts.getOrNull(2).id()?.takeIf { parts.size == 3 }?.let { FlowRoute.NewTask(it) }
                "edit" -> {
                    val project = parts.getOrNull(2).id()
                    val task = parts.getOrNull(3).id()
                    if (project != null && task != null && parts.size == 4) FlowRoute.EditTask(project, task) else null
                }
                else -> {
                    val project = parts.getOrNull(1).id()
                    val task = parts.getOrNull(2).id()
                    if (project != null && task != null && parts.size == 3) FlowRoute.Task(project, task) else null
                }
            }
            else -> null
        }
    }

    /** A task status in its current spelling: older tasks and columns hold `in_review`. */
    fun taskStatusKey(status: String): String = if (status == "in_review") "review" else status

    // ── agile ───────────────────────────────────────────────────────────────

    /**
     * A task's stored `type` as an item type, by the platform's rules: a task
     * with a parent is a subtask, a feature without the feature level is a
     * story, and an empty or unknown type is a task.
     */
    fun itemType(task: TaskItem, delivery: Delivery): ItemType {
        if (task.parentTaskId != null) return ItemType.Subtask
        return when (task.type?.trim()?.lowercase()) {
            "epic" -> ItemType.Epic
            "feature" -> if (delivery.featureLevel) ItemType.Feature else ItemType.Story
            "story", "pbi", "user_story", "requirement" -> ItemType.Story
            "bug" -> ItemType.Bug
            "spike" -> ItemType.Spike
            "subtask" -> ItemType.Subtask
            else -> ItemType.Task
        }
    }

    /** The letter of an item type's badge: a story is P (PBI) or U (user story). */
    fun itemTypeLetter(type: ItemType, delivery: Delivery): String =
        if (type == ItemType.Story && delivery.userStories) "U" else type.letter

    /** The column an item is in: its own, else the first one of its status. */
    fun stageOf(item: TaskItem, stages: List<Stage>): Stage? =
        stages.firstOrNull { it.id == item.stageId } ?: stages.firstOrNull { taskStatusKey(it.status) == taskStatusKey(item.status) }

    /**
     * The sprint's items in the board's columns. An item sits in its own
     * column, else in the first one of its status, else in the first column
     * (a cancelled one is left out then). A cancelled column shows only while
     * it holds something. [userId] keeps only that person's items.
     */
    fun boardColumns(board: SprintBoard, userId: String? = null): List<BoardColumn> {
        val first = board.stages.firstOrNull() ?: return emptyList()
        val byColumn = board.items
            .filter { userId == null || userId == it.assigneeId || userId in it.assigneeIds }
            .groupBy { item ->
                stageOf(item, board.stages)?.id ?: first.id.takeIf { item.status != "cancelled" }
            }
        return board.stages
            .map { BoardColumn(it, byColumn[it.id].orEmpty()) }
            .filter { it.stage.status != "cancelled" || it.items.isNotEmpty() }
    }

    /** What is done of the sprint, cancelled items left out. */
    fun sprintProgress(items: List<TaskItem>): SprintProgress {
        val counted = items.filter { it.status != "cancelled" }
        val done = counted.filter { it.status == "done" }
        val total = counted.sumOf { it.storyPoints ?: 0 }
        return if (total > 0) SprintProgress(done.sumOf { it.storyPoints ?: 0 }, total, inPoints = true) else SprintProgress(done.size, counted.size, inPoints = false)
    }

    /** Which day of the sprint it is (from 1) of how many; null without dates. */
    fun sprintDay(sprint: Sprint, today: LocalDate = WorkspaceClock.today()): Pair<Int, Int>? {
        val start = day(sprint.startDate) ?: return null
        val end = day(sprint.endDate)?.takeIf { !it.isBefore(start) } ?: return null
        val total = ChronoUnit.DAYS.between(start, end).toInt() + 1
        return (ChronoUnit.DAYS.between(start, today).toInt() + 1).coerceIn(1, total) to total
    }

    /** Whether a column still has the English name the server gives a new project's: it then shows in the app's language. */
    fun isDefaultStage(stage: Stage): Boolean = stage.name.trim().lowercase() == DEFAULT_STAGE_NAMES[taskStatusKey(stage.status)]

    private val DEFAULT_STAGE_NAMES = mapOf(
        "backlog" to "backlog",
        "todo" to "to do",
        "in_progress" to "in progress",
        "review" to "in review",
        "testing" to "testing",
        "done" to "done",
        "cancelled" to "cancelled",
    )

    // ── status ──────────────────────────────────────────────────────────────

    /** A project status in one spelling: `On Hold`, `OnHold` and `on_hold` are all `onhold`. */
    fun projectStatusKey(status: String): String = status.lowercase().filter { it.isLetter() }
}
