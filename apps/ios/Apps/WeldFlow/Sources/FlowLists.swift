import Observation
import SwiftUI
import WeldCore
import WeldUI

/// A list loaded a page at a time: from the first page again on a reset or a
/// refresh, the next one near the end. `fetch` gets the 1-based page number
/// (offset paging, `/api/my-tasks`) and the previous page's cursor (keyset
/// paging); an answer to an older load is dropped. `PagedList` in FlowLists.kt.
@MainActor
@Observable
final class PagedList<Item: Identifiable> where Item.ID == String {
    private(set) var items: [Item] = []
    /// Nothing shown yet for these filters.
    private(set) var loading = true
    private(set) var loadingMore = false
    /// The next page didn't load; the list offers to try again.
    private(set) var loadMoreFailed = false
    private(set) var error: APIError? = nil
    private(set) var hasMore = false

    /// Set by the screen's model once it can refer to itself.
    @ObservationIgnored var fetch: (@MainActor (Int, String?) async throws -> Page<Item>)?
    @ObservationIgnored private var generation = 0
    @ObservationIgnored private var page = 0
    @ObservationIgnored private var cursor: String?

    /// The first page; `reset` empties the list first (new filters), else it stays while loading.
    func load(reset: Bool) async {
        guard let fetch else { return }
        generation += 1
        let forGeneration = generation
        if reset {
            items = []
            loading = true
            error = nil
            hasMore = false
            loadMoreFailed = false
        }
        do {
            let first = try await fetch(1, nil)
            guard forGeneration == generation else { return }
            page = 1
            cursor = first.cursor
            items = FlowLogic.merge([], first.items, id: \.id)
            hasMore = first.hasMore
            loadMoreFailed = false
            error = nil
        } catch {
            guard forGeneration == generation else { return }
            self.error = FlowFailure.from(error).api
        }
        loading = false
        loadingMore = false
    }

    func loadMore() async {
        guard let fetch, hasMore, !loadingMore, !loading else { return }
        loadingMore = true
        loadMoreFailed = false
        let forGeneration = generation
        let next = page + 1
        do {
            let more = try await fetch(next, cursor)
            guard forGeneration == generation else { return }
            page = next
            cursor = more.cursor
            items = FlowLogic.merge(items, more.items, id: \.id)
            hasMore = more.hasMore
        } catch {
            guard forGeneration == generation else { return }
            loadMoreFailed = true
        }
        loadingMore = false
    }
}

/// Something loaded once, reloaded on pull or after a write; a failed reload keeps what was there.
@MainActor
@Observable
final class Loader<Value> {
    private(set) var state = LoadState<Value>(loading: true)

    @ObservationIgnored var fetch: (@MainActor () async throws -> Value)?
    @ObservationIgnored private var generation = 0

    func load() async {
        guard let fetch else { return }
        generation += 1
        let forGeneration = generation
        state.loading = true
        do {
            let value = try await fetch()
            guard forGeneration == generation else { return }
            state = LoadState(data: value)
        } catch {
            guard forGeneration == generation else { return }
            state.loading = false
            state.error = FlowFailure.from(error).api
        }
    }

    /// Back to loading with nothing shown, for when what is fetched changed
    /// (another week): the old value isn't kept under the new title.
    func reset() {
        generation += 1
        state = LoadState(loading: true)
    }
}

/// A paged list's rows inside a `List`: the rows (asking for the next page
/// near the end), the footer spinner or "try again", and `empty` when there
/// is nothing.
struct PagedRows<Item: Identifiable, Row: View, Empty: View>: View where Item.ID == String {
    let list: PagedList<Item>
    let rowIdentifier: String
    @ViewBuilder var empty: () -> Empty
    @ViewBuilder var row: (Item) -> Row

    var body: some View {
        if list.items.isEmpty {
            empty()
                .listRowSeparator(.hidden)
        } else {
            ForEach(list.items) { item in
                row(item)
                    .accessibilityIdentifier(rowIdentifier)
                    .onAppear {
                        if let index = list.items.firstIndex(where: { $0.id == item.id }), index >= list.items.count - 5 {
                            Task { await list.loadMore() }
                        }
                    }
            }
        }
        if list.loadMoreFailed {
            Button("\(FlowStrings.commonSomethingWentWrong) \(FlowStrings.commonTryAgain)") { Task { await list.loadMore() } }
                .font(.inter(.footnote))
                .foregroundStyle(Tokens.Palette.mutedForeground)
                .frame(maxWidth: .infinity)
                .listRowSeparator(.hidden)
                .accessibilityIdentifier("load-more-retry")
        }
        if list.loadingMore {
            ProgressView()
                .frame(maxWidth: .infinity)
                .listRowSeparator(.hidden)
        }
    }
}

/// The insets of a full-width list row.
let flowRowInsets = EdgeInsets(top: Tokens.Spacing.m, leading: Tokens.Spacing.l, bottom: Tokens.Spacing.m, trailing: Tokens.Spacing.l)
