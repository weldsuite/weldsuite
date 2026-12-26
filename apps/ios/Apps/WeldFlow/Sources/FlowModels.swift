import Foundation

/// A project, as the lists and the project screen show it.
struct Project: Identifiable, Equatable {
    let id: String
    let name: String
    let code: String?
    let description: String?
    /// As stored: `Planning`, `Active`, `On Hold`, `Completed`, `Cancelled`, `Closed`.
    let status: String
    let color: String?
    /// As the server sent it; its day is in the workspace's time zone (`FlowLogic.day`).
    let endDate: String?
    let totalTasks: Int
    let completedTasks: Int
    let openTasks: Int
    /// 0 to 100.
    let progress: Double
}

/// Someone a task is assigned to, as the server enriched it.
struct TaskPerson: Equatable {
    let id: String
    let name: String?
    let email: String?
    let avatar: String?
}

/// A task, in a list or on its own screen.
struct TaskItem: Identifiable, Equatable {
    let id: String
    var title: String
    var status: String
    var priority: String
    var projectID: String?
    var projectName: String?
    var number: Int?
    var description: String?
    var labels: [String]
    var tags: [String]
    var assigneeID: String?
    var assigneeIDs: [String]
    var assignees: [TaskPerson]
    /// As sent: a day (`2026-12-03`) or a timestamp.
    var startDate: String?
    var dueDate: String?
    /// Hours as a decimal string, `"4.5"`.
    var estimatedHours: String?
    var subtaskCount: Int
    var completedSubtaskCount: Int
}

/// A workspace label a task can carry.
struct TaskLabel: Identifiable, Equatable {
    let id: String
    let name: String
    let color: String
}

/// A member of a project, for the assignee picker.
struct ProjectMember: Identifiable, Equatable {
    let id: String
    let userID: String
    let name: String?
    let email: String?
}

/// One of the signed-in person's time entries.
struct TimeEntry: Identifiable, Equatable {
    let id: String
    /// The calendar day it was logged on.
    let date: Day
    let minutes: Double
    let projectID: String?
    let taskID: String?
    let taskTitle: String?
    let description: String?
}

/// The signed-in person's running timer.
struct RunningTimer: Equatable {
    let id: String
    let startedAt: Date
    let projectID: String?
    let taskID: String?
    let description: String?
}

/// A project's whiteboard.
struct Board: Identifiable, Equatable {
    let id: String
    let name: String
    let legacy: Bool
    let updatedAt: Date?
}

/// A board drawn as one SVG.
struct BoardImage: Equatable {
    let svg: String
    let elements: Int
    let drawn: Int
}

/// One page of a list, and how to ask for the next.
struct Page<T> {
    let items: [T]
    let totalCount: Int
    let hasMore: Bool
    let cursor: String?
}

/// The task form's values.
struct TaskDraft: Equatable {
    var title = ""
    var description = ""
    var status = "todo"
    var priority = "medium"
    var startDate: Day?
    var dueDate: Day?
    /// Hours as typed or picked, `"1.5"`; empty for none.
    var estimatedHours = ""
    /// Label ids (entries an older build saved by name are resolved on save).
    var labels: [String] = []
    var assigneeIDs: [String] = []
}

/// Where a link, a notification or a tap takes the app.
enum FlowRoute: Hashable {
    case home
    case projects
    case myTasks
    /// My tasks with the "Pick a project" sheet open, for a new task.
    case pickProjectForTask
    case more
    case time
    case settings
    case privacy
    case project(projectID: String)
    case task(projectID: String, taskID: String)
    case newTask(projectID: String)
    case editTask(projectID: String, taskID: String)
    case boards(projectID: String)
    case board(boardID: String, name: String?, legacy: Bool)
}
