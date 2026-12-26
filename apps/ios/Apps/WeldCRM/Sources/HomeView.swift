import SwiftUI
import WeldCore
import WeldUI

// The Home tab: `ui/HomeScreen.kt` in the Android app.

/// Home's day: the open tasks due today or earlier, the latest activity, and whether part of it failed.
private struct HomeDay: Equatable {
    let tasks: [CRMTask]
    let activities: [Activity]
    let partlyFailed: Bool
}

private let homeTaskLimit = 100
private let homeActivityLimit = 6

/// What the create button offers, in the Expo app's order.
private let homeCreateActions = ["person", "company", "task", "note", "deal", "activity"]

/// A task sheet Home shows: a task to read, or a new one (`task` nil).
private struct HomeTaskSheet: Identifiable {
    let id = UUID()
    let task: CRMTask?
}

/// A call's outcome, without letting a cancellation pass as a failure.
private func homeAttempt<T>(_ block: () async throws -> T) async throws -> Result<T, Error> {
    do {
        return .success(try await block())
    } catch let cancelled as CancellationError {
        throw cancelled
    } catch {
        return .failure(error)
    }
}

private func homeGreeting(_ now: Date) -> String {
    let hour = Calendar.current.component(.hour, from: now)
    if hour < 12 { return CRMStrings.homeGreetingMorning }
    if hour < 18 { return CRMStrings.homeGreetingAfternoon }
    return CRMStrings.homeGreetingEvening
}

private func homeActivityIcon(_ type: String) -> String {
    switch type {
    case "call": return "lucide-phone"
    case "email": return "lucide-mail"
    case "meeting": return "lucide-video"
    case "note": return "lucide-file-text"
    case "task": return "lucide-square-check"
    default: return "lucide-chart-line"
    }
}

private func homeCreateLabel(_ action: String) -> String {
    switch action {
    case "person": return CRMStrings.homeActionsAddPerson
    case "company": return CRMStrings.homeActionsAddCompany
    case "task": return CRMStrings.homeActionsNewTask
    case "note": return CRMStrings.homeActionsNewNote
    case "deal": return CRMStrings.homeActionsCreateDeal
    default: return CRMStrings.homeActionsLogActivity
    }
}

/// The side margin of Home's rows (Android's 20 dp content padding).
private let homeInset: CGFloat = 20

extension View {
    /// A row of Home's list: the page's margin, no separator.
    fileprivate func homeRow(top: CGFloat = 0) -> some View {
        listRowInsets(EdgeInsets(top: top, leading: homeInset, bottom: 0, trailing: homeInset))
            .listRowBackground(Tokens.Palette.background)
            .listRowSeparator(.hidden)
    }
}

/// The Home tab (the Expo app's `(tabs)/index`): a greeting and today's date,
/// the create button, the person's open tasks due today or earlier, and the
/// workspace's latest activity. Tags `home`, `home-greeting`, `home-create`,
/// `home-all-tasks`, `task-row`, `activity-row`.
struct HomeView: View {
    let store: CRMStore
    let userId: String
    let userName: String?
    let nav: CRMNav

    @State private var day = Loader<HomeDay>()
    @State private var createOpen = false
    /// The create action picked, run once its sheet has gone.
    @State private var pendingCreate: String? = nil
    @State private var sheet: HomeTaskSheet? = nil
    // Tasks ticked here stay on the list (struck through) until the next pull or visit, as in the Expo app.
    @State private var toggled: [String: CRMTask] = [:]
    @State private var pending: Set<String> = []

