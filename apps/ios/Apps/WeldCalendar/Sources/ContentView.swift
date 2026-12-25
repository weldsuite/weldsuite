import SwiftUI
import WeldCore
import WeldUI

/// The two tabs: the events as a list, and the calendar itself.
enum CalendarTab: String, Hashable {
    case list, calendar
}

/// A screen pushed on a tab's stack. On the calendar tab the year is the
/// root; the month and the day show the navigation's focus day, so their
/// back buttons read the screen below: "‹ 2026" on a month, "‹ December" on a day.
enum Route: Hashable {
    case month
    case day
    case event(String)
    case settings
}

/// How the day screen lays out its events.
enum DayMode: String, CaseIterable, Identifiable {
    case one, multi
    var id: String { rawValue }
}

/// How the month screen draws a day's events.
enum MonthMode: String, CaseIterable, Identifiable {
    case compact, stacked, details, list
    var id: String { rawValue }
}

/// Where the app is: the focus day, the stack, and what's open over it.
@MainActor
@Observable
final class CalendarNav {
    var tab: CalendarTab {
        didSet { UserDefaults.standard.set(tab.rawValue, forKey: Self.tabKey) }
    }
    var focus: Day
    /// The calendar tab's stack.
    var path: [Route] {
        didSet { saveLevel() }
    }
    /// The list tab's stack, and the day at its top.
    var listPath: [Route] = []
    /// The screens the person left the calendar tab on. A stack inside a tab
    /// draws only its first screen when it starts with several, so they go
    /// on once the tab has appeared.
    private var restoring: [Route]?
    var listFocus: Day
    var form: FormMode?
    var showCalendars = false
    var showInbox = false
    var searching = false
    /// Goes up when Today is tapped: the screens scroll to it.
    private(set) var todayTaps = 0

    var dayMode: DayMode {
        didSet { UserDefaults.standard.set(dayMode.rawValue, forKey: Self.dayModeKey) }
    }
    var monthMode: MonthMode {
        didSet { UserDefaults.standard.set(monthMode.rawValue, forKey: Self.monthModeKey) }
    }

    private static let tabKey = "weldcalendar.tab"
    private static let levelKey = "weldcalendar.level"
    private static let dayModeKey = "weldcalendar.dayMode"
    private static let monthModeKey = "weldcalendar.monthMode"

    init() {
        let defaults = UserDefaults.standard
        let today = Day(Date(), calendar: CalendarDates.calendar())
        tab = defaults.string(forKey: Self.tabKey).flatMap(CalendarTab.init(rawValue:)) ?? .calendar
        focus = today
        listFocus = today
        dayMode = defaults.string(forKey: Self.dayModeKey).flatMap(DayMode.init(rawValue:)) ?? .one
        monthMode = defaults.string(forKey: Self.monthModeKey).flatMap(MonthMode.init(rawValue:)) ?? .details
        // Back where the person left: the day by default, as Calendar opens.
        path = []
        switch defaults.string(forKey: Self.levelKey) {
        case "year": restoring = nil
        case "month": restoring = [.month]
        default: restoring = [.month, .day]
        }
    }

    /// Puts back the screens the calendar tab was left on, without the push:
    /// one at a time, as the stack draws only the first of several it gets at once.
    func restorePath() async {
        guard let screens = restoring else { return }
        restoring = nil
        var transaction = Transaction()
        transaction.disablesAnimations = true
        for screen in screens {
            guard path.count < screens.count else { return }
            withTransaction(transaction) { path.append(screen) }
            try? await Task.sleep(for: .milliseconds(30))
        }
    }

    var today: Day { Day(Date(), calendar: CalendarDates.calendar()) }

    func goToday() {
        focus = today
        listFocus = today
        todayTaps += 1
    }

    func open(month: YearMonth) {
        focus = month == YearMonth(today) ? today : month.firstDay
        path = [.month]
    }

    func open(day: Day) {
        tab = .calendar
        focus = day
        if path.last == .day { return }
        path = [.month, .day]
    }

