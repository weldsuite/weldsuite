import Observation
import SwiftUI
import WeldCore
import WeldUI

// MARK: - Projects

/// `ProjectsViewModel` in ListScreens.kt.
@MainActor
@Observable
final class ProjectsModel {
    private(set) var filter = "all"
    /// The search the list has settled on, after a pause in typing.
    private(set) var search = ""
    let list = PagedList<Project>()
    @ObservationIgnored private var started = false

    init(store: FlowStore) {
        list.fetch = { [weak self, store] _, cursor in
            let status = self.flatMap { $0.filter == "all" ? nil : $0.filter }
            let search = self?.search ?? ""
            return try await store.projects(ProjectQuery(search: search.isEmpty ? nil : search, status: status), limit: FlowLogic.projectsPage, cursor: cursor)
        }
    }

    func appeared() async {
        if started {
            await list.load(reset: false)
        } else {
            started = true
            await list.load(reset: true)
        }
    }

    func setFilter(_ value: String) {
        guard value != filter else { return }
        filter = value
        Task { await list.load(reset: true) }
    }

    /// The search field paused on `text`.
    func searched(_ text: String) async {
        let trimmed = text.trimmingCharacters(in: .whitespacesAndNewlines)
        guard trimmed != search else { return }
        search = trimmed
        await list.load(reset: true)
    }
}

/// Projects: search, the status filter, and the pages.
struct ProjectsView: View {
    let env: AppEnvironment
    let store: FlowStore
    let model: ProjectsModel
    let open: (FlowRoute) -> Void
    @State private var text = ""

    var body: some View {
        let list = model.list
        List {
            VStack(alignment: .leading, spacing: 10) {
                FlowSearchField(text: $text, placeholder: FlowStrings.projectsSearchPlaceholder, identifier: "projects-search")
                WrapLayout {
                    ForEach(FlowLogic.projectFilters, id: \.self) { key in
                        FlowChip(title: projectFilterLabel(key), selected: model.filter == key, identifier: "project-filter-\(key)") { model.setFilter(key) }
                    }
                }
            }
            .listRowSeparator(.hidden)
            .listRowInsets(EdgeInsets(top: Tokens.Spacing.s, leading: Tokens.Spacing.l, bottom: Tokens.Spacing.m, trailing: Tokens.Spacing.l))

            if list.loading && list.items.isEmpty {
                FlowLoadingView(identifier: "projects-loading").listRowSeparator(.hidden)
            } else if list.error != nil && list.items.isEmpty {
                FlowLoadError(title: FlowStrings.projectsLoadError, error: list.error) { await list.load(reset: true) }
                    .listRowSeparator(.hidden)
            } else {
                PagedRows(list: list, rowIdentifier: "project-row") {
                    empty
                } row: { project in
                    Button { open(.project(projectID: project.id)) } label: { ProjectRow(project: project, showEndDate: true) }
                        .buttonStyle(.plain)
                        .listRowInsets(flowRowInsets)
                }
            }
        }
        .listStyle(.plain)
        .accessibilityIdentifier("project-list")
        .navigationTitle(FlowStrings.projectsTitle)
        .refreshable { await list.load(reset: false) }
        .task { await model.appeared() }
        .task(id: text) {
            try? await Task.sleep(for: FlowLogic.searchDebounce)
            guard !Task.isCancelled else { return }
            await model.searched(text)
        }
        .onChange(of: store.changes) { _, _ in Task { await list.load(reset: false) } }
        .realtimeRefresh(env, topics: flowTopics) { await list.load(reset: false) }
    }

    @ViewBuilder
    private var empty: some View {
        if !model.search.isEmpty {
            FlowEmptyState(systemImage: "magnifyingglass", title: FlowStrings.projectsNoSearchResults(query: model.search), description: FlowStrings.projectsNoResultsDescription)
        } else if model.filter != "all" {
            FlowEmptyState(systemImage: "folder", title: FlowStrings.projectsNoFilterResults, description: FlowStrings.projectsNoResultsDescription)
        } else {
            FlowEmptyState(systemImage: "folder", title: FlowStrings.projectsEmptyTitle, description: FlowStrings.projectsEmptyDescription)
        }
    }
}

// MARK: - My tasks

/// `MyTasksViewModel` in ListScreens.kt.
@MainActor
@Observable
final class MyTasksModel {
    private(set) var filter = "open"
    private(set) var search = ""
    /// "Open" is filtered on the server (`excludeStatus`), so the pages and counts agree.
    let list = PagedList<TaskItem>()
    /// The active projects the "New task" picker offers.
    let pickerProjects = PagedList<Project>()
    @ObservationIgnored private var started = false
    @ObservationIgnored private var pickerLoaded = false

    init(store: FlowStore) {
        list.fetch = { [weak self, store] page, _ in
            let (status, exclude) = FlowLogic.myTaskStatus(self?.filter ?? "open")
            let search = self?.search ?? ""
            return try await store.myTasks(
                MyTaskQuery(search: search.isEmpty ? nil : search, status: status, excludeStatus: exclude),
                page: page,
                pageSize: FlowLogic.tasksPage
            )
        }
        pickerProjects.fetch = { [store] _, cursor in
            try await store.projects(ProjectQuery(isActive: true), limit: FlowLogic.pickerPage, cursor: cursor)
        }
    }

    func appeared() async {
        if started {
            await list.load(reset: false)
        } else {
            started = true
            await list.load(reset: true)
        }
    }

    func setFilter(_ value: String) {
        guard value != filter else { return }
        filter = value
        Task { await list.load(reset: true) }
    }

    func searched(_ text: String) async {
        let trimmed = text.trimmingCharacters(in: .whitespacesAndNewlines)
        guard trimmed != search else { return }
        search = trimmed
        await list.load(reset: true)
    }

