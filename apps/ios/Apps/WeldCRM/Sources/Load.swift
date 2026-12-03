import Observation
import SwiftUI
import WeldCore
import WeldUI

// How screens load what they show: `Load.kt` in the Android app.
//
// Keep a loader in `@State` and attach it with `.loads(...)` / `.pages(...)`:
//
// ```swift
// @State private var deal = Loader<Deal>()
// List { QueryRows(deal) { deal in … } }
//     .refreshable { await deal.refresh() }
//     .loads(deal, store: store) { try await store.deal(id) }
// ```

/// One read a screen shows: what was last loaded and how loading went. It
/// loads when the screen opens, quietly again when the store records a change
/// or the screen comes back on display, and on `refresh()` (pull to refresh)
/// with the spinner. A failed reload keeps what was shown.
@MainActor
@Observable
final class Loader<Value> {
    private(set) var state = LoadState<Value>(loading: true)
    private(set) var refreshing = false

    /// Set by `.loads(...)` before every load, so it reads the screen's current values.
    @ObservationIgnored var fetch: (@MainActor () async throws -> Value)?
    @ObservationIgnored private var generation = 0

    init(fetch: (@MainActor () async throws -> Value)? = nil) {
        self.fetch = fetch
    }

    /// The value, when one is loaded.
    var data: Value? { state.data }

    /// Loads again; an answer to an older load is dropped. The call runs to
    /// its end even when the caller (a pull, a screen's task) is cancelled, as
    /// on Android, where it runs in the screen's scope.
    func load(showSpinner: Bool = false) async {
        guard let fetch else { return }
        generation += 1
        let mine = generation
        if showSpinner { refreshing = true }
        state.loading = true
        let work = Task { @MainActor [weak self] in
            do {
                let value = try await fetch()
                guard let self, mine == self.generation else { return }
                self.state = LoadState(data: value)
            } catch {
                guard let self, mine == self.generation else { return }
                if error is CancellationError {
                    self.state.loading = false
                } else {
                    self.state = LoadState(data: self.state.data, error: CRMFailure.from(error).api)
                }
            }
            if let self, mine == self.generation { self.refreshing = false }
        }
        await work.value
    }

    /// Pull to refresh: the spinner while it loads.
    func refresh() async {
        await load(showSpinner: true)
    }

    /// After the first load failed: start over with a spinner.
    func retry() {
        state = LoadState(loading: true)
        Task { await load() }
    }

    /// Shows a value without a call (after a write that answered with the record).
    func set(_ value: Value) {
        generation += 1
        state = LoadState(data: value)
        refreshing = false
    }
}

/// A cursor-paginated list with a debounced server-side search, pull to
/// refresh, "Load more" at the end and a quiet reload on changes (the Expo
/// app's `usePagedList`). Only the latest request writes the state.
@MainActor
@Observable
final class PagedList<Item: Identifiable> {
    private(set) var items: [Item] = []
    private(set) var totalCount = 0
    /// The first page is loading (the items of before stay while it does).
    private(set) var loading = true
    private(set) var refreshing = false
    private(set) var loadingMore = false
    private(set) var error: APIError? = nil
    private(set) var hasMore = false
    /// What is in the search field (the search sent lags it by the debounce).
    private(set) var searchText = ""

    /// `(search, cursor)` → a page. Set by `.pages(...)` before every load.
    @ObservationIgnored var fetch: (@MainActor (_ search: String, _ cursor: String?) async throws -> Page<Item>)?
    @ObservationIgnored private var cursor: String?
    @ObservationIgnored private var search = ""
    @ObservationIgnored private var generation = 0
    @ObservationIgnored private var debounce: Task<Void, Never>?

    enum Mode {
        /// A first load or new filters: the spinner when nothing is shown yet.
        case initial
        /// Pull to refresh.
        case refresh
        /// After a change somewhere: no spinner, and a failure keeps the rows.
        case silent
    }

    init(fetch: (@MainActor (_ search: String, _ cursor: String?) async throws -> Page<Item>)? = nil) {
        self.fetch = fetch
    }

    /// The search field's text: `SearchField(text: list.searchBinding, …)`.
    var searchBinding: Binding<String> {
        Binding(get: { self.searchText }, set: { self.setSearch($0) })
    }

    /// Searches after a pause in typing (at once when the field is emptied);
    /// only a change of the trimmed text loads again.
    func setSearch(_ text: String) {
        searchText = text
        debounce?.cancel()
        debounce = Task { [weak self] in
            if !text.isEmpty {
                try? await Task.sleep(for: CRMLogic.searchDebounce)
            }
            guard !Task.isCancelled, let self else { return }
            let trimmed = text.trimmed
            guard trimmed != self.search else { return }
            self.search = trimmed
            await self.load(.initial)
        }
    }

