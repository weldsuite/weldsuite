import PhotosUI
import SwiftUI
import UniformTypeIdentifiers
import WeldCore
import WeldUI

/// WeldDrive once signed in, in a workspace and unlocked: four tabs, each
/// with a stack of its own, so each keeps the folder it was left in.
struct ContentView: View {
    @State private var drive: Drive
    let workspaces: [WorkspaceRef]
    @Binding var appearance: AppAppearance

    @State private var photos: [PhotosPickerItem] = []

    init(drive: Drive, workspaces: [WorkspaceRef], appearance: Binding<AppAppearance>) {
        _drive = State(initialValue: drive)
        self.workspaces = workspaces
        _appearance = appearance
    }

    var body: some View {
        TabView(selection: tab.ticking()) {
            stack(.files, source: .folder(nil), empty: .files)
                .tabItem { Label(DriveStrings.tabsFiles, image: "lucide-folder") }
                .tag(DriveTab.files)
            stack(.recent, source: .recent, empty: .recent)
                .tabItem { Label(DriveStrings.tabsRecent, image: "lucide-clock") }
                .tag(DriveTab.recent)
            stack(.starred, source: .starred, empty: .starred)
                .tabItem { Label(DriveStrings.tabsStarred, image: "lucide-star") }
                .tag(DriveTab.starred)
            stack(.shared, source: .shared, empty: .shared)
                .tabItem { Label(DriveStrings.tabsShared, image: "lucide-users") }
                .tag(DriveTab.shared)
        }
        .environment(drive)
        .sheet(item: $drive.sheet) { sheet in
            sheetView(sheet).environment(drive)
        }
        .modifier(Questions(drive: drive))
        .modifier(Pickers(drive: drive, photos: $photos))
        .onAppear {
            drive.files.claim("\(drive.person.id):\(drive.workspace.id)")
            takePushTap()
            takeLink()
        }
        .onChange(of: PushCenter.shared.pendingTap) { _, _ in takePushTap() }
        .onChange(of: DriveLinks.shared.pending) { _, _ in takeLink() }
    }

    /// The tab on screen, tapped again, goes back to its first list.
    private var tab: Binding<DriveTab> {
        Binding(get: { drive.tab }, set: { tab in
            if tab == drive.tab { drive.paths[tab] = [] } else { drive.tab = tab }
        })
    }

    private func stack(_ tab: DriveTab, source: DriveSource, empty: EmptyText) -> some View {
        NavigationStack(path: Binding(get: { drive.paths[tab] ?? [] }, set: { drive.paths[tab] = $0 })) {
            BrowserView(drive: drive, source: source, empty: empty) {
                HeaderGap()
                ToolbarItem(placement: .topBarTrailing) { SearchButton(drive: drive) }
                HeaderGap()
                ToolbarItem(placement: .topBarTrailing) { AccountMenu(drive: drive, workspaces: workspaces) }
            }
            .panelScreen(tab.rawValue)
            .navigationDestination(for: DriveScreen.self) { screen in
                destination(screen).pageSurface().panelScreen(screen.panelName)
            }
        }
        .accessibilityIdentifier("tab-\(tab.rawValue)")
    }

    @ViewBuilder
    private func destination(_ screen: DriveScreen) -> some View {
        switch screen {
        case let .folder(id):
            FolderView(drive: drive, id: id)
        case let .file(id):
            PreviewView(drive: drive, id: id)
        case let .page(path):
            EditorView(drive: drive, path: path)
                .navigationBarTitleDisplayMode(.inline)
                .toolbar(.hidden, for: .tabBar)
        case let .details(ref):
            DetailsView(drive: drive, ref: ref)
        case let .share(ref):
            ShareView(drive: drive, ref: ref)
        case .search:
            SearchView(drive: drive)
        case .trash:
            TrashView(drive: drive)
        case .settings:
            SettingsView(env: drive.env, person: drive.person, workspace: drive.workspace, workspaces: workspaces, appearance: $appearance)
        }
    }

