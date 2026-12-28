import Foundation
import Observation
import WeldCore
import WeldFlowAPI

/// A failed call: the API error, and the server's own message when it sent one.
struct FlowFailure: Error, Equatable {
    let api: APIError
    let message: String?

    /// What to tell the person: the server's message for a refusal it
    /// explained (a 4xx with a code), else `fallback`.
    func text(fallback: String) -> String {
        if let message, !message.trimmingCharacters(in: .whitespaces).isEmpty, api.code != nil,
           let status = api.status, (400...499).contains(status) {
            return message
        }
        return fallback
    }

    /// The server's message for a refusal it explained, else the generic words.
    var text: String { text(fallback: apiErrorMessage(api)) }

    static func from(_ error: Error) -> FlowFailure {
        if let failure = error as? FlowFailure { return failure }
        return FlowFailure(api: APIError.from(error), message: nil)
    }
}

/// The filters of a page of projects.
struct ProjectQuery: Equatable {
    var search: String?
    var status: String?
    var isActive: Bool?
}

/// The filters of a page of the signed-in person's tasks.
struct MyTaskQuery: Equatable {
    var search: String?
    var status: String?
    var excludeStatus: String?
    var dueDateBucket: String?
}

/// The running timer as the app knows it: not read yet, or read (nil when none runs).
enum TimerState: Equatable {
    case unknown
    case known(RunningTimer?)

    var timer: RunningTimer? {
        if case let .known(timer) = self { return timer }
        return nil
    }
}

/// WeldFlow's calls. The generated API types are mapped to the app's own
/// models here and nowhere else, so a rename in the generated code stays in
/// this file. Every write bumps `changes`, which the screens on the stack
/// watch to reload (the Expo app refreshed all of WeldFlow after a write),
/// and the running timer is kept here for every screen that shows it. The
/// same as `FlowRepository.kt` in the Android app.
@MainActor
@Observable
final class FlowStore {
    /// Bumped after every write.
    private(set) var changes = 0
    /// The running timer, once read.
    private(set) var timer: TimerState = .unknown

    @ObservationIgnored let env: AppEnvironment
    @ObservationIgnored private var timerReadAt: Date? = nil
    /// The workspace's labels, refreshed when one is created.
    @ObservationIgnored private(set) var cachedLabels: [TaskLabel]? = nil

    /// Read the timer again once it is this old (a timer started on the web shows up then).
    nonisolated static let timerStale: TimeInterval = 30

    init(env: AppEnvironment) {
        self.env = env
    }

    @ObservationIgnored private var sessionKey: String? = nil

    /// The person and workspace on screen; another one starts over.
    func use(person: String, workspace: String) {
        let key = person + ":" + workspace
        guard key != sessionKey else { return }
        sessionKey = key
        clear()
    }

    /// Another workspace: nothing of the last one stays.
    func clear() {
        timer = .unknown
        timerReadAt = nil
        cachedLabels = nil
    }

    private func changed() {
        changes += 1
    }

    private func client() throws -> Client {
        guard let api = env.api else { throw FlowFailure(api: APIError(status: nil, code: nil), message: nil) }
        return Client(serverURL: api.serverURL, transport: api.transport, middlewares: api.middlewares)
    }

    /// A call, with any error as a `FlowFailure`.
    private func run<T>(_ work: (Client) async throws -> T) async throws -> T {
        do {
            return try await work(try client())
        } catch {
            throw FlowFailure.from(error)
        }
    }

    nonisolated private static func failure(_ status: Int, _ body: Components.Schemas.ErrorResponse?) -> FlowFailure {
        FlowFailure(api: APIError(status: status, code: body?.error.code), message: body?.error.message)
    }

    // MARK: Projects

    func projects(_ query: ProjectQuery, limit: Int, cursor: String?) async throws -> Page<Project> {
        try await run { client in
            switch try await client.listProjects(query: .init(
                limit: limit,
                cursor: cursor,
                search: query.search,
                status: query.status,
                isActive: query.isActive
            )) {
            case let .ok(ok):
                let page = try ok.body.json
                return Page(
                    items: page.data.map { Self.project($0) },
                    totalCount: page.pagination.totalCount,
                    hasMore: page.pagination.hasMore,
                    cursor: page.pagination.cursor
                )
            case let .default(status, response):
                throw Self.failure(status, try? response.body.json)
            }
        }
    }

