import Observation
import SwiftUI
import WeldCore
import WeldUI

/// The hub topics that change what a list shows.
let driveTopics = ["file", "folder"]

/// One list: a folder, a tab, the trash or a search.
@MainActor
@Observable
final class DriveListModel {
    private(set) var listing: Listing?
    private(set) var loading = false
    private(set) var error: APIError?
    @ObservationIgnored private let store: DriveStore
    /// Only the last load counts.
    @ObservationIgnored private var generation = 0

    init(store: DriveStore) {
        self.store = store
    }

    func load(_ source: DriveSource) async {
        generation += 1
        let mine = generation
        loading = true
        defer { if mine == generation { loading = false } }
        do {
            let result = try await store.load(source)
            guard mine == generation else { return }
            listing = result
            error = nil
        } catch is CancellationError {
        } catch {
            guard mine == generation else { return }
            // What was loaded before stays on screen.
            self.error = APIError.from(error)
        }
    }

    func clear() {
        generation += 1
        listing = nil
        error = nil
        loading = false
    }
}

/// A tab's list, or a folder's.
struct BrowserView: View {
    let drive: Drive
    let source: DriveSource
    let title: String
    let empty: EmptyText
    /// Where the add button puts things; hidden when they can't be added.
    var canAdd = true
    @State private var model: DriveListModel

    init(drive: Drive, source: DriveSource, title: String, empty: EmptyText, canAdd: Bool = true) {
        self.drive = drive
        self.source = source
        self.title = title
        self.empty = empty
        self.canAdd = canAdd
        _model = State(initialValue: DriveListModel(store: drive.store))
    }

    var body: some View {
        let sort = source == .recent ? SortBy.modified : drive.view.sort
        Group {
            if let listing = model.listing {
                ItemList(drive: drive, listing: DriveLogic.sorted(listing, by: sort), grid: drive.view.grid, empty: empty)
                    .refreshable { await model.load(source) }
            } else if model.error != nil {
                LoadErrorView(error: model.error) { await model.load(source) }
            } else {
                ProgressView().frame(maxWidth: .infinity, maxHeight: .infinity)
            }
        }
        .background(Tokens.Palette.background)
        .navigationTitle(title)
        .toolbar {
            ToolbarItem(placement: .topBarTrailing) { ViewMenu(view: drive.view, sortable: source != .recent) }
        }
        .overlay(alignment: .bottomTrailing) {
            if case let .folder(id) = source, canAdd { AddButton(drive: drive, folderID: id) }
        }
        .overlay(alignment: .bottom) {
            if let progress = drive.uploader.progress {
                UploadBar(progress: progress).padding(.bottom, Tokens.Spacing.xl)
            }
        }
        .task { await model.load(source) }
        .onChange(of: drive.store.changes) { _, _ in Task { await model.load(source) } }
        .realtimeRefresh(drive.env, topics: driveTopics) { await model.load(source) }
    }
}

/// A folder's contents, with the folder's own menu.
struct FolderView: View {
    let drive: Drive
    let id: String
    @State private var folder: DriveFolder?

    var body: some View {
        BrowserView(
            drive: drive,
            source: .folder(id),
            title: folder?.name ?? "",
            empty: EmptyText(
                icon: "lucide-folder-open",
                title: DriveStrings.browserFolderEmpty,
                description: folder?.canChange == false ? DriveStrings.browserViewOnlyFolder : DriveStrings.browserEmptyDescription
            ),
            canAdd: folder?.canChange == true
        )
        .navigationBarTitleDisplayMode(.inline)
        .toolbar {
            ToolbarItem(placement: .topBarTrailing) { SearchButton(drive: drive) }
            if let folder {
                ToolbarItem(placement: .topBarTrailing) {
                    Menu {
                        ItemMenu(drive: drive, item: .folder(folder))
                    } label: {
                        Image("lucide-ellipsis-vertical")
                    }
                    .accessibilityLabel(DriveStrings.browserMoreOptions)
                    .accessibilityIdentifier("folder-more")
                }
            }
        }
        // The list says what goes wrong; the title just stays as it was.
        .task(id: drive.store.changes) {
            if let loaded = try? await drive.store.folder(id) { folder = loaded }
        }
    }
}

/// The order, and rows or cards.
private struct ViewMenu: View {
    @Bindable var view: ViewOptions
    let sortable: Bool

