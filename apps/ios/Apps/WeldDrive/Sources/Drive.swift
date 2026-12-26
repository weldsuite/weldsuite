import Observation
import SwiftUI
import UIKit
import WeldCore
import WeldUI

/// A `welddrive://` link the app was opened with, waiting until the files are on screen.
@MainActor
@Observable
final class DriveLinks {
    static let shared = DriveLinks()
    var pending: DriveRoute?
}

enum DriveTab: String, CaseIterable, Hashable {
    case files, recent, starred, shared
}

/// A screen pushed on a tab's stack.
enum DriveScreen: Hashable {
    case folder(String)
    case file(String)
    /// A page of the web platform: an editor a notification leads to.
    case page(String)
    case details(ItemRef)
    case share(ItemRef)
    case search
    case trash
    case settings

    /// The item it shows, if any.
    var ref: ItemRef? {
        switch self {
        case let .folder(id): ItemRef(id: id, isFolder: true)
        case let .file(id): ItemRef(id: id, isFolder: false)
        case let .details(ref), let .share(ref): ref
        case .page, .search, .trash, .settings: nil
        }
    }

    /// Its name in WeldPanel: never an id.
    var panelName: String {
        switch self {
        case .folder: "folder"
        case .file: "file"
        case .page: "page"
        case .details: "details"
        case .share: "share"
        case .search: "search"
        case .trash: "trash"
        case .settings: "settings"
        }
    }
}

/// What is open over the screen for one item.
enum DriveSheet: Identifiable {
    case rename(DriveItem)
    case move(DriveItem)
    /// In a folder (nil: My Drive).
    case newFolder(String?)
    /// Hand a copy to another app.
    case send(URL)
    /// Choose where to keep it.
    case save(URL)

    var id: String {
        switch self {
        case let .rename(item): "rename-\(item.id)"
        case let .move(item): "move-\(item.id)"
        case let .newFolder(parent): "new-\(parent ?? "")"
        case let .send(url): "send-\(url.path)"
        case let .save(url): "save-\(url.path)"
        }
    }
}

/// What the app asks before it is done.
enum DriveQuestion: Identifiable {
    case trash(DriveItem)
    case purge(DriveItem)
    case emptyTrash

    var id: String {
        switch self {
        case let .trash(item): "trash-\(item.id)"
        case let .purge(item): "purge-\(item.id)"
        case .emptyTrash: "empty"
        }
    }
}

/// The phone's own ways to add something.
enum DrivePicker {
    case files, photos, camera
}

/// How the lists are shown, kept on the phone.
@MainActor
@Observable
final class ViewOptions {
    var sort: SortBy {
        didSet { UserDefaults.standard.set(sort.rawValue, forKey: "welddrive.sort") }
    }

    var grid: Bool {
        didSet { UserDefaults.standard.set(grid, forKey: "welddrive.grid") }
    }

    init() {
        sort = UserDefaults.standard.string(forKey: "welddrive.sort").flatMap(SortBy.init(rawValue:)) ?? .name
        grid = UserDefaults.standard.bool(forKey: "welddrive.grid")
    }
}

/// What every screen of one signed-in workspace shares: the data, where the
/// person is, and what they can do from anywhere.
@MainActor
@Observable
final class Drive {
    @ObservationIgnored let env: AppEnvironment
    @ObservationIgnored let store: DriveStore
    @ObservationIgnored let files: FileCache
    @ObservationIgnored let uploader: Uploader
    @ObservationIgnored let toaster: Toaster
    @ObservationIgnored let person: Person
    @ObservationIgnored let workspace: WorkspaceRef
    @ObservationIgnored let view = ViewOptions()

    var tab = DriveTab.files
    var paths: [DriveTab: [DriveScreen]] = [:]
    var sheet: DriveSheet?
    var question: DriveQuestion?
    /// The picker that is open, and the folder it is for.
    var picker: DrivePicker?
    @ObservationIgnored var pickingFor: String?
    /// The files opened from a list, as the list had them: their screen starts with what is known.
    @ObservationIgnored private(set) var opened: [String: DriveFile] = [:]

    init(env: AppEnvironment, store: DriveStore, files: FileCache, uploader: Uploader, toaster: Toaster, person: Person, workspace: WorkspaceRef) {
        self.env = env
        self.store = store
        self.files = files
        self.uploader = uploader
        self.toaster = toaster
        self.person = person
        self.workspace = workspace
    }

    private var workspaceName: String { workspace.slug ?? workspace.id }

    // MARK: Where the person is

