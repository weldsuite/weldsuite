import SwiftUI
import WeldCore
import WeldUI

/// WeldBooks once signed in, in a workspace and unlocked: the company gate,
/// then the tabs (Android `ui/WeldBooksApp.kt`).
struct ContentView: View {
    let env: AppEnvironment
    let books: Books
    let navigator: BooksNavigator
    let person: Person
    let workspace: WorkspaceRef
    let workspaces: [WorkspaceRef]
    @Binding var appearance: AppAppearance

    @Environment(Toaster.self) private var toaster
    @State private var switching = false

    var body: some View {
        gate
            .task(id: "\(person.id)|\(workspace.id)") {
                if books.personId != person.id {
                    // Someone else signed in: nothing of the last person's companies stays.
                    books.personId = person.id
                    books.entities.clear()
                }
                books.workspaceId = workspace.id
                await books.entities.use(workspace.id)
                await books.queue.sync()
            }
            .onChange(of: books.entities.activeId) {
                // Another company: its books start on Home, as on Android.
                navigator.reset()
            }
            .onOpenURL { url in
                if let route = DeepLinks.route(for: url) { navigator.pending = route }
            }
            .sheet(isPresented: $switching) {
                NavigationStack {
                    WorkspacePicker(workspaces: workspaces, current: workspace.id) { id in
                        switching = false
                        env.chooseWorkspace(id)
                    }
                    .toolbar {
                        ToolbarItem(placement: .cancellationAction) {
                            Button { switching = false } label: { Image("lucide-x") }
                                .accessibilityLabel(CoreStrings.commonCancel)
                        }
                    }
                }
            }
    }

    @ViewBuilder
    private var gate: some View {
        let entities = books.entities
        if entities.loading {
            ProgressView()
                .frame(maxWidth: .infinity, maxHeight: .infinity)
        } else if entities.failed {
            MessageView(
                title: BooksStrings.appName,
                message: BooksStrings.layoutCompanyLoadError,
                primary: (CoreStrings.commonTryAgain, { Task { await entities.load() } })
            )
        } else if !entities.hasEntity {
            NavigationStack {
                EntityEmptyStateView(workspaces: workspaces, onSwitchWorkspace: { switching = true })
            }
            .booksContext(books: books, navigator: navigator, toaster: toaster)
        } else {
            BooksTabs(person: person, workspace: workspace, workspaces: workspaces, appearance: $appearance)
                .id(entities.activeId)
        }
    }
}

/// The tabs: Home, Invoices, Scan (a button that opens the scanner), Expenses
/// and More, each with its own stack; push taps and deep links open their
/// screen; the administration switcher is mounted here once.
struct BooksTabs: View {
    let person: Person
    let workspace: WorkspaceRef
    let workspaces: [WorkspaceRef]
    @Binding var appearance: AppAppearance

    @Environment(Books.self) private var books
    @Environment(BooksNavigator.self) private var navigator
    @Environment(Toaster.self) private var toaster

    private var objects: BooksObjects { BooksObjects(books: books, navigator: navigator, toaster: toaster) }

    var body: some View {
        @Bindable var nav = navigator
        TabView(selection: Binding(get: { navigator.tab }, set: { navigator.select($0) }).ticking()) {
            NavigationStack(path: $nav.homePath) {
                DashboardView()
                    .panelScreen("home")
                    .booksDestinations(person: person, workspace: workspace, workspaces: workspaces, appearance: $appearance, objects: objects)
            }
            .solidTabBar()
            .tabItem { Image("lucide-layout-dashboard", label: Text(BooksStrings.tabsHome)) }
            .tag(BooksTab.home)
            .accessibilityIdentifier(BooksTab.home.tag)

            NavigationStack(path: $nav.invoicesPath) {
                InvoicesView()
                    .panelScreen("invoices")
                    .booksDestinations(person: person, workspace: workspace, workspaces: workspaces, appearance: $appearance, objects: objects)
            }
            .solidTabBar()
            .tabItem { Image("lucide-receipt-text", label: Text(BooksStrings.tabsInvoices)) }
            .tag(BooksTab.invoices)
            .accessibilityIdentifier(BooksTab.invoices.tag)

            // Never shown: selecting Scan opens the scanner and keeps the tab.
            Color.clear
                .tabItem { Image("lucide-camera", label: Text(BooksStrings.tabsScan)) }
                .tag(BooksTab.scan)
                .accessibilityIdentifier(BooksTab.scan.tag)

            NavigationStack(path: $nav.expensesPath) {
                ExpensesView()
                    .panelScreen("expenses")
                    .booksDestinations(person: person, workspace: workspace, workspaces: workspaces, appearance: $appearance, objects: objects)
            }
            .solidTabBar()
            .tabItem { Image("lucide-credit-card", label: Text(BooksStrings.tabsExpenses)) }
            .tag(BooksTab.expenses)
            .accessibilityIdentifier(BooksTab.expenses.tag)

            NavigationStack(path: $nav.morePath) {
                MoreView()
                    .panelScreen("more")
                    .booksDestinations(person: person, workspace: workspace, workspaces: workspaces, appearance: $appearance, objects: objects)
            }
            .solidTabBar()
            .tabItem { Image("lucide-ellipsis", label: Text(BooksStrings.tabsMore)) }
            .tag(BooksTab.more)
            .accessibilityIdentifier(BooksTab.more.tag)
        }
        .environment(\.booksAccount, BooksAccount(person: person, workspace: workspace, workspaces: workspaces))
        .fullScreenCover(isPresented: $nav.scanning, onDismiss: { navigator.scannerClosed() }) {
            ScanView()
                .panelScreen("scan")
                .booksContext(books: books, navigator: navigator, toaster: toaster)
        }
        .sheet(isPresented: Binding(
            get: { books.entities.switcherOpen },
            set: { open in if !open { books.entities.closeSwitcher() } }
        )) {
            AdministrationSheet()
                .booksContext(books: books, navigator: navigator, toaster: toaster)
        }
        .onChange(of: navigator.pending, initial: true) {
            if let route = navigator.takePending() { navigator.open(route) }
        }
        .onChange(of: PushCenter.shared.pendingTap, initial: true) { _, tap in
            // A tapped notification: open what it is about.
            guard tap != nil, let payload = books.env.takePushTap(),
                  let route = pushRoute(entityType: payload.entityType, entityId: payload.entityID, actionUrl: payload.actionURL)
            else { return }
            navigator.open(route)
        }
    }
}

extension View {
    /// The app's context for content presented on its own (a sheet, a full-screen
    /// cover): the environment objects and the toasts shown inside it.
    func booksContext(books: Books, navigator: BooksNavigator, toaster: Toaster) -> some View {
        environment(books)
            .environment(navigator)
            .toastOverlay(toaster)
    }
}

/// The app's objects, handed to each screen of a stack itself. A form opened
/// from the scanner is made while the tabs are only just coming back from
/// behind it, when what they have in their environment doesn't reach it, and
/// reading a missing object ends the app.
struct BooksObjects: ViewModifier {
    let books: Books
    let navigator: BooksNavigator
    let toaster: Toaster

    func body(content: Content) -> some View {
        content
            .environment(books)
            .environment(navigator)
            .environment(toaster)
    }
}
