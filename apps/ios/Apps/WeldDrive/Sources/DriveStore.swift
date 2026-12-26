import Foundation
import Observation
import WeldCore
import WeldDriveAPI

/// WeldDrive's calls. The generated API types are mapped to the app's own
/// models here and nowhere else, so a rename in the generated code stays in
/// this file.
@MainActor
@Observable
final class DriveStore {
    @ObservationIgnored let env: AppEnvironment
    /// Counts what this app changed, so every list on screen loads again.
    private(set) var changes = 0
    /// The team, kept for the signed-in person in one workspace: members rarely change.
    private var roster: (key: String, members: [DrivePerson])?

    init(env: AppEnvironment) {
        self.env = env
    }

    private func client() throws -> Client {
        guard let api = env.api else { throw APIError(status: nil, code: nil) }
        return Client(serverURL: api.serverURL, transport: api.transport, middlewares: api.middlewares)
    }

    /// Runs a call and reports what goes wrong as an `APIError`.
    private func call<T>(_ action: () async throws -> T) async throws -> T {
        do {
            return try await action()
        } catch is CancellationError {
            throw CancellationError()
        } catch {
            // A view that went away cancels its request.
            if Task.isCancelled { throw CancellationError() }
            throw APIError.from(error)
        }
    }

    /// A change: when it worked, the lists load again.
    private func change<T>(_ action: () async throws -> T) async throws -> T {
        let result = try await call(action)
        changes += 1
        return result
    }

    private static func failure(_ status: Int, _ body: Components.Schemas.ErrorResponse?) -> APIError {
        APIError(status: status, code: body?.error.code)
    }

    // MARK: Lists

    func folders() async throws -> [DriveFolder] {
        try await call {
            switch try await client().listFolders(query: .init(all: "true")) {
            case let .ok(ok): return try ok.body.json.data.map { Self.folder($0) }
            case let .default(status, response): throw Self.failure(status, try? response.body.json)
            }
        }
    }

    /// What a list shows.
    func load(_ source: DriveSource) async throws -> Listing {
        switch source {
        case let .folder(id):
            async let folders = self.folders()
            async let files = files(in: id ?? "")
            return try await Listing(folders: DriveLogic.folders(folders, in: id), files: files)
        case .recent:
            return Listing(files: try await page(sortBy: "updatedAt", number: 1).files.filter { DriveLogic.isRecent($0) })
        case .starred:
            return Listing(files: try await files(in: nil).filter(\.isStarred))
        case .shared:
            return try await shared()
        case .trash:
            return try await trashed()
        case let .search(query, filter):
            return try await found(query.trimmingCharacters(in: .whitespacesAndNewlines), filter)
        }
    }

    /// The folders and files with `text` in their name that the filter lets through, the last changed first.
    private func found(_ text: String, _ filter: SearchFilter) async throws -> Listing {
        async let folders = filter == .all || filter == .folders ? self.folders().filter { DriveLogic.matches($0, query: text) } : []
        // The server filters by one type at a time; no type is every file.
        var files: [DriveFile] = []
        for type in filter.types?.map(Optional.some) ?? [nil] {
            files += try await page(search: text, type: type, sortBy: "updatedAt", number: 1).files
        }
        let listing = try await Listing(folders: folders, files: files)
        return filter == .all ? listing : DriveLogic.sorted(listing, by: .modified)
    }

    /// Every file, or every file of a folder (empty: outside every folder), page after page.
    private func files(in folderID: String?) async throws -> [DriveFile] {
        var files: [DriveFile] = []
        var known: Set<String> = []
        for number in 1 ... DriveLogic.maxPages {
            let page = try await self.page(folderID: folderID, sortBy: "createdAt", number: number)
            files += page.files.filter { known.insert($0.id).inserted }
            if !page.hasMore { break }
        }
        return files
    }

    private func page(folderID: String? = nil, search: String? = nil, type: String? = nil, sortBy: String, number: Int) async throws -> (files: [DriveFile], hasMore: Bool) {
        try await call {
            let output = try await client().listFiles(query: .init(
                folderId: folderID,
                search: search,
                _type: type,
                sortBy: sortBy,
                sortOrder: "desc",
                page: number,
                pageSize: DriveLogic.pageSize
            ))
            switch output {
            case let .ok(ok):
                let page = try ok.body.json
                return (page.data.map { Self.file($0) }, page.pagination.hasMore)
            case let .default(status, response): throw Self.failure(status, try? response.body.json)
            }
        }
    }