    func openPicker() {
        guard !pickerLoaded else { return }
        pickerLoaded = true
        Task { await pickerProjects.load(reset: true) }
    }
}

/// My tasks: search, the status filter, the pages, and "New task" by way of a project.
struct MyTasksView: View {
    let env: AppEnvironment
    let store: FlowStore
    let model: MyTasksModel
    @Binding var picking: Bool
    let open: (FlowRoute) -> Void
    @State private var text = ""

    var body: some View {
        let list = model.list
        List {
            VStack(alignment: .leading, spacing: 10) {
                FlowSearchField(text: $text, placeholder: FlowStrings.myTasksSearchPlaceholder, identifier: "my-tasks-search")
                WrapLayout {
                    ForEach(FlowLogic.myTaskFilters, id: \.self) { key in
                        FlowChip(title: taskFilterLabel(key), selected: model.filter == key, identifier: "task-filter-\(key)") { model.setFilter(key) }
                    }
                }
            }
            .listRowSeparator(.hidden)
            .listRowInsets(EdgeInsets(top: Tokens.Spacing.s, leading: Tokens.Spacing.l, bottom: Tokens.Spacing.m, trailing: Tokens.Spacing.l))

            if list.loading && list.items.isEmpty {
                FlowLoadingView(identifier: "my-tasks-loading").listRowSeparator(.hidden)
            } else if list.error != nil && list.items.isEmpty {
                FlowLoadError(title: FlowStrings.myTasksLoadError, error: list.error) { await list.load(reset: true) }
                    .listRowSeparator(.hidden)
            } else {
                PagedRows(list: list, rowIdentifier: "my-task-row") {
                    empty
                } row: { task in
                    Button {
                        if let projectID = task.projectID { open(.task(projectID: projectID, taskID: task.id)) }
                    } label: {
                        TaskRow(task: task, showProject: true)
                    }
                    .buttonStyle(.plain)
                    .listRowInsets(flowRowInsets)
                }
            }
        }
        .listStyle(.plain)
        .accessibilityIdentifier("my-task-list")
        .navigationTitle(FlowStrings.myTasksTitle)
        .toolbar {
            ToolbarItem(placement: .primaryAction) {
                Button { picking = true } label: { Image(systemName: "plus") }
                    .accessibilityLabel(FlowStrings.myTasksNewTask)
                    .accessibilityIdentifier("new-task")
            }
        }
        .refreshable { await list.load(reset: false) }
        .task { await model.appeared() }
        .task(id: text) {
            try? await Task.sleep(for: FlowLogic.searchDebounce)
            guard !Task.isCancelled else { return }
            await model.searched(text)
        }
        .onChange(of: store.changes) { _, _ in Task { await list.load(reset: false) } }
        .onChange(of: picking, initial: true) { _, now in if now { model.openPicker() } }
        .realtimeRefresh(env, topics: flowTopics) { await list.load(reset: false) }
        .sheet(isPresented: $picking) {
            ProjectPickerSheet(list: model.pickerProjects) { project in
                picking = false
                open(.newTask(projectID: project.id))
            }
        }
    }

    @ViewBuilder
    private var empty: some View {
        if !model.search.isEmpty {
            FlowEmptyState(systemImage: "magnifyingglass", title: FlowStrings.myTasksNoSearchResults(query: model.search), description: FlowStrings.myTasksNoResultsDescription)
        } else if model.filter != "open" {
            FlowEmptyState(systemImage: "checkmark.square", title: FlowStrings.myTasksNoFilterResults, description: FlowStrings.myTasksNoResultsDescription)
        } else {
            FlowEmptyState(systemImage: "checkmark.square", title: FlowStrings.myTasksEmptyTitle, description: FlowStrings.myTasksEmptyDescription)
        }
    }
}

/// "Pick a project": a new task lives in a project (`POST /api/tasks/projects/{projectId}`).
private struct ProjectPickerSheet: View {
    let list: PagedList<Project>
    let pick: (Project) -> Void
    @Environment(\.dismiss) private var dismiss

    var body: some View {
        NavigationStack {
            List {
                if list.loading && list.items.isEmpty {
                    FlowLoadingView().listRowSeparator(.hidden)
                } else if list.error != nil && list.items.isEmpty {
                    FlowLoadError(title: FlowStrings.projectsLoadError, error: list.error) { await list.load(reset: true) }
                        .listRowSeparator(.hidden)
                } else {
                    PagedRows(list: list, rowIdentifier: "picker-project-row") {
                        Text(FlowStrings.myTasksNoProjects)
                            .font(.inter(.subheadline))
                            .foregroundStyle(Tokens.Palette.mutedForeground)
                            .multilineTextAlignment(.center)
                            .frame(maxWidth: .infinity)
                            .padding(Tokens.Spacing.xl)
                    } row: { project in
                        Button { pick(project) } label: {
                            RecordRow(title: project.name, subtitle: project.code) {
                                ColorSwatch(color: storedColor(project.color), size: 32)
                            } badge: {
                                ProjectStatusBadge(status: project.status)
                            }
                        }
                        .buttonStyle(.plain)
                        .listRowInsets(flowRowInsets)
                    }
                }
            }
            .listStyle(.plain)
            .accessibilityIdentifier("picker-list")
            .refreshable { await list.load(reset: false) }
            .navigationTitle(FlowStrings.myTasksPickProject)
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) {
                    Button(FlowStrings.commonCancel) { dismiss() }
                        .accessibilityIdentifier("project-picker-cancel")
                }
            }
        }
        .presentationDetents([.large])
        .accessibilityIdentifier("project-picker")
    }
}
