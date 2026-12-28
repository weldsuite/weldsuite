package com.weldsuite.weldflow

import java.time.Instant
import java.time.LocalDate

/** A project, as the lists and the project screen show it. */
data class Project(
    val id: String,
    val name: String,
    val code: String?,
    val description: String?,
    /** As stored: `Planning`, `Active`, `On Hold`, `Completed`, `Cancelled`, `Closed`. */
    val status: String,
    val color: String?,
    val endDate: String?,
    val totalTasks: Int,
    val completedTasks: Int,
    val openTasks: Int,
    /** 0 to 100. */
    val progress: Double,
    val delivery: Delivery = Delivery(),
)

/** How a project delivers (its web settings): it decides whether items show their type and whether there is a sprint board. */
data class Delivery(
    /** `tasklist`, `predictive`, `scrum`, `kanban` or `hybrid`. */
    val approach: String = "tasklist",
    /** A story is called a user story, not a PBI. */
    val userStories: Boolean = false,
    /** Epics hold features, features hold items. */
    val featureLevel: Boolean = false,
) {
    val usesItemTypes: Boolean get() = approach == "scrum" || approach == "kanban" || approach == "hybrid"
    val usesSprints: Boolean get() = approach == "scrum" || approach == "hybrid"
}

/** What kind of item a task is, with the letter of its badge; a story's letter follows the project's naming. */
enum class ItemType(val letter: String) {
    Epic("E"),
    Feature("F"),
    Story("P"),
    Bug("B"),
    Task("T"),
    Spike("S"),
    Subtask("↳"),
}

/** Someone a task is assigned to, as the server enriched it. */
data class TaskPerson(val id: String, val name: String?, val email: String?, val avatar: String?)

/** A task, in a list or on its own screen. */
data class TaskItem(
    val id: String,
    val title: String,
    val status: String,
    val priority: String,
    val projectId: String?,
    val projectName: String?,
    val number: Int?,
    val description: String?,
    val labels: List<String>,
    val tags: List<String>,
    val assigneeId: String?,
    val assigneeIds: List<String>,
    val assignees: List<TaskPerson>,
    /** As sent: a day (`2026-12-03`) or a timestamp. */
    val startDate: String?,
    val dueDate: String?,
    /** Hours as a decimal string, `"4.5"`. */
    val estimatedHours: String?,
    val subtaskCount: Int,
    val completedSubtaskCount: Int,
    val parentTaskId: String? = null,
    /** As stored; read with [FlowLogic.itemType]. */
    val type: String? = null,
    val storyPoints: Int? = null,
    /** The epic or feature that holds it. */
    val epicId: String? = null,
    /** Its board column; without one, the first column of its status. */
    val stageId: String? = null,
)

/** A project's sprint. */
data class Sprint(val id: String, val name: String, val goal: String?, val startDate: String?, val endDate: String?)

/** A column of a project's board; [status] is the task status it stands for. */
data class Stage(val id: String, val name: String, val color: String?, val status: String)

/** A project's active sprint as a board; without a [sprint] none is running. */
data class SprintBoard(
    val delivery: Delivery,
    val sprint: Sprint?,
    val stages: List<Stage> = emptyList(),
    val items: List<TaskItem> = emptyList(),
    /** The titles of the project's epics and features by id. */
    val epics: Map<String, String> = emptyMap(),
)

/** One column of the sprint board. */
data class BoardColumn(val stage: Stage, val items: List<TaskItem>) {
    val points: Int get() = items.sumOf { it.storyPoints ?: 0 }
}

/** How far a sprint is, in story points, or in items while nothing is estimated. */
data class SprintProgress(val done: Int, val total: Int, val inPoints: Boolean)

/** A workspace label a task can carry. */
data class TaskLabel(val id: String, val name: String, val color: String)

/** A member of a project, for the assignee picker. */
data class ProjectMember(val id: String, val userId: String, val name: String?, val email: String?)

/** One of the signed-in person's time entries. */
data class TimeEntry(
    val id: String,
    /** The calendar day it was logged on. */
    val date: LocalDate,
    val minutes: Double,
    val projectId: String?,
    val taskId: String?,
    val taskTitle: String?,
    val description: String?,
)

/** The signed-in person's running timer (one at most). */
data class RunningTimer(
    val id: String,
    val startedAt: Instant,
    val projectId: String?,
    val taskId: String?,
    val description: String?,
)

/** A project's whiteboard. */
data class Board(val id: String, val name: String, val legacy: Boolean, val updatedAt: Instant?)

/** A board drawn as one SVG. */
data class BoardImage(val svg: String, val elements: Int, val drawn: Int)

/** One page of a list, and how to ask for the next. */
data class Page<T>(val items: List<T>, val totalCount: Int, val hasMore: Boolean, val cursor: String?)

/** What the task form edits; the same for a new task and an edit. */
data class TaskDraft(
    val title: String = "",
    val description: String = "",
    val status: String = "todo",
    val priority: String = "medium",
    val startDate: LocalDate? = null,
    val dueDate: LocalDate? = null,
    /** Hours as typed or picked, `"1.5"`; empty for none. */
    val estimatedHours: String = "",
    /** Label ids (entries an older build saved by name are resolved on save). */
    val labels: List<String> = emptyList(),
    val assigneeIds: List<String> = emptyList(),
)

/** Where a link or a notification opens. */
sealed interface FlowRoute {
    data object Home : FlowRoute
    data object Projects : FlowRoute
    data object MyTasks : FlowRoute

    /** My tasks with its project picker up: Home's "New task", the first step of a new task. */
    data object PickProjectForTask : FlowRoute
    data object More : FlowRoute
    data object Time : FlowRoute
    data object Settings : FlowRoute
    data object Privacy : FlowRoute
    data class Project(val projectId: String) : FlowRoute
    data class Task(val projectId: String, val taskId: String) : FlowRoute
    data class NewTask(val projectId: String) : FlowRoute
    data class EditTask(val projectId: String, val taskId: String) : FlowRoute

    /** The project's active sprint. */
    data class SprintBoard(val projectId: String) : FlowRoute
    data class Boards(val projectId: String) : FlowRoute
    data class Board(val boardId: String, val name: String? = null, val legacy: Boolean = false) : FlowRoute
}