    private func shared() async throws -> Listing {
        try await call {
            switch try await client().listSharedWithMe() {
            case let .ok(ok):
                let data = try ok.body.json.data
                return Listing(folders: data.folders.map { Self.folder($0) }, files: data.files.map { Self.file($0) })
            case let .default(status, response): throw Self.failure(status, try? response.body.json)
            }
        }
    }

    private func trashed() async throws -> Listing {
        try await call {
            switch try await client().listTrash() {
            case let .ok(ok):
                let data = try ok.body.json.data
                return Listing(folders: data.folders.map { Self.folder($0) }, files: data.files.map { Self.record($0) })
            case let .default(status, response): throw Self.failure(status, try? response.body.json)
            }
        }
    }

    func file(_ id: String) async throws -> DriveFile {
        try await call {
            switch try await client().getFile(path: .init(id: id)) {
            case let .ok(ok): return Self.record(try ok.body.json.data)
            case let .default(status, response): throw Self.failure(status, try? response.body.json)
            }
        }
    }

    func folder(_ id: String) async throws -> DriveFolder {
        try await call {
            switch try await client().getFolder(path: .init(id: id)) {
            case let .ok(ok): return Self.folder(try ok.body.json.data)
            case let .default(status, response): throw Self.failure(status, try? response.body.json)
            }
        }
    }

    func item(_ ref: ItemRef) async throws -> DriveItem {
        if ref.isFolder { return .folder(try await folder(ref.id)) }
        return .file(try await file(ref.id))
    }

    // MARK: Changes

    func createFolder(name: String, parentID: String?) async throws {
        try await change {
            switch try await client().createFolder(body: .json(.init(name: name, parentId: parentID))) {
            case .created: return
            case let .default(status, response): throw Self.failure(status, try? response.body.json)
            }
        }
    }

    func rename(_ item: DriveItem, to name: String) async throws {
        switch item {
        case let .file(file): try await update(file: file.id, .init(fileName: name))
        case let .folder(folder): try await update(folder: folder.id, .init(name: name))
        }
    }

    func describe(_ file: DriveFile, as description: String) async throws {
        try await update(file: file.id, .init(description: description))
    }

    func setGeneralAccess(_ item: DriveItem, to access: GeneralAccess) async throws {
        switch item {
        case let .file(file): try await update(file: file.id, .init(generalAccess: access.rawValue))
        case let .folder(folder): try await update(folder: folder.id, .init(generalAccess: access.rawValue))
        }
    }

    private func update(file id: String, _ input: Components.Schemas.UpdateFileInput) async throws {
        try await change {
            switch try await client().updateFile(path: .init(id: id), body: .json(input)) {
            case .ok: return
            case let .default(status, response): throw Self.failure(status, try? response.body.json)
            }
        }
    }

    private func update(folder id: String, _ input: Components.Schemas.UpdateFolderInput) async throws {
        try await change {
            switch try await client().updateFolder(path: .init(id: id), body: .json(input)) {
            case .ok: return
            case let .default(status, response): throw Self.failure(status, try? response.body.json)
            }
        }
    }

    /// Whether it is starred now.
    func toggleStar(_ file: DriveFile) async throws -> Bool {
        try await change {
            switch try await client().starFile(path: .init(id: file.id)) {
            case let .ok(ok): return try ok.body.json.data.isStarred
            case let .default(status, response): throw Self.failure(status, try? response.body.json)
            }
        }
    }

    /// Into a folder, or My Drive (nil). Written here: the generated client
    /// leaves a nil out, and only a `null` means My Drive.
    func move(_ item: DriveItem, to folderID: String?) async throws {
        try await change {
            switch item {
            case let .file(file):
                _ = try await send("POST", "api/files/\(DriveLogic.encode(file.id))/move", json: ["folderId": Self.nullable(folderID)])
            case let .folder(folder):
                _ = try await send("PATCH", "api/folders/\(DriveLogic.encode(folder.id))", json: ["parentId": Self.nullable(folderID)])
            }
        }
    }