    var body: some View {
        let firstLoad = day.state.data == nil && day.state.error == nil
        let tasks = shownTasks
        let activities = day.state.data?.activities ?? []
        List {
            HomeHeader(userName: userName) { createOpen = true }
                .homeRow(top: Tokens.Spacing.l)
            HomeSectionTitle(CRMStrings.homeToday) {
                Button {
                    nav.open(.tasks())
                } label: {
                    Text(CRMStrings.homeAllTasks)
                        .font(.inter(.subheadline, weight: .medium))
                        .foregroundStyle(Tokens.Palette.mutedForeground)
                }
                .buttonStyle(.plain)
                .tagged("home-all-tasks")
            }
            .homeRow()
            if firstLoad {
                ProgressView()
                    .frame(maxWidth: .infinity)
                    .padding(.vertical, Tokens.Spacing.xl)
                    .homeRow()
            } else if tasks.isEmpty {
                HomeEmptyText(CRMStrings.homeNothingDue)
                    .homeRow()
            } else {
                ForEach(tasks) { task in
                    TaskItem(task: task, onToggle: { toggle(task) }, onClick: { nav.open(.task(id: task.id, title: task.title)) }, inset: homeInset)
                }
            }
            HomeSectionTitle(CRMStrings.homeRecentActivities) {
                EmptyView()
            }
            .homeRow(top: 28)
            if !firstLoad, activities.isEmpty {
                HomeEmptyText(CRMStrings.homeNoActivity)
                    .homeRow()
            }
            ForEach(activities) { activity in
                HomeActivityRow(activity: activity) { openActivity(activity) }
                    .listRowInsets(EdgeInsets(top: 0, leading: homeInset, bottom: 0, trailing: homeInset))
                    .listRowBackground(Tokens.Palette.background)
                    .listRowSeparatorTint(Tokens.Palette.border)
                    .alignmentGuide(.listRowSeparatorLeading) { dimensions in dimensions[.leading] }
            }
            BottomSpace()
                .homeRow()
        }
        .crmList()
        .tagged("home")
        .refreshable {
            toggled = [:]
            await day.refresh()
        }
        // The greeting is the page's heading, as on Android; pushed pages keep their bars.
        .navigationTitle(CRMStrings.tabsHome)
        .toolbar(.hidden, for: .navigationBar)
        .loads(day, store: store, id: AnyHashable(userId)) { [store, userId] in
            async let taskPart = homeAttempt {
                try await store.tasks(limit: homeTaskLimit, assigneeId: userId).items
            }
            async let activityPart = homeAttempt {
                try await store.activities(limit: homeActivityLimit).items
            }
            let taskResult = try await taskPart
            let activityResult = try await activityPart
            // Nothing came back: the loader keeps what it had and reports the failure.
            if case let .failure(error) = taskResult, case .failure = activityResult { throw error }
            var partlyFailed = false
            var dueTasks: [CRMTask] = []
            var latest: [Activity] = []
            switch taskResult {
            case let .success(value): dueTasks = value
            case .failure: partlyFailed = true
            }
            switch activityResult {
            case let .success(value): latest = value
            case .failure: partlyFailed = true
            }
            return HomeDay(tasks: dueTasks, activities: latest, partlyFailed: partlyFailed)
        }
        .onAppear {
            // A visit starts over: ticked tasks go once the reload has them done.
            toggled = [:]
        }
        .onChange(of: day.state.error) { _, error in
            if error != nil { nav.notify(CRMStrings.homeLoadFailed) }
        }
        .onChange(of: day.state.data) { _, data in
            if data?.partlyFailed == true { nav.notify(CRMStrings.homeLoadFailed) }
        }
        .sheet(isPresented: $createOpen, onDismiss: { runPendingCreate() }) {
            OptionSheet(
                CRMStrings.homeCreate,
                options: homeCreateActions.map { SheetOption(value: $0, label: homeCreateLabel($0)) },
                selected: []
            ) { action in
                pendingCreate = action
                createOpen = false
            }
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

    /// The loaded tasks, a ticked one as it was ticked while its write is on
    /// its way, and the ones ticked here that the reload no longer has; the
    /// soonest due first.
    private var shownTasks: [CRMTask] {
        // Here, not in the load: the workspace's time zone can arrive after the tasks.
        let loaded = CRMLogic.dueToday(day.state.data?.tasks ?? [])
        let ids = Set(loaded.map(\.id))
        let shown = loaded.map { task in pending.contains(task.id) ? (toggled[task.id] ?? task) : task }
        let extra = toggled.values.filter { !ids.contains($0.id) }.sorted { $0.id < $1.id }
        let epoch = Date(timeIntervalSince1970: 0)
        return (shown + extra).enumerated()
            .sorted { lhs, rhs in
                let left = WeldDate.parse(lhs.element.dueDate) ?? epoch
                let right = WeldDate.parse(rhs.element.dueDate) ?? epoch
                return left == right ? lhs.offset < rhs.offset : left < right
            }
            .map(\.element)
    }

    @MainActor
    private func toggle(_ task: CRMTask) {
        let next = task.completed ? "todo" : "done"
        let before = toggled[task.id]
        toggled[task.id] = TaskItem.marked(task, status: next)
        pending.insert(task.id)
        Task {
            do {
                let saved = try await store.updateTask(task.id, TaskInput(status: next))
                toggled[saved.id] = saved
            } catch is CancellationError {
                toggled[task.id] = before
            } catch {
                toggled[task.id] = before
                nav.notify(CRMStrings.tasksUpdateFailed)
            }
            pending.remove(task.id)
        }
    }

    private func openActivity(_ activity: Activity) {
        if activity.type == "note" {
            nav.open(.note(id: activity.id))
        } else if let record = activity.record {
            nav.open(
                record.kind == .company
                    ? .company(id: record.id, name: record.name, tab: "activity")
                    : .person(id: record.id, name: record.name, tab: "activity")
            )
        }
    }

    /// The create action picked in the sheet, once the sheet has gone (a
    /// second sheet can't come up while the first is still leaving).
    private func runPendingCreate() {
        guard let action = pendingCreate else { return }
        pendingCreate = nil
        switch action {
        case "person": nav.open(.newPerson())
        case "company": nav.open(.newCompany)
        case "task": sheet = HomeTaskSheet(task: nil)
        case "note": nav.open(.note(id: nil))
        case "deal": nav.open(.newDeal())
        case "activity": nav.open(.newActivity())
        default: break
        }
    }
}

/// The greeting with the first name, today's date, and the create button.
private struct HomeHeader: View {
    let userName: String?
    let onCreate: () -> Void

    var body: some View {
        let greeting = homeGreeting(Date())
        let firstName = userName?.trimmed.split(separator: " ").first.map(String.init).flatMap { $0.isEmpty ? nil : $0 }
        HStack(alignment: .top, spacing: Tokens.Spacing.m) {
            VStack(alignment: .leading, spacing: Tokens.Spacing.xs) {
                Text(firstName.map { "\(greeting), \($0)" } ?? greeting)
                    .font(.inter(.title, weight: .bold))
                    .foregroundStyle(Tokens.Palette.foreground)
                    .accessibilityAddTraits(.isHeader)
                    .tagged("home-greeting")
                Text(Date().formatted(.dateTime.weekday(.wide).day().month(.wide)))
                    .font(.inter(.callout))
                    .foregroundStyle(Tokens.Palette.mutedForeground)
            }
            .frame(maxWidth: .infinity, alignment: .leading)
            Button(action: onCreate) {
                LucideIcon("lucide-plus")
                    .font(.system(size: 18, weight: .medium))
                    .foregroundStyle(Tokens.Palette.primaryForeground)
                    .frame(width: 44, height: 44)
                    .background(Tokens.Palette.primary, in: Circle())
            }
            .buttonStyle(.plain)
            .accessibilityLabel(CRMStrings.homeCreate)
            .tagged("home-create")
        }
        .padding(.bottom, 28)
    }
}

/// A section's title, with an action on the right.
private struct HomeSectionTitle<Action: View>: View {
    let title: String
    @ViewBuilder var action: () -> Action

    init(_ title: String, @ViewBuilder action: @escaping () -> Action) {
        self.title = title
        self.action = action
    }

    var body: some View {
        HStack(spacing: Tokens.Spacing.s) {
            Text(title)
                .font(.inter(.callout, weight: .semibold))
                .foregroundStyle(Tokens.Palette.foreground)
                .frame(maxWidth: .infinity, alignment: .leading)
                .accessibilityAddTraits(.isHeader)
            action()
        }
        .padding(.bottom, Tokens.Spacing.s)
    }
}

/// A muted line where a section has nothing.
private struct HomeEmptyText: View {
    let text: String

    init(_ text: String) {
        self.text = text
    }

    var body: some View {
        Text(text)
            .font(.inter(.subheadline))
            .foregroundStyle(Tokens.Palette.mutedForeground)
            .frame(maxWidth: .infinity, alignment: .leading)
            .padding(.vertical, Tokens.Spacing.s)
    }
}

/// One activity: its type's icon, the subject, and the record and time under
/// it. Opens the note or the record's Activity tab (tag `activity-row`).
private struct HomeActivityRow: View {
    let activity: Activity
    let onClick: () -> Void

    private var opens: Bool {
        activity.type == "note" || activity.record != nil
    }

    var body: some View {
        Group {
            if opens {
                Button(action: onClick) { content }
                    .buttonStyle(.plain)
            } else {
                content
            }
        }
        .accessibilityElement(children: .combine)
        .accessibilityLabel(activity.subject)
        .tagged("activity-row")
    }

    private var content: some View {
        let time = WeldDate.parse(activity.createdAt)?.formatted(.dateTime.day().month(.abbreviated).hour().minute())
        let meta = [CRMLogic.text(activity.record?.name), time].compactMap { $0 }.joined(separator: " · ")
        return HStack(spacing: Tokens.Spacing.m) {
            LucideIcon(homeActivityIcon(activity.type))
                .font(.system(size: 15))
                .foregroundStyle(Tokens.Palette.mutedForeground)
                .frame(width: 16)
                .accessibilityHidden(true)
            VStack(alignment: .leading, spacing: 2) {
                Text(activity.subject)
                    .font(.inter(.callout))
                    .foregroundStyle(Tokens.Palette.foreground)
                    .lineLimit(1)
                if !meta.isEmpty {
                    Text(meta)
                        .font(.inter(.caption))
                        .foregroundStyle(Tokens.Palette.mutedForeground)
                        .lineLimit(1)
                }
            }
            Spacer(minLength: 0)
        }
        .padding(.vertical, Tokens.Spacing.m)
        .contentShape(Rectangle())
    }
}
