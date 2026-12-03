import SwiftUI
import WeldCore
import WeldUI

// The Tasks tab: `ui/TasksScreen.kt` in the Android app.

private let tasksPageSize = 100
private let tasksScopeMine = "mine"
private let tasksScopeAll = "all"

/// A task sheet the Tasks tab shows: a task to read, or a new one (`task` nil).
private struct TasksTaskSheet: Identifiable {
    let id = UUID()
    let task: CRMTask?
}

/// A status filter chip: nil is "All"; the count of loaded tasks with that status.
private struct TaskStatusChoice: Identifiable {
    let key: String?
    let label: String
    let count: Int

    var id: String { key ?? "all" }
}

/// The Tasks tab (the Expo app's `(tabs)/tasks`): my tasks or everyone's,
/// a search, the status filter with counts, and the tasks grouped by when
/// they're due (overdue, today, tomorrow, this week, later, no date,
/// completed). Ticking one marks it done at once and undoes that if the
/// server refuses. A `weldcrm://tasks?new=1` link (`TabRequests.createTask`)
/// opens the new-task sheet. Tags `tasks-search`, `scope-mine`, `scope-all`,
/// `status-<status>`, `task-row`, `task-toggle`, `task-add`.
struct TasksView: View {
    let store: CRMStore
    let userId: String
    let requests: TabRequests
    let nav: CRMNav

    @State private var taskScope = tasksScopeMine
    @State private var status: String? = nil
    @State private var sheet: TasksTaskSheet? = nil
    @State private var list = PagedList<CRMTask>()
    // Ticked tasks shown done before the server answers; dropped once a reload has the answer.
    @State private var overrides: [String: CRMTask] = [:]
    @State private var pending: Set<String> = []

    var body: some View {
        let tasks = list.items.map { overrides[$0.id] ?? $0 }
        let filtered = tasks.filter { CRMLogic.matchesTaskFilters($0, searchTerm: list.searchText, status: status) }
        let groups = CRMLogic.groupTasks(filtered)
        CRMPage(CRMStrings.tasksTitleWithCount(count: filtered.count), large: true, onRefresh: { await list.refresh() }) {
            SearchField(text: list.searchBinding, placeholder: CRMStrings.tasksSearch, tag: "tasks-search")
            ScrollView(.horizontal, showsIndicators: false) {
                HStack(spacing: Tokens.Spacing.s) {
                    TaskFilterChip(label: CRMStrings.tasksScopeMine, on: taskScope == tasksScopeMine, tag: "scope-mine") {
                        taskScope = tasksScopeMine
                    }
                    TaskFilterChip(label: CRMStrings.tasksScopeAll, on: taskScope == tasksScopeAll, tag: "scope-all") {
                        taskScope = tasksScopeAll
                    }
                    Rectangle()
                        .fill(Tokens.Palette.border)
                        .frame(width: 1, height: 20)
                        .accessibilityHidden(true)
                    ForEach(statusChoices(tasks)) { choice in
                        TaskFilterChip(label: "\(choice.label) \(choice.count)", on: status == choice.key, tag: "status-\(choice.id)") {
                            status = choice.key
                        }
                    }
                }
                .padding(.horizontal, Tokens.Spacing.l)
                .padding(.vertical, Tokens.Spacing.xs)
            }
        } content: {
            if list.items.isEmpty, list.loading {
                LoadingRow()
            } else if list.items.isEmpty, list.error != nil {
                FailedRow(error: list.error) { list.retry() }
            } else {
                ForEach(groups) { group in
                    Section {
                        ForEach(group.tasks) { task in
                            TaskItem(task: task, onToggle: { toggle(task) }, onClick: { sheet = TasksTaskSheet(task: task) })
                        }
                    } header: {
                        SectionHeader(taskSectionLabel(group.section), count: group.tasks.count)
                    }
                }
                if list.hasMore {
                    Group {
                        if list.loadingMore {
                            ProgressView()
                        } else {
                            Button(CRMStrings.commonLoadMore) {
                                Task { await list.loadMore() }
                            }
                            .font(.inter(.subheadline, weight: .medium))
                            .tagged("load-more")
                        }
                    }
                    .frame(maxWidth: .infinity)
                    .padding(Tokens.Spacing.m)
                    .crmRow()
                    .listRowSeparator(.hidden)
                    // Reaching the end loads the next page, as the Expo list does on scroll.
                    .task(id: list.items.count) { await list.loadMore() }
                }
                if filtered.isEmpty, !list.loading {
                    TasksEmptyRow()
                }
            }
        }
        .toolbar {
            ToolbarItem(placement: .primaryAction) {
                Button {
                    sheet = TasksTaskSheet(task: nil)
                } label: {
                    Image(systemName: "plus")
                }
                .accessibilityLabel(CRMStrings.tasksAdd)
                .tagged("task-add")
            }
        }
        .pages(list, store: store, id: AnyHashable([taskScope, userId])) { search, cursor in
            try await store.tasks(
                search: search,
                cursor: cursor,
                limit: tasksPageSize,
                assigneeId: taskScope == tasksScopeMine ? userId : nil
            )
        }
        .onChange(of: list.items) { _, _ in
            overrides = overrides.filter { pending.contains($0.key) }
        }
        .onChange(of: list.error) { _, error in
            if error != nil { nav.notify(CRMStrings.tasksLoadFailed) }
        }
        // A link's "new task" lands here with the request set.
        .onChange(of: requests.createTask, initial: true) { _, create in
            guard create else { return }
            requests.createTask = false
            sheet = TasksTaskSheet(task: nil)
        }
        .sheet(item: $sheet) { request in
            TaskSheet(
                store: store,
                userId: userId,
                task: request.task,
                startEditing: false,
                defaultRecord: nil,
                onDismiss: { sheet = nil },
                nav: nav
            )
        }
    }

