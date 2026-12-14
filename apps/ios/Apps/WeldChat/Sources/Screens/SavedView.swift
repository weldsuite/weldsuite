import SwiftUI
import WeldCore
import WeldUI

/// Saved for later: the messages bookmarked from a conversation's actions.
/// Tap to open the conversation, swipe to remove.
struct SavedView: View {
    let store: ChatStore

    @Environment(ChatNavigator.self) private var navigator
    @State private var bookmarks: [ChatBookmark] = []
    @State private var loading = true
    @State private var error: APIError?

    var body: some View {
        let names = store.memberNames
        let dms = store.dms
        List {
            if loading, bookmarks.isEmpty {
                ProgressView().frame(maxWidth: .infinity).listRowSeparator(.hidden)
            } else if let error, bookmarks.isEmpty {
                LoadErrorView(error: error) { await load() }
                    .listRowSeparator(.hidden)
            } else if bookmarks.isEmpty {
                ChatEmptyState(title: ChatStrings.savedEmptyTitle, description: ChatStrings.savedEmptyHint, symbol: "bookmark")
                    .listRowSeparator(.hidden)
            } else {
                let known = DraftsView.known(store)
                ForEach(bookmarks) { bookmark in
                    let name = SavedRules.bookmarkConversation(bookmark, dms: dms)
                    Button {
                        navigator.openConversation(channelID: bookmark.channelID, name: name, type: bookmark.channelType)
                    } label: {
                        SavedListRow(bookmark: bookmark, conversation: known[bookmark.channelID], names: names, dms: dms)
                    }
                    .buttonStyle(.plain)
                    .chatListRow(first: bookmark.id == bookmarks.first?.id)
                    .swipeActions(edge: .trailing, allowsFullSwipe: true) {
                        Button(role: .destructive) {
                            remove(bookmark)
                        } label: {
                            Label(ChatStrings.savedRemove, systemImage: "trash")
                        }
                    }
                    .accessibilityIdentifier("saved-row-\(bookmark.id)")
                }
            }
        }
        .listStyle(.plain)
        .navigationTitle(ChatStrings.savedTitle)
        .navigationBarTitleDisplayMode(.inline)
        .refreshable { await load() }
        .task { await load() }
    }

    private func load() async {
        do {
            bookmarks = try await store.listBookmarks(limit: ChatLogic.savedCap)
            error = nil
        } catch {
            self.error = APIError.from(error)
        }
        loading = false
    }

    private func remove(_ bookmark: ChatBookmark) {
        bookmarks.removeAll { $0.id == bookmark.id }
        Task {
            do {
                try await store.deleteBookmark(bookmark.id)
                await store.loadCounts()
            } catch {
                await load()
            }
        }
    }
}
