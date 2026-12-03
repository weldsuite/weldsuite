import Observation
import SwiftUI
import WeldCore
import WeldUI

/// Home's numbers and short lists, all server totals (`pagination.totalCount`), so they stay right past one page.
struct HomeData {
    let projects: [Project]
    let activeProjects: Int
    let openTasks: [TaskItem]
    let openCount: Int
    let assignedCount: Int
    let overdueCount: Int
    let doneCount: Int
}

/// `HomeViewModel` in HomeScreen.kt.
@MainActor
@Observable
final class HomeModel {
    let home = Loader<HomeData>()

    init(store: FlowStore) {
        home.fetch = { [store] in
            let open = MyTaskQuery(excludeStatus: FlowLogic.openExcluded)
            var overdue = open
            overdue.dueDateBucket = "overdue"
            async let projects = store.projects(ProjectQuery(isActive: true), limit: 6, cursor: nil)
            async let tasks = store.myTasks(open, page: 1, pageSize: 8)
            async let all = store.myTasks(MyTaskQuery(), page: 1, pageSize: 1)
            async let late = store.myTasks(overdue, page: 1, pageSize: 1)
            async let done = store.myTasks(MyTaskQuery(status: "done"), page: 1, pageSize: 1)
            let (projectPage, taskPage, allPage, latePage, donePage) = try await (projects, tasks, all, late, done)
            return HomeData(
                projects: projectPage.items,
                activeProjects: projectPage.totalCount,
                openTasks: taskPage.items,
                openCount: taskPage.totalCount,
                assignedCount: allPage.totalCount,
                overdueCount: latePage.totalCount,
                doneCount: donePage.totalCount
            )
        }
    }
}

/// WeldFlow's home: the workspace's name, four counters, shortcuts, then recent projects and open tasks.
struct HomeView: View {
    let env: AppEnvironment
    let store: FlowStore
    let model: HomeModel
    let workspaceName: String
    let open: (FlowRoute) -> Void

    var body: some View {
        let state = model.home.state
        Group {
            if let data = state.data {
                content(data)
            } else if state.error == nil {
                FlowLoadingView(identifier: "home-loading")
            } else {
                FlowLoadError(title: FlowStrings.dashboardLoadError, error: state.error) { await model.home.load() }
            }
        }
        .navigationTitle(workspaceName.isEmpty ? FlowStrings.dashboardTitle : workspaceName)
        .task { await model.home.load() }
        .onChange(of: store.changes) { _, _ in Task { await model.home.load() } }
        .realtimeRefresh(env, topics: flowTopics) { await model.home.load() }
    }

    private func content(_ data: HomeData) -> some View {
        List {
            kpis(data)
                .listRowSeparator(.hidden)
                .listRowInsets(EdgeInsets(top: Tokens.Spacing.s, leading: Tokens.Spacing.l, bottom: Tokens.Spacing.s, trailing: Tokens.Spacing.l))
            quickActions
                .listRowSeparator(.hidden)
                .listRowInsets(EdgeInsets(top: Tokens.Spacing.m, leading: Tokens.Spacing.s, bottom: Tokens.Spacing.m, trailing: Tokens.Spacing.s))
            Section {
                if data.projects.isEmpty {
                    FlowEmptyState(systemImage: "folder", title: FlowStrings.dashboardNoProjectsTitle, description: FlowStrings.dashboardNoProjectsDescription)
                        .listRowSeparator(.hidden)
                } else {
                    ForEach(data.projects) { project in
                        Button { open(.project(projectID: project.id)) } label: { ProjectRow(project: project) }
                            .buttonStyle(.plain)
                            .listRowInsets(flowRowInsets)
                            .accessibilityIdentifier("home-project-row")
                    }
                }
            } header: {
                GroupTitle(text: FlowStrings.dashboardRecentProjects)
            }
            Section {
                if data.openTasks.isEmpty {
                    FlowEmptyState(systemImage: "checkmark.square", title: FlowStrings.dashboardNoTasksTitle, description: FlowStrings.dashboardNoTasksDescription)
                        .listRowSeparator(.hidden)
                } else {
                    ForEach(data.openTasks) { task in
                        Button {
                            if let projectID = task.projectID { open(.task(projectID: projectID, taskID: task.id)) }
                        } label: {
                            TaskRow(task: task, showProject: true)
                        }
                        .buttonStyle(.plain)
                        .listRowInsets(flowRowInsets)
                        .accessibilityIdentifier("home-task-row")
                    }
                }
            } header: {
                GroupTitle(text: FlowStrings.dashboardRecentTasks)
            }
        }
        .listStyle(.plain)
        .refreshable { await model.home.load() }
        .accessibilityIdentifier("home")
    }