    func trash(_ item: DriveItem) async throws {
        try await change {
            switch item {
            case let .file(file):
                switch try await client().deleteFile(path: .init(id: file.id)) {
                case .ok: return
                case let .default(status, response): throw Self.failure(status, try? response.body.json)
                }
            case let .folder(folder):
                switch try await client().deleteFolder(path: .init(id: folder.id)) {
                case .ok: return
                case let .default(status, response): throw Self.failure(status, try? response.body.json)
                }
            }
        }
    }

    func restore(_ item: DriveItem) async throws {
        try await change {
            switch item {
            case let .file(file):
                switch try await client().restoreFile(path: .init(id: file.id)) {
                case .ok: return
                case let .default(status, response): throw Self.failure(status, try? response.body.json)
                }
            case let .folder(folder):
                switch try await client().restoreFolder(path: .init(id: folder.id)) {
                case .ok: return
                case let .default(status, response): throw Self.failure(status, try? response.body.json)
                }
            }
        }
    }

    func purge(_ item: DriveItem) async throws {
        try await change {
            switch item {
            case let .file(file):
                switch try await client().purgeFile(path: .init(id: file.id)) {
                case .ok: return
                case let .default(status, response): throw Self.failure(status, try? response.body.json)
                }
            case let .folder(folder):
                switch try await client().purgeFolder(path: .init(id: folder.id)) {
                case .ok: return
                case let .default(status, response): throw Self.failure(status, try? response.body.json)
                }
            }
        }
    }

    func emptyTrash() async throws {
        try await change {
            switch try await client().emptyTrash() {
            case .ok: return
            case let .default(status, response): throw Self.failure(status, try? response.body.json)
            }
        }
    }

    // MARK: Uploading

    /// What the upload broker answers; `welddrive.yaml` only names its steps,
    /// as the bytes between them aren't JSON.
    private struct UploadStart: Decodable {
        let uploadUrl: String
        let uploadToken: String
        let fileKey: String
    }

    private struct UploadDone: Decodable {
        struct File: Decodable {
            let fileKey: String
            let url: String?
        }

        let file: File
    }

    /// Sends a file to the store and puts it in a folder (nil: My Drive).
    func upload(_ local: LocalFile, to folderID: String?, onSent: @escaping @MainActor (Int64) -> Void) async throws {
        let workspace = env.session?.activeWorkspaceID
        try await change {
            let started = try await send("POST", "api/storage/generate-upload-url", json: [
                "fileName": local.name, "contentType": local.mimeType, "fileSize": local.size, "folder": "drive",
            ])
            let start = try JSONDecoder().decode(UploadStart.self, from: started)
            guard let address = URL(string: start.uploadUrl) else { throw APIError(status: 0, code: nil) }
            // The address carries its own token: the session's isn't sent along.
            var request = URLRequest(url: address)
            request.httpMethod = "PUT"
            request.setValue(local.mimeType, forHTTPHeaderField: "Content-Type")
            let (_, response) = try await URLSession.shared.upload(for: request, fromFile: local.url, delegate: SentBytes(report: onSent))
            let status = (response as? HTTPURLResponse)?.statusCode ?? 0
            guard (200 ..< 300).contains(status) else { throw APIError(status: status, code: nil) }
            // Every call goes to the active workspace: after a switch, the file must not end up in another one.
            guard env.session?.activeWorkspaceID == workspace else { throw APIError(status: 0, code: nil) }
            let confirmed = try await send("POST", "api/storage/confirm-upload", json: ["uploadToken": start.uploadToken, "fileKey": start.fileKey])
            let stored = try JSONDecoder().decode(UploadDone.self, from: confirmed).file
            let input = Components.Schemas.CreateFileInput(
                fileName: local.name,
                originalName: local.name,
                mimeType: local.mimeType,
                fileSize: local.size,
                fileType: DriveLogic.kind(mimeType: local.mimeType, name: local.name).rawValue,
                storagePath: stored.fileKey,
                fileKey: stored.fileKey,
                url: stored.url,
                folderId: folderID
            )
            switch try await client().createFile(body: .json(input)) {
            case .created: return
            case let .default(status, response): throw Self.failure(status, try? response.body.json)
            }
        }
    }