    func project(_ id: String) async throws -> Project {
        try await run { client in
            switch try await client.getProject(path: .init(id: id)) {
            case let .ok(ok): return Self.project(try ok.body.json.data)
            case let .default(status, response): throw Self.failure(status, try? response.body.json)
            }
        }
    }

    // MARK: Tasks

    /// A project's top-level tasks. The first page is offset-paged
    /// (`pageSize`), the next ones keyset-paged (`limit` and the previous
    /// page's `cursor`), so both sizes go with every call.
    func projectTasks(_ projectID: String, status: String?, cursor: String?) async throws -> Page<TaskItem> {
        try await run { client in
            switch try await client.listProjectTasks(query: .init(
                projectId: projectID,
                status: status,
                pageSize: FlowLogic.tasksPage,
                limit: FlowLogic.tasksPage,
                cursor: cursor
            )) {
            case let .ok(ok):
                let page = try ok.body.json
                return Page(
                    items: page.data.map { Self.task($0) },
                    totalCount: page.pagination.totalCount,
                    hasMore: page.pagination.hasMore,
                    cursor: page.pagination.cursor
                )
            case let .default(status, response):
                throw Self.failure(status, try? response.body.json)
            }
        }
    }

    /// The project's active sprint with the board's columns, all its items and
    /// the epics they name. Without a sprint (or in a project that doesn't
    /// use them) the rest isn't asked for.
    func sprintBoard(_ projectID: String) async throws -> SprintBoard {
        async let project = self.project(projectID)
        async let active = activeSprint(projectID)
        let delivery = try await project.delivery
        guard let sprint = try await active, delivery.usesSprints else { return SprintBoard(delivery: delivery, sprint: nil) }
        async let stages = self.stages(projectID)
        async let epics = epicTitles(projectID)
        async let items = sprintItems(projectID, sprintID: sprint.id)
        return try await SprintBoard(delivery: delivery, sprint: sprint, stages: stages, items: items, epics: epics)
    }

    private func activeSprint(_ projectID: String) async throws -> Sprint? {
        try await run { client in
            switch try await client.listSprints(query: .init(projectId: projectID, status: "active", limit: 1)) {
            case let .ok(ok): return try ok.body.json.data.first.map { Self.sprint($0) }
            case let .default(status, response): throw Self.failure(status, try? response.body.json)
            }
        }
    }

    private func stages(_ projectID: String) async throws -> [Stage] {
        try await run { client in
            switch try await client.listProjectStages(query: .init(projectId: projectID)) {
            case let .ok(ok): return try ok.body.json.data.sorted { $0.position < $1.position }.map { Self.stage($0) }
            case let .default(status, response): throw Self.failure(status, try? response.body.json)
            }
        }
    }

    private func epicTitles(_ projectID: String) async throws -> [String: String] {
        try await run { client in
            switch try await client.listEpics(query: .init(projectId: projectID)) {
            case let .ok(ok): return try Dictionary(ok.body.json.data.map { ($0.id, $0.title) }, uniquingKeysWith: { first, _ in first })
            case let .default(status, response): throw Self.failure(status, try? response.body.json)
            }
        }
    }

    private func sprintItems(_ projectID: String, sprintID: String) async throws -> [TaskItem] {
        var items: [TaskItem] = []
        var cursor: String?
        for _ in 0 ..< FlowLogic.sprintMaxPages {
            let after = cursor
            let page: Page<TaskItem> = try await run { client in
                switch try await client.listProjectTasks(query: .init(
                    projectId: projectID,
                    sprintId: sprintID,
                    pageSize: FlowLogic.sprintPage,
                    limit: FlowLogic.sprintPage,
                    cursor: after
                )) {
                case let .ok(ok):
                    let page = try ok.body.json
                    return Page(
                        items: page.data.map { Self.task($0) },
                        totalCount: page.pagination.totalCount,
                        hasMore: page.pagination.hasMore,
                        cursor: page.pagination.cursor
                    )
                case let .default(status, response):
                    throw Self.failure(status, try? response.body.json)
                }
            }
            items = FlowLogic.merge(items, page.items, id: \.id)
            cursor = page.cursor
            if !page.hasMore || cursor == nil { break }
        }
        return items
    }

