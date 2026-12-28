package com.weldsuite.weldflow

import kotlinx.coroutines.async
import kotlinx.coroutines.coroutineScope
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.update
import org.weldsuite.api.weldflow.apis.DefaultApi
import org.weldsuite.api.weldflow.models.ConvertBoardRequest
import org.weldsuite.api.weldflow.models.CreateLabelRequest
import org.weldsuite.api.weldflow.models.CreateTaskRequest
import org.weldsuite.api.weldflow.models.CreateTimeEntryRequest
import org.weldsuite.api.weldflow.models.StartTimerRequest
import org.weldsuite.api.weldflow.models.StopTimerRequest
import org.weldsuite.api.weldflow.models.UpdateTaskRequest
import org.weldsuite.api.weldflow.models.UpdateTaskStatusRequest
import org.weldsuite.core.AppEnvironment
import org.weldsuite.core.api.apiCall
import org.weldsuite.core.api.apiCallNoContent
import java.time.LocalDate
import java.time.ZoneId
import org.weldsuite.api.weldflow.models.BoardSummary as ApiBoard
import org.weldsuite.api.weldflow.models.Label as ApiLabel
import org.weldsuite.api.weldflow.models.Project as ApiProject
import org.weldsuite.api.weldflow.models.ProjectMember as ApiMember
import org.weldsuite.api.weldflow.models.Sprint as ApiSprint
import org.weldsuite.api.weldflow.models.Stage as ApiStage
import org.weldsuite.api.weldflow.models.Task as ApiTask
import org.weldsuite.api.weldflow.models.TimeEntry as ApiTimeEntry
import org.weldsuite.api.weldflow.models.Timer as ApiTimer

/** The filters of a page of projects. */
data class ProjectQuery(val search: String? = null, val status: String? = null, val isActive: Boolean? = null)

/** The filters of a page of the signed-in person's tasks. */
data class MyTaskQuery(
    val search: String? = null,
    val status: String? = null,
    val excludeStatus: String? = null,
    val dueDateBucket: String? = null,
)

/**
 * WeldFlow's calls. The generated API types are mapped to the app's own
 * models here and nowhere else, so a rename in the generated code stays in
 * this file. Every write bumps [changes], which the screens on the stack
 * watch to reload (the Expo app refreshed all of WeldFlow after a write), and
 * the running timer is kept here for every screen that shows it.
 */
class FlowRepository(private val env: AppEnvironment) {
    private val api: DefaultApi get() = env.api.create()

    private val changeCount = MutableStateFlow(0)

    /** Bumped after every write. */
    val changes: StateFlow<Int> = changeCount.asStateFlow()

    private val timerState = MutableStateFlow<TimerState>(TimerState.Unknown)

    /** The running timer, once read. */
    val timer: StateFlow<TimerState> = timerState.asStateFlow()

    private var timerReadAt = 0L

    /** A cache of labels for the signed-in workspace, refreshed when one is created. */
    private var labelCache: List<TaskLabel>? = null

    /** Another workspace: nothing of the last one stays. */
    fun clear() {
        timerState.value = TimerState.Unknown
        timerReadAt = 0L
        labelCache = null
    }

    private fun changed() = changeCount.update { it + 1 }

    // ── projects ────────────────────────────────────────────────────────────

    suspend fun projects(query: ProjectQuery, limit: Int, cursor: String?): Page<Project> {
        val page = apiCall {
            api.listProjects(limit = limit, cursor = cursor, search = query.search, status = query.status, isActive = query.isActive)
        }
        return Page(page.data.map(::project), page.pagination.totalCount, page.pagination.hasMore, page.pagination.cursor)
    }

    suspend fun project(id: String): Project = project(apiCall { api.getProject(id = id) }.data)

    // ── tasks ───────────────────────────────────────────────────────────────

    /**
     * A project's top-level tasks. The first page is offset-paged
     * (`pageSize`), the next ones keyset-paged (`limit` and the previous
     * page's `cursor`), so both sizes go with every call.
     */
    suspend fun projectTasks(projectId: String, status: String?, cursor: String?): Page<TaskItem> {
        val page = apiCall {
            api.listProjectTasks(
                projectId = projectId,
                status = status,
                pageSize = FlowLogic.TASKS_PAGE,
                limit = FlowLogic.TASKS_PAGE,
                cursor = cursor,
            )
        }
        return Page(page.data.map(::task), page.pagination.totalCount, page.pagination.hasMore, page.pagination.cursor)
    }