    // MARK: Sharing

    func sharing(_ item: ItemRef) async throws -> SharingInfo? {
        try await call {
            if item.isFolder {
                switch try await client().getFolderSharing(path: .init(id: item.id)) {
                case let .ok(ok): return Self.sharing(try ok.body.json.data?.value1)
                case let .default(status, response): throw Self.failure(status, try? response.body.json)
                }
            }
            switch try await client().getFileSharing(path: .init(id: item.id)) {
            case let .ok(ok): return Self.sharing(try ok.body.json.data?.value1)
            case let .default(status, response): throw Self.failure(status, try? response.body.json)
            }
        }
    }

    func share(_ item: ItemRef, with userID: String, role: AccessRole, notify: Bool = false, message: String? = nil) async throws -> SharingInfo? {
        let text = message?.trimmingCharacters(in: .whitespacesAndNewlines) ?? ""
        let input = Components.Schemas.ShareInput(role: role == .viewer ? .viewer : .editor, notify: notify, message: text.isEmpty ? nil : text)
        return try await change {
            if item.isFolder {
                switch try await client().shareFolder(path: .init(id: item.id, userId: userID), body: .json(input)) {
                case let .ok(ok): return Self.sharing(try ok.body.json.data?.value1)
                case let .default(status, response): throw Self.failure(status, try? response.body.json)
                }
            }
            switch try await client().shareFile(path: .init(id: item.id, userId: userID), body: .json(input)) {
            case let .ok(ok): return Self.sharing(try ok.body.json.data?.value1)
            case let .default(status, response): throw Self.failure(status, try? response.body.json)
            }
        }
    }

    /// Take someone's access away; nil when the person themselves can no longer open it.
    func unshare(_ item: ItemRef, from userID: String) async throws -> SharingInfo? {
        try await change {
            if item.isFolder {
                switch try await client().unshareFolder(path: .init(id: item.id, userId: userID)) {
                case let .ok(ok): return Self.sharing(try ok.body.json.data?.value1)
                case let .default(status, response): throw Self.failure(status, try? response.body.json)
                }
            }
            switch try await client().unshareFile(path: .init(id: item.id, userId: userID)) {
            case let .ok(ok): return Self.sharing(try ok.body.json.data?.value1)
            case let .default(status, response): throw Self.failure(status, try? response.body.json)
            }
        }
    }

    /// Active internal members; loaded once per person and workspace.
    func members() async throws -> [DrivePerson] {
        let key = "\(env.session?.person?.id ?? ""):\(env.session?.activeWorkspaceID ?? "")"
        if let roster, roster.key == key { return roster.members }
        let members: [DrivePerson] = try await call {
            var members: [DrivePerson] = []
            var cursor: String?
            repeat {
                switch try await client().listTeamMembers(query: .init(memberType: "INTERNAL", status: "ACTIVE", cursor: cursor, limit: 100)) {
                case let .ok(ok):
                    let page = try ok.body.json
                    members += page.data.map { DrivePerson(userID: $0.userId, name: $0.name, email: $0.email, picture: $0.picture) }
                    cursor = page.pagination.hasMore ? page.pagination.cursor : nil
                case let .default(status, response): throw Self.failure(status, try? response.body.json)
                }
            } while cursor != nil && members.count < 2000
            return members
        }
        roster = (key, members)
        return members
    }

    /// The teammate an item belongs to; nil for the person's own, and for
    /// someone who isn't in the team (or before it is loaded).
    func owner(of item: DriveItem) -> DrivePerson? {
        guard let id = item.ownerID, id != env.session?.person?.id else { return nil }
        return roster?.members.first { $0.userID == id }
    }

    /// The team, for a list with a teammate's items in it. Without it the list just has no avatars.
    func loadOwners(of listing: Listing) async {
        let me = env.session?.person?.id
        let owners = listing.folders.map(\.ownerID) + listing.files.map(\.ownerID)
        guard owners.contains(where: { $0 != nil && $0 != me }) else { return }
        _ = try? await members()
    }

    // MARK: The public link