    /// Moves a task to a board column; the server gives it that column's status.
    func moveTask(_ taskID: String, stageID: String) async throws {
        try await run { client in
            switch try await client.updateTask(path: .init(id: taskID), body: .json(.init(stageId: stageID))) {
            case .ok: return
            case let .default(status, response): throw Self.failure(status, try? response.body.json)
            }
        }
        changed()
    }

    /// The signed-in person's tasks; offset-paged from page 1.
    func myTasks(_ query: MyTaskQuery, page: Int, pageSize: Int) async throws -> Page<TaskItem> {
        try await run { client in
            switch try await client.listMyTasks(query: .init(
                page: page,
                pageSize: pageSize,
                search: query.search,
                status: query.status,
                excludeStatus: query.excludeStatus,
                dueDateBucket: query.dueDateBucket
            )) {
            case let .ok(ok):
                let answer = try ok.body.json
                return Page(items: answer.data.map { Self.task($0) }, totalCount: answer.pagination.totalCount, hasMore: answer.pagination.hasMore, cursor: nil)
            case let .default(status, response):
                throw Self.failure(status, try? response.body.json)
            }
        }
    }

    func task(_ id: String) async throws -> TaskItem {
        try await run { client in
            switch try await client.getTask(path: .init(id: id)) {
            case let .ok(ok): return Self.task(try ok.body.json.data)
            case let .default(status, response): throw Self.failure(status, try? response.body.json)
            }
        }
    }

    func subtasks(_ id: String) async throws -> [TaskItem] {
        try await run { client in
            switch try await client.listSubtasks(path: .init(id: id)) {
            case let .ok(ok): return try ok.body.json.data.map { Self.task($0) }
            case let .default(status, response): throw Self.failure(status, try? response.body.json)
            }
        }
    }

    func members(_ projectID: String) async throws -> [ProjectMember] {
        try await run { client in
            switch try await client.listProjectMembers(query: .init(projectId: projectID)) {
            case let .ok(ok): return try ok.body.json.data.map { Self.member($0) }
            case let .default(status, response): throw Self.failure(status, try? response.body.json)
            }
        }
    }

    func setStatus(_ taskID: String, status: String) async throws {
        try await run { client in
            switch try await client.updateTaskStatus(path: .init(id: taskID), body: .json(.init(status: status))) {
            case .ok: return
            case let .default(status, response): throw Self.failure(status, try? response.body.json)
            }
        }
        changed()
    }

    /// A new task in `projectID`; empty fields are left out, as the Expo app sends it. The new task's id.
    func createTask(_ projectID: String, draft: TaskDraft, labels: [TaskLabel]) async throws -> String {
        let id: String = try await run { client in
            switch try await client.createTask(path: .init(projectId: projectID), body: .json(Self.createRequest(draft, labels: labels))) {
            case let .created(created): return try created.body.json.data.id
            case let .default(status, response): throw Self.failure(status, try? response.body.json)
            }
        }
        changed()
        return id
    }

    /// Saves an edit. Labels and assignees always go, so removing the last one sticks.
    func updateTask(_ taskID: String, draft: TaskDraft, labels: [TaskLabel]) async throws {
        try await run { client in
            switch try await client.updateTask(path: .init(id: taskID), body: .json(Self.updateRequest(draft, labels: labels))) {
            case .ok: return
            case let .default(status, response): throw Self.failure(status, try? response.body.json)
            }
        }
        changed()
    }

    // MARK: Labels