    func open(_ screen: DriveScreen) {
        if paths[tab]?.last != screen { paths[tab, default: []].append(screen) }
    }

    func open(_ item: DriveItem) {
        switch item {
        case let .folder(folder): open(.folder(folder.id))
        case let .file(file):
            opened[file.id] = file
            open(.file(file.id))
        }
    }

    /// Where a link or a notification leads.
    func follow(_ route: DriveRoute) {
        sheet = nil
        question = nil
        picker = nil
        switch route {
        case let .file(id): open(.file(id))
        case let .folder(id): open(.folder(id))
        case let .web(path): open(.page(path))
        case .shared:
            tab = .shared
            paths[.shared] = []
        }
    }

    /// My Drive itself, from any tab: where something was just added.
    func showMyDrive() {
        tab = .files
        paths[.files] = []
    }

    /// An item is gone for the person: leave the screens that show it.
    func left(_ ref: ItemRef) {
        for tab in DriveTab.allCases {
            if let index = paths[tab]?.firstIndex(where: { $0.ref == ref }) { paths[tab]?.removeSubrange(index...) }
        }
    }

    /// Close the screen on top.
    func back() {
        paths[tab]?.removeLast()
    }

    // MARK: What they can do

    /// Runs `action` and says so when it fails.
    func attempt(_ failed: String, _ action: @escaping @MainActor () async throws -> Void) {
        Task {
            do {
                try await action()
            } catch is CancellationError {
            } catch {
                toaster.show(failed)
            }
        }
    }

    func copyLink(_ item: DriveItem) {
        copy(DriveLogic.itemLink(origin: env.serverURL, workspace: workspaceName, item: item))
    }

    func copy(_ link: String) {
        UIPasteboard.general.string = link
        toaster.show(DriveStrings.linkCopied)
    }

    func toggleStar(_ file: DriveFile) {
        attempt(DriveStrings.starFailed) { [self] in
            toaster.show(try await store.toggleStar(file) ? DriveStrings.starAdded : DriveStrings.starRemoved)
        }
    }

    func send(_ file: DriveFile) {
        handOver(file) { .send($0) }
    }

    func download(_ file: DriveFile) {
        handOver(file) { .save($0) }
    }

    private func handOver(_ file: DriveFile, _ sheet: @escaping (URL) -> DriveSheet) {
        attempt(DriveStrings.previewFailed) { [self] in
            toaster.show(DriveStrings.previewLoading)
            self.sheet = sheet(try await files.get(file))
        }
    }

    func restore(_ item: DriveItem) {
        attempt(DriveStrings.trashRestoreFailed) { [self] in
            try await store.restore(item)
            toaster.show(item.file != nil ? DriveStrings.trashFileRestored : DriveStrings.trashFolderRestored)
        }
    }

    /// The answer to `question` was yes.
    func confirm(_ question: DriveQuestion) {
        switch question {
        case let .trash(item):
            attempt(DriveStrings.trashMoveFailed) { [self] in
                try await store.trash(item)
                left(item.ref)
                toaster.show(DriveStrings.trashMoved)
            }
        case let .purge(item):
            attempt(DriveStrings.trashDeleteFailed) { [self] in
                try await store.purge(item)
                toaster.show(item.file != nil ? DriveStrings.trashFileDeleted : DriveStrings.trashFolderDeleted)
            }
        case .emptyTrash:
            attempt(DriveStrings.trashEmptyFailed) { [self] in
                try await store.emptyTrash()
                toaster.show(DriveStrings.trashEmptied)
            }
        }
    }

    // MARK: Adding

    func pick(_ picker: DrivePicker, for folderID: String?) {
        pickingFor = folderID
        self.picker = picker
    }

    func upload(_ picked: [PickResult]) {
        let folderID = pickingFor
        Task {
            var ready: [LocalFile] = []
            var unread: [String] = []
            var tooLarge: [String] = []
            for result in picked {
                switch result {
                case let .ready(file): ready.append(file)
                case let .failed(name): unread.append(name)
                case let .tooLarge(name): tooLarge.append(name)
                }
            }
            let result = await uploader.upload(ready, to: folderID)
            if let name = result.failed.first ?? unread.first {
                toaster.show(DriveStrings.uploadFailed(name: name))
            } else if let name = tooLarge.first {
                toaster.show(DriveStrings.uploadTooLarge(name: name, size: DriveLogic.formatSize(DriveLogic.maxUploadBytes)))
            } else if result.uploaded > 0 {
                toaster.show(DriveStrings.uploadUploaded)
            }
        }
    }
}