    /// The first page again.
    func load(_ mode: Mode = .initial) async {
        guard let fetch else { return }
        generation += 1
        let mine = generation
        switch mode {
        case .initial:
            loading = true
            error = nil
        case .refresh:
            refreshing = true
        case .silent:
            break
        }
        let search = self.search
        let work = Task { @MainActor [weak self] in
            do {
                let page = try await fetch(search, nil)
                guard let self, mine == self.generation else { return }
                self.items = page.items
                self.totalCount = page.totalCount
                self.hasMore = page.hasMore
                self.cursor = page.cursor
                self.error = nil
            } catch {
                guard let self, mine == self.generation else { return }
                if !(error is CancellationError), !(mode == .silent && !self.items.isEmpty) {
                    self.error = CRMFailure.from(error).api
                }
            }
            guard let self, mine == self.generation else { return }
            self.loading = false
            self.refreshing = false
            self.loadingMore = false
        }
        await work.value
    }

    func refresh() async {
        await load(.refresh)
    }

    func retry() {
        Task { await load(.initial) }
    }

    /// The next page, after the rows already shown (rows already there are skipped).
    func loadMore() async {
        guard let fetch, hasMore, !loadingMore, !loading, let cursor else { return }
        loadingMore = true
        let mine = generation
        let search = self.search
        let work = Task { @MainActor [weak self] in
            do {
                let page = try await fetch(search, cursor)
                guard let self, mine == self.generation else { return }
                let known = Set(self.items.map { AnyHashable($0.id) })
                self.items += page.items.filter { !known.contains(AnyHashable($0.id)) }
                self.hasMore = page.hasMore
                self.cursor = page.cursor
            } catch {
                // The button stays; another tap tries again.
            }
            guard let self, mine == self.generation else { return }
            self.loadingMore = false
        }
        await work.value
    }

    /// Takes rows out right away (after a delete), before the reload.
    func remove(where predicate: (Item) -> Bool) {
        let before = items.count
        items.removeAll(where: predicate)
        if items.count < before { totalCount = max(totalCount - 1, 0) }
    }
}

// MARK: - Attaching loaders to a screen

extension View {
    /// Loads `loader` with `fetch` when the screen opens and again when `id`
    /// changes (a filter), quietly when the store records a change, when the
    /// screen is back on display (not the first time) and when the app comes
    /// back to the foreground. `rememberLoader` in the Android app.
    func loads<Value>(
        _ loader: Loader<Value>,
        store: CRMStore,
        id: AnyHashable = AnyHashable(0),
        fetch: @escaping @MainActor () async throws -> Value
    ) -> some View {
        modifier(LoadsModifier(loader: loader, store: store, id: id, fetch: fetch))
    }

    /// Loads `list` from its first page when the screen opens and when `id`
    /// changes (keeping its search), quietly when the store records a change,
    /// when the screen is back on display and when the app comes back to the
    /// foreground. `rememberPagedList` in the Android app.
    func pages<Item>(
        _ list: PagedList<Item>,
        store: CRMStore,
        id: AnyHashable = AnyHashable(0),
        fetch: @escaping @MainActor (_ search: String, _ cursor: String?) async throws -> Page<Item>
    ) -> some View {
        modifier(PagesModifier(list: list, store: store, id: id, fetch: fetch))
    }

    /// Calls `reload` when the store records a change, when the screen is back
    /// on display (not the first time) and when the app returns to the
    /// foreground. `ReloadOnChange` in the Android app.
    func reloadOnChange(_ store: CRMStore, perform reload: @escaping @MainActor () async -> Void) -> some View {
        modifier(ReloadOnChangeModifier(store: store, reload: reload))
    }
}

private struct LoadsModifier<Value>: ViewModifier {
    let loader: Loader<Value>
    let store: CRMStore
    let id: AnyHashable
    let fetch: @MainActor () async throws -> Value

    /// The id last loaded for: coming back to the screen reloads quietly
    /// (`reloadOnChange`), not from scratch.
    @State private var loadedID: AnyHashable? = nil

    func body(content: Content) -> some View {
        content
            .task(id: id) {
                loader.fetch = fetch
                guard loadedID != id else { return }
                loadedID = id
                await loader.load()
            }
            .reloadOnChange(store) {
                loader.fetch = fetch
                await loader.load()
            }
    }
}

private struct PagesModifier<Item: Identifiable>: ViewModifier {
    let list: PagedList<Item>
    let store: CRMStore
    let id: AnyHashable
    let fetch: @MainActor (_ search: String, _ cursor: String?) async throws -> Page<Item>

    @State private var loadedID: AnyHashable? = nil

    func body(content: Content) -> some View {
        content
            .task(id: id) {
                list.fetch = fetch
                guard loadedID != id else { return }
                loadedID = id
                await list.load(.initial)
            }
            .reloadOnChange(store) {
                list.fetch = fetch
                await list.load(.silent)
            }
    }
}

private struct ReloadOnChangeModifier: ViewModifier {
    let store: CRMStore
    let reload: @MainActor () async -> Void

    @State private var appeared = false
    @State private var wentToBackground = false
    @Environment(\.scenePhase) private var scenePhase

    func body(content: Content) -> some View {
        content
            .onChange(of: store.changes) { _, _ in
                Task { await reload() }
            }
            .onAppear {
                if appeared {
                    Task { await reload() }
                } else {
                    appeared = true
                }
            }
            .onChange(of: scenePhase) { _, phase in
                switch phase {
                case .background:
                    wentToBackground = true
                case .active:
                    if wentToBackground {
                        wentToBackground = false
                        Task { await reload() }
                    }
                default:
                    break
                }
            }
    }
}