    func labels(force: Bool = false) async throws -> [TaskLabel] {
        if !force, let cachedLabels { return cachedLabels }
        let list: [TaskLabel] = try await run { client in
            switch try await client.listLabels(query: .init(limit: FlowLogic.labelsLimit)) {
            case let .ok(ok): return try ok.body.json.data.map { TaskLabel(id: $0.id, name: $0.name, color: $0.color) }
            case let .default(status, response): throw Self.failure(status, try? response.body.json)
            }
        }
        cachedLabels = list
        return list
    }

    func createLabel(name: String, color: String) async throws -> TaskLabel {
        let input = Components.Schemas.CreateLabelRequest(name: name.trimmingCharacters(in: .whitespacesAndNewlines), color: color)
        let made: TaskLabel = try await run { client in
            switch try await client.createLabel(body: .json(input)) {
            case let .created(created):
                let data = try created.body.json.data
                return TaskLabel(id: data.id, name: data.name, color: data.color)
            case let .default(status, response):
                throw Self.failure(status, try? response.body.json)
            }
        }
        cachedLabels = (cachedLabels ?? []) + [made]
        return made
    }

    // MARK: Time

    /// The running timer. Read again when `force`d or once it is 30 seconds
    /// old (a timer started on the web shows up then), as the Expo app.
    @discardableResult
    func refreshTimer(force: Bool = false) async throws -> RunningTimer? {
        let now = Date()
        if !force, case let .known(current) = timer, let readAt = timerReadAt, now.timeIntervalSince(readAt) < Self.timerStale {
            return current
        }
        let read: RunningTimer? = try await run { client in
            switch try await client.getRunningTimer() {
            case let .ok(ok): return try ok.body.json.data.flatMap { Self.timer($0.value1) }
            case let .default(status, response): throw Self.failure(status, try? response.body.json)
            }
        }
        timer = .known(read)
        timerReadAt = now
        return read
    }

    func startTimer(projectID: String, taskID: String) async throws {
        do {
            let started: RunningTimer? = try await run { client in
                switch try await client.startTimer(body: .json(.init(projectId: projectID, taskId: taskID))) {
                case let .created(created): return Self.timer(try created.body.json.data)
                case let .default(status, response): throw Self.failure(status, try? response.body.json)
                }
            }
            timer = .known(started)
            timerReadAt = Date()
            changed()
        } catch {
            // 409: one was started elsewhere meanwhile; show that one.
            _ = try? await refreshTimer(force: true)
            throw error
        }
    }

    /// Stops the timer; it becomes a draft time entry. The minutes it ran.
    func stopTimer(timeZone: TimeZone = .current) async throws -> Double {
        do {
            let duration: String = try await run { client in
                switch try await client.stopTimer(body: .json(.init(timeZone: timeZone.identifier))) {
                case let .created(created): return try created.body.json.data.duration
                case let .default(status, response): throw Self.failure(status, try? response.body.json)
                }
            }
            timer = .known(nil)
            timerReadAt = Date()
            changed()
            return FlowLogic.minutes(duration)
        } catch {
            _ = try? await refreshTimer(force: true)
            throw error
        }
    }

    func discardTimer() async throws {
        try await run { client in
            switch try await client.discardTimer() {
            case .noContent: return
            case let .default(status, response): throw Self.failure(status, try? response.body.json)
            }
        }
        timer = .known(nil)
        timerReadAt = Date()
        changed()
    }

    /// The signed-in person's entries on a task, or in a range of days.
    func timeEntries(taskID: String? = nil, from: Day? = nil, to: Day? = nil) async throws -> [TimeEntry] {
        try await run { client in
            switch try await client.listTimeEntries(query: .init(
                taskId: taskID,
                fromDate: from?.description,
                toDate: to?.description,
                limit: FlowLogic.timeLimit
            )) {
            case let .ok(ok): return try ok.body.json.data.compactMap { Self.timeEntry($0) }
            case let .default(status, response): throw Self.failure(status, try? response.body.json)
            }
        }
    }

