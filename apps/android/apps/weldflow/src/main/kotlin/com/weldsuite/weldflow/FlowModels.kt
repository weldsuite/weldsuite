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
    val endDate: LocalDate?,
    val totalTasks: Int,
    val completedTasks: Int,
    val openTasks: Int,
    /** 0 to 100. */
    val progress: Double,
)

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
)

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
    data class Boards(val projectId: String) : FlowRoute
    data class Board(val boardId: String, val name: String? = null, val legacy: Boolean = false) : FlowRoute
}