    @ViewBuilder
    private func sheetView(_ sheet: DriveSheet) -> some View {
        switch sheet {
        case let .rename(item): RenameSheet(drive: drive, item: item)
        case let .newFolder(parent): NewFolderSheet(drive: drive, parentID: parent)
        case let .move(item): MoveSheet(drive: drive, item: item)
        case let .send(url): ActivityView(url: url).presentationDetents([.medium, .large])
        case let .save(url):
            SaveView(url: url) { saved in
                drive.sheet = nil
                if saved { drive.toaster.show(DriveStrings.previewDownloaded) }
            }
            .ignoresSafeArea()
        }
    }

    /// A tapped notification: what was shared.
    private func takePushTap() {
        guard let tap = drive.env.takePushTap() else { return }
        drive.follow(DriveLogic.route(forPush: tap.values))
    }

    private func takeLink() {
        guard let route = DriveLinks.shared.pending else { return }
        DriveLinks.shared.pending = nil
        drive.follow(route)
    }
}

/// Asks before something is thrown away.
private struct Questions: ViewModifier {
    @Bindable var drive: Drive

    func body(content: Content) -> some View {
        content.alert(
            title,
            isPresented: Binding(get: { drive.question != nil }, set: { if !$0 { drive.question = nil } }),
            presenting: drive.question
        ) { question in
            Button(confirm(question), role: .destructive) { drive.confirm(question) }
                .accessibilityIdentifier("dialog-confirm")
            Button(CoreStrings.commonCancel, role: .cancel) {}
        } message: { question in
            switch question {
            case let .trash(item): Text(DriveStrings.trashMoveConfirm(name: item.name))
            case .purge: Text(DriveStrings.trashDeleteConfirm)
            case .emptyTrash: Text(DriveStrings.trashEmptyConfirm)
            }
        }
    }

    private var title: String {
        switch drive.question {
        case .trash: DriveStrings.actionsMoveToTrash
        case .purge: DriveStrings.actionsDeletePermanently
        case .emptyTrash: DriveStrings.trashEmptyTrash
        case nil: ""
        }
    }

    private func confirm(_ question: DriveQuestion) -> String {
        switch question {
        case .trash: DriveStrings.actionsMoveToTrash
        case .purge: CoreStrings.commonDelete
        case .emptyTrash: DriveStrings.trashEmptyTrash
        }
    }
}

/// The Files app, the photo library and the camera.
private struct Pickers: ViewModifier {
    @Bindable var drive: Drive
    @Binding var photos: [PhotosPickerItem]

    func body(content: Content) -> some View {
        content
            .fileImporter(isPresented: shown(.files), allowedContentTypes: [.item], allowsMultipleSelection: true) { result in
                if case let .success(urls) = result { drive.upload(urls.map { PickedFiles.copy($0) }) }
            }
            .photosPicker(isPresented: shown(.photos), selection: $photos, matching: .any(of: [.images, .videos]))
            .onChange(of: photos) { _, items in
                guard !items.isEmpty else { return }
                photos = []
                Task {
                    var picked: [PickResult] = []
                    for (index, item) in items.enumerated() {
                        let type = item.supportedContentTypes.first
                        if let media = try? await item.loadTransferable(type: PickedMedia.self) {
                            picked.append(PickedFiles.media(media.url, type: type, index: items.count > 1 ? index + 1 : nil))
                        } else {
                            picked.append(.failed(type?.localizedDescription ?? ""))
                        }
                    }
                    drive.upload(picked)
                }
            }
            .fullScreenCover(isPresented: shown(.camera)) {
                CameraView { data in
                    drive.picker = nil
                    if let data { drive.upload([PickedFiles.write(data, type: .jpeg)]) }
                }
                .ignoresSafeArea()
            }
    }

    private func shown(_ picker: DrivePicker) -> Binding<Bool> {
        Binding(get: { drive.picker == picker }, set: { if !$0, drive.picker == picker { drive.picker = nil } })
    }
}