    private func kpis(_ data: HomeData) -> some View {
        VStack(spacing: Tokens.Spacing.s) {
            HStack(spacing: Tokens.Spacing.s) {
                KpiCard(label: FlowStrings.dashboardActiveProjects, value: data.activeProjects, sub: FlowStrings.dashboardProjectCount(data.activeProjects), identifier: "kpi-active") {
                    open(.projects)
                }
                KpiCard(label: FlowStrings.dashboardOpenTasks, value: data.openCount, sub: FlowStrings.dashboardAssignedCount(data.assignedCount), identifier: "kpi-open") {
                    open(.myTasks)
                }
            }
            HStack(spacing: Tokens.Spacing.s) {
                KpiCard(
                    label: FlowStrings.dashboardOverdue,
                    value: data.overdueCount,
                    sub: FlowStrings.dashboardTaskCount(data.overdueCount),
                    identifier: "kpi-overdue",
                    warn: data.overdueCount > 0
                ) {
                    open(.myTasks)
                }
                KpiCard(label: FlowStrings.dashboardDone, value: data.doneCount, sub: FlowStrings.dashboardTaskCount(data.doneCount), identifier: "kpi-done", action: nil)
            }
        }
    }

    private var quickActions: some View {
        HStack(spacing: 0) {
            QuickAction(label: FlowStrings.dashboardProjects, systemImage: "folder", identifier: "action-projects") { open(.projects) }
            QuickAction(label: FlowStrings.dashboardMyTasks, systemImage: "checkmark.square", identifier: "action-my-tasks") { open(.myTasks) }
            // My tasks with its project picker up: the first step of a new task.
            QuickAction(label: FlowStrings.dashboardNewTask, systemImage: "plus", identifier: "action-new-task") { open(.pickProjectForTask) }
            QuickAction(label: FlowStrings.dashboardSettings, systemImage: "gearshape", identifier: "action-settings") { open(.settings) }
        }
    }
}

private struct KpiCard: View {
    let label: String
    let value: Int
    let sub: String
    let identifier: String
    var warn = false
    let action: (() -> Void)?

    var body: some View {
        let card = VStack(alignment: .leading, spacing: 2) {
            Text(label)
                .font(.inter(.caption, weight: .medium))
                .foregroundStyle(Tokens.Palette.mutedForeground)
                .lineLimit(1)
            Text(String(value))
                .font(.inter(.title2, weight: .bold))
                .foregroundStyle(warn ? Tokens.Status.danger : Tokens.Palette.foreground)
            Text(sub)
                .font(.inter(.caption))
                .foregroundStyle(Tokens.Palette.mutedForeground)
                .lineLimit(1)
        }
        .padding(Tokens.Spacing.m)
        .frame(maxWidth: .infinity, alignment: .leading)
        .background(Tokens.Palette.card, in: RoundedRectangle(cornerRadius: Tokens.Radius.xlarge))
        .overlay(RoundedRectangle(cornerRadius: Tokens.Radius.xlarge).stroke(Tokens.Palette.border, lineWidth: 1))
        if let action {
            Button(action: action) { card }
                .buttonStyle(.plain)
                .accessibilityElement(children: .combine)
                .accessibilityIdentifier(identifier)
        } else {
            card
                .accessibilityElement(children: .combine)
                .accessibilityIdentifier(identifier)
        }
    }
}

private struct QuickAction: View {
    let label: String
    let systemImage: String
    let identifier: String
    let action: () -> Void

    var body: some View {
        Button(action: action) {
            VStack(spacing: Tokens.Spacing.s) {
                Image(systemName: systemImage)
                    .font(.system(size: 20))
                    .foregroundStyle(Tokens.Palette.foreground)
                    .frame(width: 52, height: 52)
                    .background(Tokens.Palette.muted, in: RoundedRectangle(cornerRadius: 16))
                Text(label)
                    .font(.inter(.caption, weight: .medium))
                    .foregroundStyle(Tokens.Palette.mutedForeground)
                    .lineLimit(1)
            }
            .frame(maxWidth: .infinity)
            .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .accessibilityIdentifier(identifier)
    }
}
