import SwiftUI
import WeldCore
import WeldUI

/// Drafts: the messages started and not sent, newest first. Tap to pick up
/// where you left off (the conversation restores its draft), swipe to delete.
struct DraftsView: View {
    let store: ChatStore

    @Environment(ChatNavigator.self) private var navigator
    @State private var drafts: [DraftItem] = []
    @State private var loading = true
    @State private var error: APIError?

    var body: some View {
        let names = store.memberNames
        List {
            if loading, drafts.isEmpty {
                ProgressView().frame(maxWidth: .infinity).listRowSeparator(.hidden)
            } else if let error, drafts.isEmpty {
                LoadErrorView(error: error) { await load() }
                    .listRowSeparator(.hidden)
            } else if drafts.isEmpty {
                ChatEmptyState(title: ChatStrings.draftsEmptyTitle, description: ChatStrings.draftsEmptyHint, symbol: "square.and.pencil")
                    .listRowSeparator(.hidden)
            } else {
                ForEach(drafts) { draft in
                    Button {
                        navigator.openConversation(channelID: draft.channelID, name: draft.channelName, type: draft.isDM ? "dm" : nil)
                    } label: {
                        DraftListRow(draft: draft, names: names)
                    }
                    .buttonStyle(.plain)
                    .chatListRow(first: draft.id == drafts.first?.id)
                    .swipeActions(edge: .trailing, allowsFullSwipe: true) {
                        Button(role: .destructive) {
                            delete(draft)
                        } label: {
                            Label(CoreStrings.commonDelete, systemImage: "trash")
                        }
                    }
                    .accessibilityIdentifier("draft-row-\(draft.id)")
                }
            }
        }
        .listStyle(.plain)
        .navigationTitle(ChatStrings.draftsTitle)
        .navigationBarTitleDisplayMode(.inline)
        .refreshable { await load() }
        .task { await load() }
    }

    private func load() async {
        do {
            drafts = try await Self.items(store: store, known: Self.known(store))
            error = nil
        } catch {
            self.error = APIError.from(error)
        }
        loading = false
    }

    /// The DMs and channels the app has, by id, as chat list rows.
    static func known(_ store: ChatStore) -> [String: ChatListItem] {
        var known: [String: ChatListItem] = [:]
        for dm in store.dms { known[dm.id] = .dm(dm) }
        for channel in store.channels where known[channel.id] == nil { known[channel.id] = .channel(channel, isPinned: false) }
        return known
    }

    /// The drafts, newest first, each with its conversation: from what the
    /// app already has (`known`, by id), else from the channel itself.
    static func items(store: ChatStore, known: [String: ChatListItem]) async throws -> [DraftItem] {
        let raw = try await store.listDrafts(channelID: nil)
        var items: [DraftItem] = []
        await withTaskGroup(of: DraftItem?.self) { group in
            for draft in raw {
                guard let channelID = draft.channelID else { continue }
                if let item = known[channelID] {
                    var isDM = false
                    if case .dm = item { isDM = true }
                    if case let .channel(channel, _) = item { isDM = channel.isDM }
                    items.append(DraftItem(
                        id: draft.id,
                        channelID: channelID,
                        channelName: item.name,
                        isDM: isDM,
                        content: draft.content,
                        updatedAt: draft.updatedAt,
                        conversation: item
                    ))
                    continue
                }
                group.addTask {
                    let channel = try? await store.channel(channelID)
                    return DraftItem(
                        id: draft.id,
                        channelID: channelID,
                        channelName: channel?.name ?? channelID,
                        isDM: channel?.isDM ?? false,
                        content: draft.content,
                        updatedAt: draft.updatedAt,
                        conversation: channel.map { .channel($0, isPinned: false) }
                    )
                }
            }
            for await item in group {
                if let item { items.append(item) }
            }
        }
        return SavedRules.sortedDrafts(items)
    }

    private func delete(_ draft: DraftItem) {
        drafts.removeAll { $0.id == draft.id }
        Task {
            do {
                try await store.deleteDraft(draft.id)
                await store.loadCounts()
            } catch {
                await load()
            }
        }
    }
}
