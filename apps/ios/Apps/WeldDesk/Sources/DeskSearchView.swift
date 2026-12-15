import SwiftUI
import WeldCore
import WeldUI

/// Search, laid out as WeldMail's and WeldChat's: the field in the header's
/// glass beside the back button, open or closed as glass chips floating over
/// the results. Searches the server by name, email, `#42` or words of a message.
struct DeskSearchView: View {
    @State private var model: InboxModel
    @State private var query = ""
    @State private var width: CGFloat = 0
    /// The conversation whose assign menu a swipe opened.
    @State private var assigning: DeskConversation?

    init(store: DeskStore, userID: String) {
        _model = State(initialValue: InboxModel(store: store, userID: userID))
    }

    var body: some View {
        let searching = !query.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty
        TimelineView(.periodic(from: .now, by: 30)) { context in
            List {
                if !searching {
                    // Before a search: nothing but the field and the chips.
                    EmptyView()
                } else if model.loading && model.items.isEmpty {
                    ProgressView().frame(maxWidth: .infinity).padding(48).listRowSeparator(.hidden)
                } else if model.items.isEmpty, model.error != nil {
                    DeskLoadErrorView(title: DeskStrings.inboxLoadError, error: model.error) { await model.retry() }
                        .listRowSeparator(.hidden)
                } else if model.items.isEmpty {
                    DeskEmptyStateView(systemImage: "magnifyingglass", title: DeskStrings.inboxNoResults, description: DeskStrings.inboxNoResultsHint)
                        .listRowSeparator(.hidden)
                        .accessibilityIdentifier("search-empty")
                } else {
                    ForEach(model.items) { conversation in
                        ConversationButton(conversation: conversation, now: context.date, model: model) { assigning = conversation }
                            // No line over the first result, under the chips.
                            .listRowSeparator(conversation.id == model.items.first?.id ? .hidden : .automatic, edges: .top)
                            .onAppear {
                                if conversation.id == model.items.last?.id { Task { await model.loadMore() } }
                            }
                    }
                    if model.loadingMore {
                        ProgressView().frame(maxWidth: .infinity).listRowSeparator(.hidden)
                    }
                }
            }
            .listStyle(.plain)
            .environment(\.defaultMinListRowHeight, 0)
            .swipeRows()
        }
        .scrollDismissesKeyboard(.interactively)
        .conversationActions(assigning: $assigning, model: model)
        .accessibilityIdentifier("search-results")
        .navigationTitle(CoreStrings.commonSearch)
        .navigationBarTitleDisplayMode(.inline)
        // The field takes the title's place, beside the back button: wider
        // than the middle, so the bar lays it out up to the right edge.
        .toolbar {
            ToolbarItem(placement: .principal) {
                DeskSearchField(query: $query).frame(width: max(width - 88, 160))
            }
        }
        .onGeometryChange(for: CGFloat.self) { $0.size.width } action: { width = $0 }
        .topBar {
            QuickFilterRow {
                QuickFilter(title: DeskStrings.inboxOpen, icon: "lucide-circle-dot", selected: model.query.state == .open) {
                    model.setState(.open)
                }
                .accessibilityIdentifier("search-open")
                QuickFilter(title: DeskStrings.inboxClosed, icon: "lucide-circle-check", selected: model.query.state == .closed) {
                    model.setState(.closed)
                }
                .accessibilityIdentifier("search-closed")
            }
        }
        .onChange(of: query) { _, text in model.searchChanged(text) }
    }
}