    func open(event id: String) {
        push(.event(id))
    }

    /// Onto the open tab's stack.
    func push(_ route: Route) {
        switch tab {
        case .list: listPath.append(route)
        case .calendar: path.append(route)
        }
    }

    private func saveLevel() {
        let level: String
        switch path.last(where: { $0 == .month || $0 == .day }) {
        case .day?: level = "day"
        case .month?: level = "month"
        default: level = "year"
        }
        UserDefaults.standard.set(level, forKey: Self.levelKey)
    }
}

/// WeldCalendar once signed in, in a workspace and unlocked: Apple's
/// Calendar, on the workspace's calendars.
struct ContentView: View {
    let env: AppEnvironment
    let store: CalendarStore
    let person: Person
    let workspace: WorkspaceRef
    let workspaces: [WorkspaceRef]
    @Binding var appearance: AppAppearance
    /// A `weldcalendar://` link the app hasn't opened yet.
    @Binding var link: CalendarLink?

    @State private var nav = CalendarNav()
    @State private var cache = EventCache()
    @State private var account: CalendarAccount

    init(env: AppEnvironment, store: CalendarStore, person: Person, workspace: WorkspaceRef, workspaces: [WorkspaceRef], appearance: Binding<AppAppearance>, link: Binding<CalendarLink?>) {
        self.env = env
        self.store = store
        self.person = person
        self.workspace = workspace
        self.workspaces = workspaces
        _appearance = appearance
        _link = link
        _account = State(initialValue: CalendarAccount(env: env, person: person, workspace: workspace, workspaces: workspaces))
        SystemBars.reset()
    }

    var body: some View {
        TabView(selection: $nav.tab.ticking()) {
            NavigationStack(path: $nav.listPath) {
                ListScreen(store: store, nav: nav)
                    .panelScreen("list")
                    .navigationDestination(for: Route.self, destination: destination)
            }
            .tabItem { Image("lucide-list", label: Text(CalendarStrings.tabsList)) }
            .tag(CalendarTab.list)
            .accessibilityIdentifier("tab-list")

            NavigationStack(path: $nav.path) {
                YearView(store: store, nav: nav)
                    .panelScreen("year")
                    .navigationDestination(for: Route.self, destination: destination)
                    .task { await nav.restorePath() }
            }
            .tabItem { Image("lucide-calendar", label: Text(CalendarStrings.tabsCalendar)) }
            .tag(CalendarTab.calendar)
            .accessibilityIdentifier("tab-calendar")
        }
        .overlay {
            if nav.searching {
                SearchView(store: store, nav: nav)
                    .transition(.opacity)
            }
        }
        .animation(.easeOut(duration: 0.2), value: nav.searching)
        .sheet(item: $nav.form) { mode in
            EventFormView(store: store, mode: mode) { deleted in
                nav.path.removeAll { $0 == .event(deleted) }
                nav.listPath.removeAll { $0 == .event(deleted) }
            }
            .calendarLook()
        }
        .sheet(isPresented: $nav.showCalendars) {
            CalendarsView(env: env, store: store, person: person, workspace: workspace, workspaces: workspaces, appearance: $appearance)
                .calendarLook()
        }
        .sheet(isPresented: $nav.showInbox) {
            InboxView(store: store, nav: nav, me: person)
                .calendarLook()
        }
        .calendarLook()
        .environment(cache)
        .environment(account)
        .onChange(of: workspaces.map(\.id) + [workspace.id, person.id]) {
            account.person = person
            account.workspace = workspace
            account.workspaces = workspaces
        }
        .task(id: workspace.id) {
            store.use(workspace: workspace.id)
            cache.clear()
            await store.refreshCalendars()
        }
        .realtimeRefresh(env, topics: calendarTopics) {
            await store.refreshCalendars()
            await cache.refresh(store)
        }
        // A tapped notification opens its event, as the Expo app's handler did.
        .onChange(of: PushCenter.shared.pendingTap, initial: true) {
            guard let tap = env.takePushTap(), let eventID = eventIDFromPush(tap.values) else { return }
            open(.event(eventID))
        }
        .onChange(of: link, initial: true) {
            guard let target = link else { return }
            link = nil
            open(target)
        }
    }