    var body: some View {
        Menu {
            if sortable {
                Picker(DriveStrings.browserSortBy, selection: $view.sort) {
                    Text(DriveStrings.browserSortName).tag(SortBy.name)
                    Text(DriveStrings.browserSortModified).tag(SortBy.modified)
                    Text(DriveStrings.browserSortSize).tag(SortBy.size)
                }
            }
            Button {
                view.grid.toggle()
            } label: {
                Label(
                    view.grid ? DriveStrings.browserListView : DriveStrings.browserGridView,
                    image: view.grid ? "lucide-list" : "lucide-layout-grid"
                )
            }
            .accessibilityIdentifier("toggle-view")
        } label: {
            Image("lucide-arrow-up-down")
        }
        .accessibilityLabel(DriveStrings.browserSortBy)
        .accessibilityIdentifier("sort")
    }
}

/// Folders, then files, as rows or as cards.
struct ItemList: View {
    let drive: Drive
    let listing: Listing
    let grid: Bool
    let empty: EmptyText

    var body: some View {
        ScrollView {
            if listing.isEmpty {
                EmptyListView(text: empty)
            } else {
                LazyVStack(alignment: .leading, spacing: 0) {
                    let both = !listing.folders.isEmpty && !listing.files.isEmpty
                    section(both ? DriveStrings.browserFolders : nil, listing.folders.map(DriveItem.folder))
                    section(both ? DriveStrings.browserFiles : nil, listing.files.map(DriveItem.file))
                }
                .padding(.horizontal, Tokens.Spacing.l)
                // Room for the add button over the last row.
                .padding(.bottom, 88)
            }
        }
        .scrollDismissesKeyboard(.immediately)
        .accessibilityIdentifier("file-list")
    }

    @ViewBuilder
    private func section(_ title: String?, _ items: [DriveItem]) -> some View {
        if let title {
            Text(title)
                .font(.inter(.subheadline, weight: .semibold))
                .foregroundStyle(Tokens.Palette.mutedForeground)
                .padding(.top, Tokens.Spacing.m)
                .padding(.bottom, Tokens.Spacing.xs)
        }
        if grid {
            LazyVGrid(columns: [GridItem(.adaptive(minimum: 160), spacing: Tokens.Spacing.m)], spacing: Tokens.Spacing.m) {
                ForEach(items) { item in
                    ItemCard(drive: drive, item: item, open: { drive.open(item) }) { ItemMenu(drive: drive, item: item) }
                }
            }
            .padding(.vertical, Tokens.Spacing.xs)
        } else {
            ForEach(items) { item in
                ItemRow(drive: drive, item: item, open: { drive.open(item) }) { ItemMenu(drive: drive, item: item) }
            }
        }
    }
}

/// What the search field finds, a moment after the last key.
struct SearchView: View {
    let drive: Drive
    @State private var query = ""
    @State private var width: CGFloat = 0
    @State private var model: DriveListModel

    init(drive: Drive) {
        self.drive = drive
        _model = State(initialValue: DriveListModel(store: drive.store))
    }

    private var text: String { query.trimmingCharacters(in: .whitespacesAndNewlines) }

    var body: some View {
        Group {
            if model.error != nil {
                LoadErrorView(error: model.error) { await model.load(.search(text)) }
            } else if let listing = model.listing {
                ItemList(
                    drive: drive,
                    listing: listing,
                    grid: false,
                    empty: EmptyText(icon: "lucide-search", title: DriveStrings.browserNoResults, description: DriveStrings.browserNoResultsDescription)
                )
            } else if model.loading {
                ProgressView()
            } else {
                Color.clear
            }
        }
        .frame(maxWidth: .infinity, maxHeight: .infinity)
        .navigationTitle(CoreStrings.commonSearch)
        .navigationBarTitleDisplayMode(.inline)
        // The field takes the title's place, beside the back button: wider
        // than the middle, so the bar lays it out up to the right edge.
        .toolbar {
            ToolbarItem(placement: .principal) {
                DriveSearchField(query: $query).frame(width: max(width - 88, 160))
            }
        }
        .onGeometryChange(for: CGFloat.self) { $0.size.width } action: { width = $0 }
        .task(id: query) {
            guard !text.isEmpty else {
                model.clear()
                return
            }
            guard (try? await Task.sleep(for: DriveLogic.searchDebounce)) != nil else { return }
            await model.load(.search(text))
        }
        .onChange(of: drive.store.changes) { _, _ in
            guard !text.isEmpty else { return }
            Task { await model.load(.search(text)) }
        }
    }
}