    func logTime(projectID: String, taskID: String, day: Day, minutes: Int, note: String) async throws {
        let text = note.trimmingCharacters(in: .whitespacesAndNewlines)
        let input = Components.Schemas.CreateTimeEntryRequest(
            projectId: projectID,
            taskId: taskID,
            date: day.description,
            duration: minutes,
            description: text.isEmpty ? nil : text
        )
        try await run { client in
            switch try await client.createTimeEntry(body: .json(input)) {
            case .created: return
            case let .default(status, response): throw Self.failure(status, try? response.body.json)
            }
        }
        changed()
    }

    // MARK: Boards

    func boards(_ projectID: String) async throws -> [Board] {
        try await run { client in
            switch try await client.listProjectBoards(query: .init(projectId: projectID, limit: FlowLogic.boardsLimit)) {
            case let .ok(ok): return try ok.body.json.data.map { Self.board($0) }
            case let .default(status, response): throw Self.failure(status, try? response.body.json)
            }
        }
    }

    /// A board drawn as SVG. An old WeldFlow whiteboard nobody opened since
    /// WeldBoard is made a board first, as the web app does (someone who may
    /// only view it gets the error).
    func boardImage(_ boardID: String, legacy: Bool) async throws -> BoardImage {
        try await run { client in
            if legacy {
                switch try await client.convertBoard(body: .json(.init(whiteboardId: boardID))) {
                case .ok, .created: break
                case let .default(status, response): throw Self.failure(status, try? response.body.json)
                }
            }
            switch try await client.renderBoard(path: .init(id: boardID), query: .init(width: FlowLogic.boardRenderWidth)) {
            case let .ok(ok):
                let render = try ok.body.json.data
                return BoardImage(svg: render.svg, elements: render.elements, drawn: render.drawn)
            case let .default(status, response):
                throw Self.failure(status, try? response.body.json)
            }
        }
    }

    // MARK: Mapping

    nonisolated private static func nonBlank(_ text: String?) -> String? {
        guard let text, !text.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty else { return nil }
        return text
    }

    nonisolated static func project(_ item: Components.Schemas.Project) -> Project {
        Project(
            id: item.id,
            name: item.name,
            code: nonBlank(item.code),
            description: nonBlank(item.description),
            status: item.status,
            color: item.color,
            endDate: item.endDate,
            totalTasks: item.totalTasks,
            completedTasks: item.completedTasks,
            openTasks: item.openTasks,
            progress: FlowLogic.progress(item.progress),
            delivery: delivery(item.settings?.value1.delivery?.value1)
        )
    }

    nonisolated private static func delivery(_ item: Components.Schemas.DeliverySettings?) -> Delivery {
        Delivery(
            approach: item?.approach ?? "tasklist",
            userStories: item?.itemTypes?.naming == "story",
            featureLevel: item?.itemTypes?.featureLevel ?? false
        )
    }

    nonisolated static func sprint(_ item: Components.Schemas.Sprint) -> Sprint {
        Sprint(id: item.id, name: item.name, goal: nonBlank(item.goal), startDate: item.startDate, endDate: item.endDate)
    }

    nonisolated static func stage(_ item: Components.Schemas.Stage) -> Stage {
        Stage(id: item.id, name: item.name, color: item.color, status: item.systemStatus)
    }

    nonisolated static func task(_ item: Components.Schemas.Task) -> TaskItem {
        let people = (item.assignees?.isEmpty == false ? item.assignees : nil) ?? [item.assignee?.value1].compactMap { $0 }
        return TaskItem(
            id: item.id,
            title: item.title,
            status: item.status,
            priority: item.priority,
            projectID: item.projectId ?? item.project?.value1.id,
            projectName: item.project?.value1.name,
            number: item.number,
            description: nonBlank(item.description),
            labels: item.labels ?? [],
            tags: (item.tags ?? []).filter { !$0.trimmingCharacters(in: .whitespaces).isEmpty },
            assigneeID: nonBlank(item.assigneeId),
            assigneeIDs: (item.assigneeIds ?? []).filter { !$0.trimmingCharacters(in: .whitespaces).isEmpty },
            assignees: people.map { TaskPerson(id: $0.id, name: $0.name, email: $0.email, avatar: $0.avatar) },
            startDate: item.startDate,
            dueDate: item.dueDate,
            estimatedHours: nonBlank(item.estimatedHours),
            subtaskCount: item.subtaskCount ?? 0,
            completedSubtaskCount: item.completedSubtaskCount ?? 0,
            parentTaskID: nonBlank(item.parentTaskId),
            type: item._type,
            storyPoints: item.storyPoints,
            epicID: nonBlank(item.epicId),
            stageID: nonBlank(item.stageId)
        )
    }