    func publicLink(_ fileID: String) async throws -> PublicLinkState {
        try await call {
            switch try await client().getPublicLink(path: .init(id: fileID)) {
            case let .ok(ok):
                let state = try ok.body.json.data
                return PublicLinkState(allowed: state.allowed, linkable: state.linkable, configured: state.configured, link: state.link.map { Self.publicLink($0.value1) })
            case let .default(status, response): throw Self.failure(status, try? response.body.json)
            }
        }
    }

    func savePublicLink(_ fileID: String, _ change: PublicLinkChange) async throws -> PublicLinkInfo {
        try await call {
            let data = try await send("PUT", "api/files/\(DriveLogic.encode(fileID))/public-link", json: Self.body(change))
            return Self.publicLink(try JSONDecoder().decode(Components.Schemas.SavedPublicLinkResponse.self, from: data).data)
        }
    }

    func deletePublicLink(_ fileID: String) async throws {
        try await call {
            switch try await client().deletePublicLink(path: .init(id: fileID)) {
            case .noContent: return
            case let .default(status, response): throw Self.failure(status, try? response.body.json)
            }
        }
    }

    // MARK: Requests of its own

    /// A file's bytes, in a temporary file the caller moves away.
    func download(_ fileID: String) async throws -> URL {
        try await call {
            let request = try self.request("GET", "api/files/\(DriveLogic.encode(fileID))/content")
            var (file, response) = try await URLSession.shared.download(for: authorized(request, token: await env.session?.token()))
            if (response as? HTTPURLResponse)?.statusCode == 401, let fresh = await env.session?.refreshedToken() {
                (file, response) = try await URLSession.shared.download(for: authorized(request, token: fresh))
            }
            let status = (response as? HTTPURLResponse)?.statusCode ?? 0
            guard status == 200 else {
                try? FileManager.default.removeItem(at: file)
                throw APIError(status: status, code: nil)
            }
            return file
        }
    }

    /// A call the generated client can't make, with the headers it adds to every other.
    private func send(_ method: String, _ path: String, json: [String: Any]) async throws -> Data {
        var request = try self.request(method, path)
        request.httpBody = try JSONSerialization.data(withJSONObject: json)
        request.setValue("application/json", forHTTPHeaderField: "Content-Type")
        var (data, response) = try await URLSession.shared.data(for: authorized(request, token: await env.session?.token()))
        if (response as? HTTPURLResponse)?.statusCode == 401, let fresh = await env.session?.refreshedToken() {
            (data, response) = try await URLSession.shared.data(for: authorized(request, token: fresh))
        }
        let status = (response as? HTTPURLResponse)?.statusCode ?? 0
        guard (200 ..< 300).contains(status) else {
            throw Self.failure(status, try? JSONDecoder().decode(Components.Schemas.ErrorResponse.self, from: data))
        }
        return data
    }

    private func request(_ method: String, _ path: String) throws -> URLRequest {
        guard let url = URL(string: path, relativeTo: env.serverURL) else { throw APIError(status: 0, code: nil) }
        var request = URLRequest(url: url)
        request.httpMethod = method
        request.setValue("application/json", forHTTPHeaderField: "Accept")
        request.setValue(env.app.code, forHTTPHeaderField: "X-Weld-App")
        if let workspace = env.session?.activeWorkspaceID { request.setValue(workspace, forHTTPHeaderField: "X-Weld-Workspace") }
        return request
    }

    private func authorized(_ request: URLRequest, token: String?) -> URLRequest {
        var request = request
        if let token { request.setValue("Bearer \(token)", forHTTPHeaderField: "Authorization") }
        return request
    }

    // MARK: Mapping

    nonisolated static func nullable(_ value: String?) -> Any { value ?? NSNull() }

    nonisolated static func body(_ change: PublicLinkChange) -> [String: Any] {
        var body: [String: Any] = [:]
        if let password = change.password { body["password"] = password }
        if change.neverExpires {
            body["expiresAt"] = NSNull()
        } else if let expiresAt = change.expiresAt {
            body["expiresAt"] = WeldDate.timestampString(expiresAt)
        }
        if let allowDownload = change.allowDownload { body["allowDownload"] = allowDownload }
        return body
    }