    /// "All" with every loaded task, then each status that has tasks (or is the one picked).
    private func statusChoices(_ tasks: [CRMTask]) -> [TaskStatusChoice] {
        var choices = [TaskStatusChoice(key: nil, label: CRMStrings.tasksFilterAll, count: tasks.count)]
        for key in CRMLogic.taskStatuses {
            let count = tasks.filter { $0.status == key }.count
            if count > 0 || key == status {
                choices.append(TaskStatusChoice(key: key, label: taskStatusLabel(key), count: count))
            }
        }
        return choices
    }

    @MainActor
    private func toggle(_ task: CRMTask) {
        let next = task.completed ? "todo" : "done"
        overrides[task.id] = TaskItem.marked(task, status: next)
        pending.insert(task.id)
        Task {
            do {
                // The store reloads the list after the write: a repeating task's next one shows up.
                let saved = try await store.updateTask(task.id, TaskInput(status: next))
                overrides[saved.id] = saved
            } catch is CancellationError {
                overrides[task.id] = nil
            } catch {
                overrides[task.id] = nil
                nav.notify(CRMStrings.tasksUpdateFailed)
            }
            pending.remove(task.id)
        }
    }
}

/// A filter chip of the Tasks header: the platform's outline chip, filled while on.
private struct TaskFilterChip: View {
    let label: String
    let on: Bool
    let tag: String
    let action: () -> Void

    var body: some View {
        Button(action: action) {
            Text(label)
                .font(.inter(.subheadline, weight: .medium))
                .foregroundStyle(on ? Tokens.Palette.foreground : Tokens.Palette.mutedForeground)
                .padding(.horizontal, Tokens.Spacing.m)
                .padding(.vertical, 6)
                .background(on ? Tokens.Palette.accent : Tokens.Palette.background, in: RoundedRectangle(cornerRadius: Tokens.Radius.medium))
                .overlay(
                    RoundedRectangle(cornerRadius: Tokens.Radius.medium)
                        .strokeBorder(on ? Tokens.Palette.input : Tokens.Palette.border, lineWidth: 1)
                )
        }
        .buttonStyle(.plain)
        .accessibilityAddTraits(on ? .isSelected : [])
        .tagged(tag)
    }
}

/// No tasks for the scope, search and filter: the checkbox icon, a title and a hint.
private struct TasksEmptyRow: View {
    var body: some View {
        VStack(spacing: Tokens.Spacing.s) {
            Image(systemName: "checkmark.square")
                .font(.system(size: 32))
                .foregroundStyle(Tokens.Palette.mutedForeground)
                .accessibilityHidden(true)
            Text(CRMStrings.tasksEmptyTitle)
                .font(.inter(.headline))
                .foregroundStyle(Tokens.Palette.foreground)
            Text(CRMStrings.tasksEmptyText)
                .font(.inter(.subheadline))
                .foregroundStyle(Tokens.Palette.mutedForeground)
        }
        .multilineTextAlignment(.center)
        .frame(maxWidth: .infinity)
        .padding(.vertical, 48)
        .padding(.horizontal, Tokens.Spacing.xl)
        .crmRow()
        .listRowSeparator(.hidden)
    }
}
