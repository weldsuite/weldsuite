import CoreTransferable
import Foundation
import Observation
import UIKit
import UniformTypeIdentifiers
import WeldCore

/// Opened files, kept in the app's cache so a preview or thumbnail doesn't
/// download twice. Emptied at a change of person or workspace.
@MainActor
final class FileCache {
    private static let maxBytes = 300 * 1024 * 1024
    private let store: DriveStore
    private let root: URL
    private let ownerKey = "welddrive.files.owner"
    private var loading: [String: Task<URL, Error>] = [:]

    init(store: DriveStore) {
        self.store = store
        root = URL.cachesDirectory.appendingPathComponent("files", isDirectory: true)
    }

    /// The file's bytes on this phone, downloaded when they aren't here yet.
    func get(_ file: DriveFile) async throws -> URL {
        let target = location(file)
        if FileManager.default.fileExists(atPath: target.path) {
            try? FileManager.default.setAttributes([.modificationDate: Date()], ofItemAtPath: target.path)
            return target
        }
        // A thumbnail and a preview may ask for the same file at once.
        if let task = loading[target.path] { return try await task.value }
        let task = Task { [store] in
            let temporary = try await store.download(file.id)
            do {
                try FileManager.default.createDirectory(at: target.deletingLastPathComponent(), withIntermediateDirectories: true)
                try? FileManager.default.removeItem(at: target)
                try FileManager.default.moveItem(at: temporary, to: target)
            } catch {
                throw APIError(status: 0, code: nil)
            }
            return target
        }
        loading[target.path] = task
        defer { loading[target.path] = nil }
        let url = try await task.value
        trim(keeping: url)
        return url
    }

    /// A folder per file, for its own name: an upload's bytes never change,
    /// only what is said about it. A name without an extension gets one,
    /// which is what the preview goes by.
    private func location(_ file: DriveFile) -> URL {
        var name = DriveLogic.diskName(file.name)
        if DriveLogic.fileExtension(name).isEmpty, let mime = file.mimeType, let suffix = UTType(mimeType: mime)?.preferredFilenameExtension {
            name += ".\(suffix)"
        }
        return root.appendingPathComponent(DriveLogic.encode(file.id), isDirectory: true).appendingPathComponent(name)
    }

    /// Keeps the newest files up to `maxBytes`, and `kept` whatever its size: it is about to be opened.
    private func trim(keeping kept: URL) {
        let keys: Set<URLResourceKey> = [.isRegularFileKey, .fileSizeKey, .contentModificationDateKey]
        guard let walker = FileManager.default.enumerator(at: root, includingPropertiesForKeys: Array(keys)) else { return }
        let files = walker.compactMap { $0 as? URL }.compactMap { url -> (url: URL, size: Int, date: Date)? in
            guard let values = try? url.resourceValues(forKeys: keys), values.isRegularFile == true else { return nil }
            return (url, values.fileSize ?? 0, values.contentModificationDate ?? .distantPast)
        }
        var total = 0
        for file in files.sorted(by: { $0.date > $1.date }) {
            total += file.size
            // By name: the walker may spell the path another way (/private/var).
            let isKept = Array(file.url.pathComponents.suffix(2)) == Array(kept.pathComponents.suffix(2))
            if total > Self.maxBytes, !isKept { try? FileManager.default.removeItem(at: file.url) }
        }
    }

    /// Makes the cache `owner`'s (a person in a workspace): another one's files go first.
    func claim(_ owner: String) {
        guard UserDefaults.standard.string(forKey: ownerKey) != owner else { return }
        clear()
        UserDefaults.standard.set(owner, forKey: ownerKey)
    }

    func clear() {
        loading.values.forEach { $0.cancel() }
        loading = [:]
        try? FileManager.default.removeItem(at: root)
        try? FileManager.default.removeItem(at: PickedFiles.folder)
        UserDefaults.standard.removeObject(forKey: ownerKey)
    }
}

/// What became of a file the person picked.
enum PickResult {
    case ready(LocalFile)
    case tooLarge(String)
    case failed(String)
}

/// Copies picked files into the app: the permission to read one ends with the picker.
enum PickedFiles {
    static let folder = URL.temporaryDirectory.appendingPathComponent("uploads", isDirectory: true)