    nonisolated static func member(_ item: Components.Schemas.ProjectMember) -> ProjectMember {
        ProjectMember(id: item.id, userID: item.userId, name: item.user?.value1.name, email: item.user?.value1.email)
    }

    nonisolated static func timer(_ item: Components.Schemas.Timer) -> RunningTimer? {
        guard let started = FlowLogic.instant(item.startedAt) else { return nil }
        return RunningTimer(id: item.id, startedAt: started, projectID: item.projectId, taskID: item.taskId, description: nonBlank(item.description))
    }

    /// An entry, or nil when its day can't be read.
    nonisolated static func timeEntry(_ item: Components.Schemas.TimeEntry) -> TimeEntry? {
        guard let day = FlowLogic.day(item.date) else { return nil }
        return TimeEntry(
            id: item.id,
            date: day,
            minutes: FlowLogic.minutes(item.duration),
            projectID: item.projectId,
            taskID: item.taskId,
            taskTitle: nonBlank(item.task?.title),
            description: nonBlank(item.description)
        )
    }

    nonisolated static func board(_ item: Components.Schemas.BoardSummary) -> Board {
        Board(id: item.id, name: item.name, legacy: item.legacy, updatedAt: FlowLogic.instant(item.updatedAt))
    }

    /// The create request: empty fields left out, `type` task, billable, the first assignee also as `assigneeId`.
    nonisolated static func createRequest(_ draft: TaskDraft, labels: [TaskLabel]) -> Components.Schemas.CreateTaskRequest {
        let labelIDs = FlowLogic.resolveLabelIDs(draft.labels, labels: labels)
        let description = draft.description.trimmingCharacters(in: .whitespacesAndNewlines)
        let hours = draft.estimatedHours.trimmingCharacters(in: .whitespaces)
        return Components.Schemas.CreateTaskRequest(
            title: draft.title.trimmingCharacters(in: .whitespacesAndNewlines),
            description: description.isEmpty ? nil : description,
            status: draft.status,
            priority: draft.priority,
            _type: "task",
            startDate: draft.startDate?.description,
            dueDate: draft.dueDate?.description,
            estimatedHours: hours.isEmpty ? nil : hours,
            labels: labelIDs.isEmpty ? nil : labelIDs,
            assigneeId: draft.assigneeIDs.first,
            assigneeIds: draft.assigneeIDs.isEmpty ? nil : draft.assigneeIDs,
            isBillable: true
        )
    }

    /// The update request. Labels and assignees always go; an empty
    /// description, date or estimate is left out, as the Expo app sends it
    /// (the server keeps what it had).
    nonisolated static func updateRequest(_ draft: TaskDraft, labels: [TaskLabel]) -> Components.Schemas.UpdateTaskRequest {
        let description = draft.description.trimmingCharacters(in: .whitespacesAndNewlines)
        let hours = draft.estimatedHours.trimmingCharacters(in: .whitespaces)
        return Components.Schemas.UpdateTaskRequest(
            title: draft.title.trimmingCharacters(in: .whitespacesAndNewlines),
            description: description.isEmpty ? nil : description,
            status: draft.status,
            priority: draft.priority,
            startDate: draft.startDate?.description,
            dueDate: draft.dueDate?.description,
            estimatedHours: hours.isEmpty ? nil : hours,
            labels: FlowLogic.resolveLabelIDs(draft.labels, labels: labels),
            assigneeId: draft.assigneeIDs.first,
            assigneeIds: draft.assigneeIDs
        )
    }
}