    @ViewBuilder private func destination(_ route: Route) -> some View {
        switch route {
        case .month:
            MonthView(store: store, nav: nav)
                .pageSurface()
                .panelScreen("month")
        case .day:
            DayView(store: store, nav: nav)
                .pageSurface()
                .panelScreen("day")
        case let .event(eventID):
            EventView(env: env, store: store, nav: nav, eventID: eventID)
                .pageSurface()
                .panelScreen(route: route)
        case .settings:
            SettingsView(env: env, person: person, workspace: workspace, workspaces: workspaces, appearance: $appearance)
                .navigationTitle(CoreStrings.settingsTitle)
                .calendarLook()
                .pageSurface()
                .panelScreen("settings")
        }
    }

    private func open(_ target: CalendarLink) {
        switch target {
        case let .event(eventID):
            nav.form = nil
            nav.open(event: eventID)
        case let .editEvent(eventID):
            nav.form = .edit(eventID)
        case let .newEvent(day):
            nav.form = .new(day)
        case let .tab(target):
            switch target {
            case .agenda:
                nav.tab = .list
                nav.goToday()
            case .month:
                nav.tab = .calendar
                nav.open(month: YearMonth(nav.today))
            case .calendars: nav.showCalendars = true
            case .more: nav.showCalendars = true
            }
        }
    }
}

extension View {
    /// The system's font and Calendar's red, over WeldUI's Inter and brand colour.
    func calendarLook() -> some View {
        font(.body)
            .tint(CalStyle.red)
            .buttonBorderShape(.automatic)
    }
}

extension DayMode {
    var title: String {
        switch self {
        case .one: return CalendarStrings.dayViewOneDay
        case .multi: return CalendarStrings.dayViewMultiDay
        }
    }

    var image: String {
        switch self {
        case .one: return "calendar.day.timeline.left"
        case .multi: return "rectangle.split.2x1"
        }
    }
}

extension MonthMode {
    var title: String {
        switch self {
        case .compact: return CalendarStrings.monthViewCompact
        case .stacked: return CalendarStrings.monthViewStacked
        case .details: return CalendarStrings.monthViewDetails
        case .list: return CalendarStrings.monthViewList
        }
    }

    var image: Image {
        switch self {
        case .compact: return Image(systemName: "square.grid.3x3")
        case .stacked: return Image(systemName: "rectangle.grid.1x2")
        case .details: return Image(uiImage: Self.detailsIcon)
        case .list: return Image(systemName: "list.bullet.below.rectangle")
        }
    }

    /// Calendar's own Details icon, two boxes with a line of text each, which no public symbol draws.
    private static let detailsIcon: UIImage = {
        let size = CGSize(width: 25, height: 22)
        let image = UIGraphicsImageRenderer(size: size).image { _ in
            UIColor.black.setStroke()
            let line: CGFloat = 1.6
            let boxHeight: CGFloat = 8.2
            for (index, length) in [CGFloat(14.5), 7.5].enumerated() {
                let top = 1.53 + CGFloat(index) * (boxHeight + 3.4)
                let box = UIBezierPath(
                    roundedRect: CGRect(x: 1.2, y: top, width: size.width - 2.4, height: boxHeight),
                    cornerRadius: 2.4
                )
                box.lineWidth = line
                box.stroke()
                let text = UIBezierPath()
                text.move(to: CGPoint(x: 5.6, y: top + boxHeight / 2))
                text.addLine(to: CGPoint(x: 5.6 + length, y: top + boxHeight / 2))
                text.lineWidth = line
                text.lineCapStyle = .round
                text.stroke()
            }
        }
        return image.withRenderingMode(.alwaysTemplate)
    }()
}