    /**
     * The project's active sprint with the board's columns, all its items and
     * the epics they name. Without a sprint (or in a project that doesn't use
     * them) the rest isn't asked for.
     */
    suspend fun sprintBoard(projectId: String): SprintBoard = coroutineScope {
        val delivery = async { project(projectId).delivery }
        val active = async { apiCall { api.listSprints(projectId = projectId, status = "active", limit = 1) }.data.firstOrNull()?.let(::sprint) }
        val sprint = active.await()?.takeIf { delivery.await().usesSprints } ?: return@coroutineScope SprintBoard(delivery.await(), sprint = null)
        val stages = async { apiCall { api.listProjectStages(projectId = projectId) }.data.sortedBy { it.position }.map(::stage) }
        val epics = async { apiCall { api.listEpics(projectId = projectId) }.data.associate { it.id to it.title } }
        SprintBoard(delivery.await(), sprint, stages.await(), sprintItems(projectId, sprint.id), epics.await())
    }

    private suspend fun sprintItems(projectId: String, sprintId: String): List<TaskItem> {
        var items = emptyList<TaskItem>()
        var cursor: String? = null
        repeat(FlowLogic.SPRINT_MAX_PAGES) {
            val page = apiCall {
                api.listProjectTasks(
                    projectId = projectId,
                    sprintId = sprintId,
                    pageSize = FlowLogic.SPRINT_PAGE,
                    limit = FlowLogic.SPRINT_PAGE,
                    cursor = cursor,
                )
            }
            items = FlowLogic.merge(items, page.data.map(::task), TaskItem::id)
            cursor = page.pagination.cursor
            if (!page.pagination.hasMore || cursor == null) return items
        }
        return items
    }

    /** Moves a task to a board column; the server gives it that column's status. */
    suspend fun moveTask(taskId: String, stageId: String) {
        apiCall { api.updateTask(id = taskId, updateTaskRequest = UpdateTaskRequest(stageId = stageId)) }
        changed()
    }

    /** The signed-in person's tasks; offset-paged from page 1. */
    suspend fun myTasks(query: MyTaskQuery, page: Int, pageSize: Int): Page<TaskItem> {
        val answer = apiCall {
            api.listMyTasks(
                page = page,
                pageSize = pageSize,
                search = query.search,
                status = query.status,
                excludeStatus = query.excludeStatus,
                dueDateBucket = query.dueDateBucket,
            )
        }
        return Page(answer.data.map(::task), answer.pagination.totalCount, answer.pagination.hasMore, null)
    }

    suspend fun task(id: String): TaskItem = task(apiCall { api.getTask(id = id) }.data)

    suspend fun subtasks(id: String): List<TaskItem> = apiCall { api.listSubtasks(id = id) }.data.map(::task)

    suspend fun members(projectId: String): List<ProjectMember> =
        apiCall { api.listProjectMembers(projectId = projectId) }.data.map(::member)

    suspend fun setStatus(taskId: String, status: String) {
        apiCall { api.updateTaskStatus(id = taskId, updateTaskStatusRequest = UpdateTaskStatusRequest(status = status)) }
        changed()
    }

    /** A new task in [projectId]; empty fields are left out, as the Expo app sends it. */
    suspend fun createTask(projectId: String, draft: TaskDraft, labels: List<TaskLabel>): String {
        val created = apiCall { api.createTask(projectId = projectId, createTaskRequest = createRequest(draft, labels)) }.data
        changed()
        return created.id
    }

    /** Saves an edit. Labels and assignees always go, so removing the last one sticks. */
    suspend fun updateTask(taskId: String, draft: TaskDraft, labels: List<TaskLabel>) {
        apiCall { api.updateTask(id = taskId, updateTaskRequest = updateRequest(draft, labels)) }
        changed()
    }

    // ── labels ──────────────────────────────────────────────────────────────

    suspend fun labels(force: Boolean = false): List<TaskLabel> {
        labelCache?.takeIf { !force }?.let { return it }
        val list = apiCall { api.listLabels(limit = FlowLogic.LABELS_LIMIT) }.data.map(::label)
        labelCache = list
        return list
    }

    fun cachedLabels(): List<TaskLabel>? = labelCache

    suspend fun createLabel(name: String, color: String): TaskLabel {
        val created = apiCall { api.createLabel(createLabelRequest = CreateLabelRequest(name = name.trim(), color = color)) }.data
        val made = TaskLabel(created.id, created.name, created.color)
        labelCache = (labelCache ?: emptyList()) + made
        return made
    }

    // ── time ────────────────────────────────────────────────────────────────

