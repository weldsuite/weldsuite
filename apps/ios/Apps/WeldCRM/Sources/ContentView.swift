import Observation
import SwiftUI
import WeldCore
import WeldUI

// WeldCRM once signed in: `ui/WeldCRMApp.kt` in the Android app. Android has
// one stack with the tab bar on its five roots; here each tab has its own
// NavigationStack, and a route opens on the stack of the tab that is up.

/// The hub topics that change what WeldCRM shows: the CRM's entity events and
/// personal tasks. Any of them reloads the screens on display.
enum CRMTopics {
    static let all = [
        "customer", "contact", "person", "contact_link", "company", "opportunity", "activity",
        "customer_list", "pipeline", "pipeline_stage", "custom_field", "sequence", "customer_status", "task",
    ]
}

/// A `weldcrm://` link the app was opened with, waiting until the tabs are on screen.
@MainActor
@Observable
final class CRMLinks {
    static let shared = CRMLinks()
    var pending: CRMRoute?
}

/// What a screen can do besides its own work: open another route, replace
/// itself with one (after a create), go back, and show a short message.
struct CRMNav {
    let open: (CRMRoute) -> Void
    let replace: (CRMRoute) -> Void
    let back: () -> Void
    let notify: (String) -> Void

    /// For previews and tests: does nothing.
    static var inert: CRMNav {
        CRMNav(open: { _ in }, replace: { _ in }, back: {}, notify: { _ in })
    }
}

/// What a tab was asked to do when a route opened it (`?filter=`, `?new=1`);
/// the tab's screen takes it once (reads it, then sets it back to nil / false).
@MainActor
@Observable
final class TabRequests {
    var companiesFilter: String?
    var peopleFilter: String?
    var createTask = false
}

/// Which tab is up, each tab's pushed pages, and the tabs' requests.
@MainActor
@Observable
final class CRMNavigator {
    var tab: CRMTab = .tasks
    var paths: [CRMTab: [CRMRoute]] = [:]
    let requests = TabRequests()

    func path(_ tab: CRMTab) -> Binding<[CRMRoute]> {
        Binding(get: { self.paths[tab] ?? [] }, set: { self.paths[tab] = $0 })
    }

    /// The tab a route is, nil for a pushed page.
    static func tab(of route: CRMRoute) -> CRMTab? {
        switch route {
        case .home, .tasks: return .tasks
        case .companies: return .companies
        case .people: return .people
        case .deals: return .deals
        case .sequences: return .sequences
        default: return nil
        }
    }

    /// A tap, a link or a notification: a tab (on its first page, with the
    /// route's request), or a page pushed on the tab that is up.
    func open(_ route: CRMRoute) {
        // More is gone: its settings open from the avatar menu.
        if route == .more {
            open(.settings)
            return
        }
        if let tab = Self.tab(of: route) {
            switch route {
            case let .companies(filter): requests.companiesFilter = filter
            case let .people(filter): requests.peopleFilter = filter
            case let .tasks(create): if create { requests.createTask = true }
            default: break
            }
            paths[tab] = []
            self.tab = tab
            // A link's "new deal" starts one on the deals tab.
            if case .deals(create: true) = route { paths[tab] = [.newDeal()] }
            return
        }
        // Not the page on top again (a double tap, the same link twice).
        if paths[tab]?.last != route { paths[tab, default: []].append(route) }
    }

    /// The page on top makes way for `route` (a form that created its record opens it).
    func replace(_ route: CRMRoute) {
        guard Self.tab(of: route) == nil else {
            open(route)
            return
        }
        var path = paths[tab] ?? []
        if !path.isEmpty { path.removeLast() }
        if path.last != route { path.append(route) }
        paths[tab] = path
    }

    /// The page on top closes.
    func back() {
        guard var path = paths[tab], !path.isEmpty else { return }
        path.removeLast()
        paths[tab] = path
    }
}

/// WeldCRM once signed in, in a workspace and unlocked: Tasks, Companies,
/// People, Deals and Sequences, each with its pages. Settings open from the
/// avatar in each tab's header.
struct ContentView: View {
    let env: AppEnvironment
    let store: CRMStore
    let person: Person
    let workspace: WorkspaceRef
    let workspaces: [WorkspaceRef]
    @Binding var appearance: AppAppearance

    @Environment(Toaster.self) private var toaster
    @State private var navigator = CRMNavigator()

    init(env: AppEnvironment, store: CRMStore, person: Person, workspace: WorkspaceRef, workspaces: [WorkspaceRef], appearance: Binding<AppAppearance>) {
        self.env = env
        self.store = store
        self.person = person
        self.workspace = workspace
        self.workspaces = workspaces
        _appearance = appearance
    }