    /// A file from the Files app.
    static func copy(_ url: URL) -> PickResult {
        let scoped = url.startAccessingSecurityScopedResource()
        defer { if scoped { url.stopAccessingSecurityScopedResource() } }
        let name = url.lastPathComponent
        do {
            let target = try newPlace()
            try FileManager.default.copyItem(at: url, to: target)
            return finish(target, name: name, type: UTType(filenameExtension: url.pathExtension))
        } catch {
            return .failed(name)
        }
    }

    /// A photo or video from the library, already copied, named after when it was picked.
    static func media(_ url: URL, type: UTType?, index: Int?) -> PickResult {
        finish(url, name: photoName(index: index) + suffix(type), type: type)
    }

    /// A photo from the camera, named after when it was taken.
    static func write(_ data: Data, type: UTType?) -> PickResult {
        let name = photoName(index: nil) + suffix(type)
        do {
            let target = try newPlace()
            try data.write(to: target)
            return finish(target, name: name, type: type)
        } catch {
            return .failed(name)
        }
    }

    private static func suffix(_ type: UTType?) -> String {
        type?.preferredFilenameExtension.map { ".\($0)" } ?? ""
    }

    static func newPlace() throws -> URL {
        try FileManager.default.createDirectory(at: folder, withIntermediateDirectories: true)
        return folder.appendingPathComponent(UUID().uuidString)
    }

    private static func finish(_ url: URL, name: String, type: UTType?) -> PickResult {
        let size = (try? url.resourceValues(forKeys: [.fileSizeKey]).fileSize).flatMap { $0 }.map(Int64.init) ?? 0
        guard size <= DriveLogic.maxUploadBytes else {
            try? FileManager.default.removeItem(at: url)
            return .tooLarge(name)
        }
        return .ready(LocalFile(name: name, mimeType: type?.preferredMIMEType ?? "application/octet-stream", size: size, url: url))
    }

    /// "Photo 24 Dec 2026 at 14.05", without characters a name can't have.
    private static func photoName(index: Int?) -> String {
        let date = Date().formatted(date: .abbreviated, time: .shortened).replacingOccurrences(of: ":", with: ".")
        let name = DriveLogic.diskName(DriveStrings.addPhotoName(date: date))
        return index.map { "\(name) (\($0))" } ?? name
    }
}

/// A photo or video from the library, received as a file: a long video doesn't fit in memory.
struct PickedMedia: Transferable {
    let url: URL

    static var transferRepresentation: some TransferRepresentation {
        FileRepresentation(importedContentType: .movie) { try keep($0) }
        FileRepresentation(importedContentType: .image) { try keep($0) }
    }

    /// What is received is gone once this returns.
    private static func keep(_ received: ReceivedTransferredFile) throws -> PickedMedia {
        let target = try PickedFiles.newPlace()
        try FileManager.default.copyItem(at: received.file, to: target)
        return PickedMedia(url: target)
    }
}

/// Uploads files to Drive one after another, and says how far it is.
@MainActor
@Observable
final class Uploader {
    /// Nil while nothing uploads.
    private(set) var progress: UploadProgress?
    @ObservationIgnored private let store: DriveStore
    @ObservationIgnored private var last: Task<Void, Never>?

    init(store: DriveStore) {
        self.store = store
    }

    /// Uploads `files` into a folder (nil: My Drive); a file that fails doesn't stop the rest.
    func upload(_ files: [LocalFile], to folderID: String?) async -> (uploaded: Int, failed: [String]) {
        guard !files.isEmpty else { return (0, []) }
        let bytes = files.reduce(0) { $0 + $1.size }
        if progress == nil {
            progress = UploadProgress(total: files.count, done: 0, sent: 0, bytes: bytes)
        } else {
            progress?.total += files.count
            progress?.bytes += bytes
        }
        let workspace = store.env.session?.activeWorkspaceID
        var failed: [String] = []
        // A second batch waits for the first.
        let previous = last
        let task = Task {
            await previous?.value
            for file in files {
                let before = progress?.sent ?? 0
                do {
                    guard store.env.session?.activeWorkspaceID == workspace else { throw APIError(status: 0, code: nil) }
                    try await store.upload(file, to: folderID) { [weak self] sent in
                        guard let self, let current = progress?.sent else { return }
                        // Reports arrive on their own time: never go back.
                        progress?.sent = max(current, before + min(sent, file.size))
                    }
                } catch {
                    failed.append(file.name)
                }
                try? FileManager.default.removeItem(at: file.url)
                progress?.done += 1
                progress?.sent = before + file.size
                if let current = progress, current.done >= current.total { progress = nil }
            }
        }
        last = task
        await task.value
        return (files.count - failed.count, failed)
    }
}