    /**
     * The running timer. Read again when [force]d or once it is 30 seconds
     * old (a timer started on the web shows up then), as the Expo app.
     */
    suspend fun refreshTimer(force: Boolean = false): RunningTimer? {
        val now = System.currentTimeMillis()
        val current = timerState.value
        if (!force && current is TimerState.Known && now - timerReadAt < TIMER_STALE_MS) return current.timer
        val timer = apiCall { api.getRunningTimer() }.data?.let(::timer)
        timerState.value = TimerState.Known(timer)
        timerReadAt = now
        return timer
    }

    suspend fun startTimer(projectId: String, taskId: String) {
        try {
            val started = apiCall { api.startTimer(startTimerRequest = StartTimerRequest(projectId = projectId, taskId = taskId)) }.data
            timerState.value = TimerState.Known(timer(started))
            timerReadAt = System.currentTimeMillis()
            changed()
        } catch (error: Exception) {
            // 409: one was started elsewhere meanwhile; show that one.
            runCatching { refreshTimer(force = true) }
            throw error
        }
    }

    /** Stops the timer; it becomes a draft time entry. The minutes it ran. */
    suspend fun stopTimer(zone: ZoneId = ZoneId.systemDefault()): Double {
        try {
            val stopped = apiCall { api.stopTimer(stopTimerRequest = StopTimerRequest(timeZone = zone.id)) }.data
            timerState.value = TimerState.Known(null)
            timerReadAt = System.currentTimeMillis()
            changed()
            return FlowLogic.minutes(stopped.duration)
        } catch (error: Exception) {
            runCatching { refreshTimer(force = true) }
            throw error
        }
    }

    suspend fun discardTimer() {
        apiCallNoContent { api.discardTimer() }
        timerState.value = TimerState.Known(null)
        timerReadAt = System.currentTimeMillis()
        changed()
    }

    /** The signed-in person's entries on a task, or in a range of days. */
    suspend fun timeEntries(taskId: String? = null, from: LocalDate? = null, to: LocalDate? = null): List<TimeEntry> =
        apiCall {
            api.listTimeEntries(
                taskId = taskId,
                fromDate = from?.toString(),
                toDate = to?.toString(),
                limit = FlowLogic.TIME_LIMIT,
            )
        }.data.mapNotNull(::timeEntry)

    suspend fun logTime(projectId: String, taskId: String, day: LocalDate, minutes: Int, note: String) {
        apiCall {
            api.createTimeEntry(
                createTimeEntryRequest = CreateTimeEntryRequest(
                    date = day.toString(),
                    duration = minutes,
                    projectId = projectId,
                    taskId = taskId,
                    description = note.trim().takeIf { it.isNotEmpty() },
                ),
            )
        }
        changed()
    }

    // ── boards ──────────────────────────────────────────────────────────────

    suspend fun boards(projectId: String): List<Board> =
        apiCall { api.listProjectBoards(projectId = projectId, limit = FlowLogic.BOARDS_LIMIT) }.data.map(::board)

    /**
     * A board drawn as SVG. An old WeldFlow whiteboard nobody opened since
     * WeldBoard is made a board first, as the web app does (someone who may
     * only view it gets the error).
     */
    suspend fun boardImage(boardId: String, legacy: Boolean): BoardImage {
        if (legacy) apiCall { api.convertBoard(convertBoardRequest = ConvertBoardRequest(whiteboardId = boardId)) }
        val render = apiCall { api.renderBoard(id = boardId, width = FlowLogic.BOARD_RENDER_WIDTH) }.data
        return BoardImage(render.svg, render.elements, render.drawn)
    }

    sealed interface TimerState {
        data object Unknown : TimerState
        data class Known(val timer: RunningTimer?) : TimerState
    }

