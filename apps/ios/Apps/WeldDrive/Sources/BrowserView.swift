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
            await store.loadOwners(of: result)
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

/// A tab's list, or a folder's: adding on the header's left, the filter on its
/// right, and `actions` after it.
struct BrowserView<Actions: ToolbarContent>: View {
    let drive: Drive
    let source: DriveSource
    /// A folder's name; a tab has none, its header is the top as in WeldChat.
    let title: String
    let empty: EmptyText
    /// Whether the person may add here: to the folder, or from a tab to My Drive.
    let canAdd: Bool
    let actions: Actions
    @State private var model: DriveListModel
    /// The kind of file shown; nil for everything.
    @State private var kind: FileKind?

    init(
        drive: Drive,
        source: DriveSource,
        title: String = "",
        empty: EmptyText,
        canAdd: Bool = true,
        @ToolbarContentBuilder actions: () -> Actions
    ) {
        self.drive = drive
        self.source = source
        self.title = title
        self.empty = empty
        self.canAdd = canAdd
        self.actions = actions()
        _model = State(initialValue: DriveListModel(store: drive.store))
    }

    private var folderID: String? {
        if case let .folder(id) = source { id } else { nil }
    }

    var body: some View {
        let sort = source == .recent ? SortBy.modified : drive.view.sort
        Group {
            if let listing = model.listing {
                ItemList(
                    drive: drive,
                    listing: DriveLogic.sorted(DriveLogic.filtered(listing, by: kind), by: sort),
                    grid: drive.view.grid,
                    empty: kind == nil ? empty : EmptyText(icon: "lucide-search", title: DriveStrings.browserNoResults)
                )
                .refreshable { await model.load(source) }
            } else if model.error != nil {
                LoadErrorView(error: model.error) { await model.load(source) }
            } else {
                ProgressView().frame(maxWidth: .infinity, maxHeight: .infinity)
            }
        }
        .background(Tokens.Palette.background)
        .navigationTitle(title)
        .navigationBarTitleDisplayMode(.inline)
        .toolbar {
            if canAdd {
                ToolbarItem(placement: .topBarLeading) { AddButton(drive: drive, folderID: folderID) }
            }
            ToolbarItem(placement: .topBarTrailing) {
                FilterMenu(
                    kinds: DriveLogic.filters(model.listing ?? Listing(), chosen: kind),
                    kind: $kind,
                    view: drive.view,
                    sortable: source != .recent
                )
            }
            actions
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
        ) {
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

/// The list's filter, as the other apps have it: the kind of file, the order,
/// and rows or cards. The icon is blue while a kind is chosen.
private struct FilterMenu: View {
    let kinds: [FileKind]
    @Binding var kind: FileKind?
    @Bindable var view: ViewOptions
    let sortable: Bool

    var body: some View {
        Menu {
            if !kinds.isEmpty {
                Picker(selection: $kind) {
                    Text(DriveStrings.browserFilterAll).tag(FileKind?.none)
                    ForEach(kinds, id: \.self) { kind in
                        Text(kind.label ?? "").tag(FileKind?.some(kind))
                    }
                } label: {
                    EmptyView()
                }
                .pickerStyle(.inline)
            }
            if sortable {
                Picker(DriveStrings.browserSortBy, selection: $view.sort) {
                    Text(DriveStrings.browserSortName).tag(SortBy.name)
                    Text(DriveStrings.browserSortModified).tag(SortBy.modified)
                    Text(DriveStrings.browserSortSize).tag(SortBy.size)
                }
                .pickerStyle(.inline)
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
            Image("lucide-list-filter")
                .renderingMode(.template)
                .foregroundStyle(kind == nil ? Tokens.Palette.foreground : Color(light: 0x2563EB, dark: 0x3B82F6))
        }
        .accessibilityLabel(DriveStrings.browserFilter)
        .accessibilityValue(kind?.label ?? DriveStrings.browserFilterAll)
        .accessibilityIdentifier("list-filter")
    }
}

/// Folders, then files, as rows or as cards.
struct ItemList: View {
    let drive: Drive
    /// Nil shows nothing: a search that has no results yet.
    let listing: Listing?
    let grid: Bool
    let empty: EmptyText

    var body: some View {
        ScrollView {
            if let listing {
                if listing.isEmpty {
                    EmptyListView(text: empty)
                } else {
                    LazyVStack(alignment: .leading, spacing: 0) {
                        let both = !listing.folders.isEmpty && !listing.files.isEmpty
                        section(both ? DriveStrings.browserFolders : nil, listing.folders.map(DriveItem.folder))
                        section(both ? DriveStrings.browserFiles : nil, listing.files.map(DriveItem.file))
                    }
                    .padding(.horizontal, Tokens.Spacing.l)
                    .padding(.bottom, Tokens.Spacing.xl)
                }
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
    @State private var filter = SearchFilter.all
    /// The words last looked for: only new ones wait for the typing to stop.
    @State private var looked = ""
    @State private var width: CGFloat = 0
    @State private var model: DriveListModel

    init(drive: Drive) {
        self.drive = drive
        _model = State(initialValue: DriveListModel(store: drive.store))
    }

    private struct Search: Hashable {
        let text: String
        let filter: SearchFilter
    }

    private var text: String { query.trimmingCharacters(in: .whitespacesAndNewlines) }
    /// Nothing to look for until there are words or a filter.
    private var idle: Bool { text.isEmpty && filter == .all }

    var body: some View {
        // The list is there for every state, with the rest over it: putting it
        // in while someone types takes the keyboard from the field.
        ItemList(
            drive: drive,
            listing: model.error == nil ? model.listing : nil,
            grid: false,
            empty: EmptyText(
                icon: "lucide-search",
                title: DriveStrings.browserNoResults,
                description: text.isEmpty ? nil : DriveStrings.browserNoResultsDescription
            )
        )
        // Before the overlay: an empty list has no width of its own.
        .frame(maxWidth: .infinity, maxHeight: .infinity)
        .overlay {
            if model.error != nil {
                LoadErrorView(error: model.error) { await model.load(.search(text, filter)) }
            } else if model.listing == nil, model.loading {
                ProgressView()
            }
        }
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
        .filterBar { filters }
        .task(id: Search(text: text, filter: filter)) {
            guard !idle else {
                looked = ""
                model.clear()
                return
            }
            if text != looked {
                guard (try? await Task.sleep(for: DriveLogic.searchDebounce)) != nil else { return }
                looked = text
            }
            await model.load(.search(text, filter))
        }
        .onChange(of: drive.store.changes) { _, _ in
            guard !idle else { return }
            Task { await model.load(.search(text, filter)) }
        }
    }

    /// Everything, folders, or one kind of file, as the other apps' search has them.
    private var filters: some View {
        QuickFilterRow {
            ForEach(SearchFilter.choices) { choice in
                QuickFilter(title: choice.label, icon: choice.icon, selected: filter == choice) { filter = choice }
                    .accessibilityIdentifier("search-filter-\(choice.id)")
            }
        }
    }
}