    nonisolated static func file(_ item: Components.Schemas.DriveFile) -> DriveFile {
        DriveFile(
            id: item.id,
            name: item.name,
            kind: FileKind(item.fileType),
            mimeType: item.mimeType,
            size: item.fileSize,
            source: item.source,
            navigateTo: item.navigateTo,
            isWeldDoc: item.isWeldDoc,
            entityType: item.entityType,
            folderID: item.folderId,
            isStarred: item.isStarred,
            description: item.description,
            ownerID: item.uploadedById,
            access: item.effectiveAccess.map { GeneralAccess($0) },
            role: AccessRole(item.accessRole),
            createdAt: WeldDate.parse(item.createdAt),
            updatedAt: WeldDate.parse(item.updatedAt)
        )
    }

    /// A file as it is stored: one file, or one in the trash.
    nonisolated static func record(_ item: Components.Schemas.FileRecord) -> DriveFile {
        let metadata = item.metadata?.value1
        return DriveFile(
            id: item.id,
            name: item.fileName,
            kind: FileKind(item.fileType),
            mimeType: item.mimeType,
            size: item.fileSize,
            navigateTo: DriveLogic.editorPath(
                sheet: metadata?.weldsheetId,
                doc: metadata?.weldDocId,
                board: metadata?.weldBoardId,
                deck: metadata?.weldPresentationId
            ),
            isWeldDoc: metadata?.welddoc == true,
            entityType: item.entityType,
            folderID: item.folderId,
            isStarred: item.isStarred,
            description: metadata?.description,
            ownerID: item.uploadedById,
            access: item.effectiveAccess.map { GeneralAccess($0) },
            role: AccessRole(item.accessRole),
            createdAt: WeldDate.parse(item.createdAt),
            updatedAt: WeldDate.parse(item.updatedAt),
            deletedAt: WeldDate.parse(item.deletedAt)
        )
    }

    nonisolated static func folder(_ item: Components.Schemas.Folder) -> DriveFolder {
        DriveFolder(
            id: item.id,
            name: item.name,
            parentID: item.parentId,
            color: item.color,
            ownerID: item.createdById,
            access: item.effectiveAccess.map { GeneralAccess($0) },
            role: AccessRole(item.accessRole),
            createdAt: WeldDate.parse(item.createdAt),
            updatedAt: WeldDate.parse(item.updatedAt),
            deletedAt: WeldDate.parse(item.deletedAt)
        )
    }

    nonisolated static func sharing(_ item: Components.Schemas.Sharing?) -> SharingInfo? {
        guard let item else { return nil }
        return SharingInfo(
            owner: item.owner.map { DrivePerson(userID: $0.value1.userId, name: $0.value1.name, email: $0.value1.email, picture: $0.value1.picture) },
            general: GeneralAccess(item.generalAccess),
            effectiveGeneral: GeneralAccess(item.effectiveGeneralAccess),
            role: AccessRole(item.accessRole),
            shares: item.shares.map { share($0) },
            inherited: item.inherited.map { share($0) }
        )
    }

    private nonisolated static func share(_ item: Components.Schemas.Share) -> ShareEntry {
        ShareEntry(
            person: DrivePerson(userID: item.userId, name: item.name, email: item.email, picture: item.picture),
            role: AccessRole(item.role),
            folderName: item.folderName
        )
    }

    nonisolated static func publicLink(_ item: Components.Schemas.PublicLink) -> PublicLinkInfo {
        PublicLinkInfo(
            token: item.token,
            hasPassword: item.hasPassword,
            allowDownload: item.allowDownload,
            expiresAt: WeldDate.parse(item.expiresAt),
            expired: item.expired,
            views: item.viewCount,
            downloads: item.downloadCount,
            lastViewedAt: WeldDate.parse(item.lastViewedAt)
        )
    }
}

/// Tells how much of an upload is sent.
private final class SentBytes: NSObject, URLSessionTaskDelegate {
    private let report: @MainActor (Int64) -> Void

    init(report: @escaping @MainActor (Int64) -> Void) {
        self.report = report
    }

    func urlSession(_ session: URLSession, task: URLSessionTask, didSendBodyData bytesSent: Int64, totalBytesSent: Int64, totalBytesExpectedToSend: Int64) {
        let report = self.report
        Task { @MainActor in report(totalBytesSent) }
    }
}