    var body: some View {
        TabView(selection: $navigator.tab.ticking()) {
            stack(.tasks) {
                TasksView(store: store, userId: person.id, requests: navigator.requests, nav: nav)
            }
            .tabItem { Label(CRMStrings.tabsTasks, image: "lucide-square-check") }
            .tag(CRMTab.tasks)
            .accessibilityIdentifier("tab-tasks")

            stack(.companies) {
                ContactsView(store: store, kind: .company, requests: navigator.requests, nav: nav)
            }
            .tabItem { Label(CRMStrings.tabsCompanies, image: "lucide-building") }
            .tag(CRMTab.companies)
            .accessibilityIdentifier("tab-companies")

            stack(.people) {
                ContactsView(store: store, kind: .person, requests: navigator.requests, nav: nav)
            }
            .tabItem { Label(CRMStrings.tabsPeople, image: "lucide-user") }
            .tag(CRMTab.people)
            .accessibilityIdentifier("tab-people")

            stack(.deals) {
                DealsView(store: store, create: false, nav: nav)
            }
            .tabItem { Label(CRMStrings.tabsDeals, image: "lucide-handshake") }
            .tag(CRMTab.deals)
            .accessibilityIdentifier("tab-deals")

            stack(.sequences) {
                SequencesView(store: store, nav: nav)
            }
            .tabItem { Label(CRMStrings.tabsSequences, image: "lucide-workflow") }
            .tag(CRMTab.sequences)
            .accessibilityIdentifier("tab-sequences")
        }
        // Any CRM change on the hub reloads what is on screen (the screens watch `store.changes`).
        .realtimeRefresh(env, topics: CRMTopics.all) { store.changed() }
        .task {
            // Another person or workspace than before: nothing cached carries over.
            store.use(person: person.id, workspace: workspace.id)
            takePushTap()
            takeLink()
        }
        .onChange(of: PushCenter.shared.pendingTap) { _, _ in takePushTap() }
        .onChange(of: CRMLinks.shared.pending) { _, _ in takeLink() }
    }

    /// What the screens get to open, replace, go back and show a message.
    private var nav: CRMNav {
        let navigator = navigator
        let toaster = toaster
        return CRMNav(
            open: { navigator.open($0) },
            replace: { navigator.replace($0) },
            back: { navigator.back() },
            notify: { toaster.show($0) }
        )
    }

    private func stack<Root: View>(_ tab: CRMTab, @ViewBuilder root: () -> Root) -> some View {
        NavigationStack(path: navigator.path(tab)) {
            root()
                .environment(\.crmAccount, CRMAccount(env: env, person: person, workspace: workspace, workspaces: workspaces))
                .panelScreen(route: tab)
                .navigationDestination(for: CRMRoute.self) { route in destination(route).pageSurface().panelScreen(route: route) }
        }
    }

    @ViewBuilder
    private func destination(_ route: CRMRoute) -> some View {
        switch route {
        case let .company(id, name, tab, edit):
            RecordView(store: store, kind: .company, id: id, name: name, tab: tab, startEditing: edit, nav: nav)
                .id(route)
        case let .person(id, name, tab, edit):
            RecordView(store: store, kind: .person, id: id, name: name, tab: tab, startEditing: edit, nav: nav)
                .id(route)
        case let .task(id, title):
            TaskView(store: store, id: id, title: title, nav: nav)
                .id(route)
        case let .enrollment(item, sequenceName):
            EnrollmentView(store: store, item: item, sequenceName: sequenceName, nav: nav)
                .id(route)
        case .newCompany:
            NewCompanyView(store: store, nav: nav)
        case let .newPerson(companyId, companyName):
            NewPersonView(store: store, companyId: companyId, companyName: companyName, nav: nav)
        case let .deal(id, name):
            DealView(store: store, id: id, name: name, nav: nav)
                .id(route)
        case let .newDeal(start):
            NewDealView(store: store, route: start, nav: nav)
        case .lists:
            ListsView(store: store, nav: nav)
        case let .listDetail(id, name, kind):
            ListDetailView(store: store, id: id, name: name, kind: kind, nav: nav)
                .id(route)
        case .notes:
            NotesView(store: store, nav: nav)
        case let .note(id, record):
            NoteView(store: store, id: id, record: record, nav: nav)
                .id(route)
        case let .sequenceDetail(id, name):
            SequenceView(store: store, id: id, name: name, nav: nav)
                .id(route)
        case let .newActivity(record, opportunityId):
            NewActivityView(store: store, record: record, opportunityId: opportunityId, nav: nav)
        case let .search(tab):
            switch tab {
            case .tasks:
                TasksView(store: store, userId: person.id, requests: TabRequests(), nav: nav, searching: true)
            case .companies:
                ContactsView(store: store, kind: .company, requests: TabRequests(), nav: nav, searching: true)
            case .people:
                ContactsView(store: store, kind: .person, requests: TabRequests(), nav: nav, searching: true)
            case .deals:
                DealsView(store: store, create: false, nav: nav, searching: true)
            case .sequences:
                SequencesView(store: store, nav: nav, searching: true)
            }
        case .settings:
            SettingsView(env: env, person: person, workspace: workspace, workspaces: workspaces, appearance: $appearance)
        case .home, .companies, .people, .tasks, .deals, .sequences, .more:
            // Tabs, never pushed (CRMNavigator.open switches to them).
            EmptyView()
        }
    }

    /// A tapped notification: its route, the record it names, else Home.
    private func takePushTap() {
        guard let tap = env.takePushTap() else { return }
        navigator.open(CRMLogic.routeForPush(tap.values))
    }

    /// A `weldcrm://` link.
    private func takeLink() {
        guard let route = CRMLinks.shared.pending else { return }
        CRMLinks.shared.pending = nil
        navigator.open(route)
    }
}