    companion object {
        private const val TIMER_STALE_MS = 30_000L

        fun project(api: ApiProject) = Project(
            id = api.id,
            name = api.name,
            code = api.code?.takeIf { it.isNotBlank() },
            description = api.description?.takeIf { it.isNotBlank() },
            status = api.status,
            color = api.color,
            endDate = api.endDate,
            totalTasks = api.totalTasks,
            completedTasks = api.completedTasks,
            openTasks = api.openTasks,
            progress = FlowLogic.progress(api.progress),
            delivery = api.settings?.delivery.let { delivery ->
                Delivery(
                    approach = delivery?.approach ?: "tasklist",
                    userStories = delivery?.itemTypes?.naming == "story",
                    featureLevel = delivery?.itemTypes?.featureLevel ?: false,
                )
            },
        )

        fun sprint(api: ApiSprint) = Sprint(api.id, api.name, api.goal?.takeIf { it.isNotBlank() }, api.startDate, api.endDate)

        fun stage(api: ApiStage) = Stage(api.id, api.name, api.color, api.systemStatus)

        fun task(api: ApiTask) = TaskItem(
            id = api.id,
            title = api.title,
            status = api.status,
            priority = api.priority,
            projectId = api.projectId ?: api.project?.id,
            projectName = api.project?.name,
            number = api.number,
            description = api.description?.takeIf { it.isNotBlank() },
            labels = api.labels.orEmpty(),
            tags = api.tags.orEmpty().filter { it.isNotBlank() },
            assigneeId = api.assigneeId?.takeIf { it.isNotBlank() },
            assigneeIds = api.assigneeIds.orEmpty().filter { it.isNotBlank() },
            assignees = (api.assignees?.takeIf { it.isNotEmpty() } ?: listOfNotNull(api.assignee))
                .map { TaskPerson(it.id, it.name, it.email, it.avatar) },
            startDate = api.startDate,
            dueDate = api.dueDate,
            estimatedHours = api.estimatedHours?.takeIf { it.isNotBlank() },
            subtaskCount = api.subtaskCount ?: 0,
            completedSubtaskCount = api.completedSubtaskCount ?: 0,
            parentTaskId = api.parentTaskId?.takeIf { it.isNotBlank() },
            type = api.type,
            storyPoints = api.storyPoints,
            epicId = api.epicId?.takeIf { it.isNotBlank() },
            stageId = api.stageId?.takeIf { it.isNotBlank() },
        )

        fun member(api: ApiMember) = ProjectMember(api.id, api.userId, api.user?.name, api.user?.email)

        fun label(api: ApiLabel) = TaskLabel(api.id, api.name, api.color)

        fun timer(api: ApiTimer): RunningTimer? {
            val started = FlowLogic.instant(api.startedAt) ?: return null
            return RunningTimer(api.id, started, api.projectId, api.taskId, api.description?.takeIf { it.isNotBlank() })
        }

        /** An entry, or null when its day can't be read. */
        fun timeEntry(api: ApiTimeEntry): TimeEntry? {
            val day = FlowLogic.day(api.date) ?: return null
            return TimeEntry(
                id = api.id,
                date = day,
                minutes = FlowLogic.minutes(api.duration),
                projectId = api.projectId,
                taskId = api.taskId,
                taskTitle = api.task?.title?.takeIf { it.isNotBlank() },
                description = api.description?.takeIf { it.isNotBlank() },
            )
        }

        fun board(api: ApiBoard) = Board(api.id, api.name, api.legacy, FlowLogic.instant(api.updatedAt))

        /** The create request: empty fields left out, `type` task, billable, the first assignee also as `assigneeId`. */
        fun createRequest(draft: TaskDraft, labels: List<TaskLabel>): CreateTaskRequest {
            val labelIds = FlowLogic.resolveLabelIds(draft.labels, labels)
            return CreateTaskRequest(
                title = draft.title.trim(),
                description = draft.description.trim().takeIf { it.isNotEmpty() },
                status = draft.status,
                priority = draft.priority,
                type = "task",
                startDate = draft.startDate?.toString(),
                dueDate = draft.dueDate?.toString(),
                estimatedHours = draft.estimatedHours.trim().takeIf { it.isNotEmpty() },
                labels = labelIds.takeIf { it.isNotEmpty() },
                assigneeId = draft.assigneeIds.firstOrNull(),
                assigneeIds = draft.assigneeIds.takeIf { it.isNotEmpty() },
                isBillable = true,
            )
        }

        /**
         * The update request. Labels and assignees always go; an empty
         * description, date or estimate is left out, as the Expo app sends it
         * (the server keeps what it had).
         */
        fun updateRequest(draft: TaskDraft, labels: List<TaskLabel>) = UpdateTaskRequest(
            title = draft.title.trim(),
            description = draft.description.trim().takeIf { it.isNotEmpty() },
            status = draft.status,
            priority = draft.priority,
            startDate = draft.startDate?.toString(),
            dueDate = draft.dueDate?.toString(),
            estimatedHours = draft.estimatedHours.trim().takeIf { it.isNotEmpty() },
            labels = FlowLogic.resolveLabelIds(draft.labels, labels),
            assigneeId = draft.assigneeIds.firstOrNull(),
            assigneeIds = draft.assigneeIds,
        )
    }
}
