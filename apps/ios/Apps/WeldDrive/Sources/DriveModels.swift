import Foundation

/// What the person may do with an item: its owner and editors change it, a viewer only opens it.
enum AccessRole {
    case owner, editor, viewer

    /// A role this version doesn't know, or none, counts as editing: the server has the last word.
    init(_ value: String?) {
        switch value {
        case "owner": self = .owner
        case "viewer": self = .viewer
        default: self = .editor
        }
    }
}

/// Who can open an item without being added to it.
enum GeneralAccess: String, CaseIterable, Identifiable {
    case workspaceEdit = "workspace_edit"
    case workspaceView = "workspace_view"
    case restricted

    var id: String { rawValue }

    init(_ value: String?) {
        self = value.flatMap(GeneralAccess.init(rawValue:)) ?? .workspaceEdit
    }
}

/// The kind of file, which gives it its icon, colour and name.
enum FileKind: String, CaseIterable {
    case image, video, audio, pdf, document
    case richDocument = "rich-document"
    case spreadsheet, presentation, recording, whiteboard, archive, code
    case other = "file"

    init(_ value: String?) {
        self = value.flatMap(FileKind.init(rawValue:)) ?? .other
    }

    /// What the filter calls it: a Weld document is a document like any other.
    var filter: FileKind { self == .richDocument ? .document : self }
}

/// The picture a file has in a list (`file-pdf` and so on in the assets).
enum FileIcon: String, CaseIterable {
    case pdf, csv, xls, doc, ppt, text, image, video, audio, zip, code, other
}

/// What a search looks for: everything, folders, or one kind of file.
enum SearchFilter: Hashable, Identifiable {
    case all, folders
    case kind(FileKind)

    /// In the order the buttons stand.
    static let choices: [SearchFilter] = [.all, .folders] + [
        FileKind.document, .spreadsheet, .presentation, .pdf, .image, .video, .audio, .whiteboard, .recording, .archive, .code,
    ].map(SearchFilter.kind)

    var id: String {
        switch self {
        case .all: "all"
        case .folders: "folder"
        case let .kind(kind): kind.rawValue
        }
    }

    /// The server's file types to ask for; nil for every type, none for folders.
    var types: [String]? {
        switch self {
        case .all: nil
        case .folders: []
        case let .kind(kind): FileKind.allCases.filter { $0.filter == kind }.map(\.rawValue)
        }
    }
}

/// The WeldSuite app a file is written in, which gives it its logo.
enum EditorApp: String {
    case weldsheets, welddocs, weldboard, weldslides
}

struct DriveFile: Hashable, Identifiable {
    let id: String
    var name: String
    var kind = FileKind.other
    var mimeType: String?
    /// In bytes.
    var size: Int64?
    /// `drive`, or the module that keeps the file.
    var source = "drive"
    /// The web page it opens in, when a module gives it one.
    var navigateTo: String?
    var isWeldDoc = false
    /// The kind of record it belongs to in another module; nil for an upload to Drive.
    var entityType: String?
    var folderID: String?
    var isStarred = false
    var description: String?
    /// The person who put it there; nil when a module did.
    var ownerID: String?
    var access: GeneralAccess?
    var role = AccessRole.owner
    var createdAt: Date?
    var updatedAt: Date?
    var deletedAt: Date?

    var canChange: Bool { source == "drive" && role != .viewer }
    var changedAt: Date? { updatedAt ?? createdAt }
}

struct DriveFolder: Hashable, Identifiable {
    let id: String
    var name: String
    var parentID: String?
    var color: String?
    var ownerID: String?
    var access: GeneralAccess?
    var role = AccessRole.owner
    var createdAt: Date?
    var updatedAt: Date?
    var deletedAt: Date?

    var canChange: Bool { role != .viewer }
    var changedAt: Date? { updatedAt ?? createdAt }
}

/// A file or a folder, as the lists show it.
enum DriveItem: Hashable, Identifiable {
    case file(DriveFile)
    case folder(DriveFolder)

    /// Unique in a list that holds files and folders.
    var id: String {
        switch self {
        case let .file(file): "file-\(file.id)"
        case let .folder(folder): "folder-\(folder.id)"
        }
    }

    var ref: ItemRef {
        switch self {
        case let .file(file): ItemRef(id: file.id, isFolder: false)
        case let .folder(folder): ItemRef(id: folder.id, isFolder: true)
        }
    }

    var file: DriveFile? {
        if case let .file(file) = self { file } else { nil }
    }

    var folder: DriveFolder? {
        if case let .folder(folder) = self { folder } else { nil }
    }

    var name: String { file?.name ?? folder?.name ?? "" }
    /// The folder it is in; nil in My Drive.
    var parentID: String? { file?.folderID ?? folder?.parentID }
    var ownerID: String? { file?.ownerID ?? folder?.ownerID }
    var access: GeneralAccess? { file?.access ?? folder?.access }
    var createdAt: Date? { file?.createdAt ?? folder?.createdAt }
    var updatedAt: Date? { file?.updatedAt ?? folder?.updatedAt }
    var changedAt: Date? { updatedAt ?? createdAt }
    var deletedAt: Date? { file?.deletedAt ?? folder?.deletedAt }

    /// Renaming, moving, sharing and trashing.
    var canChange: Bool { file?.canChange ?? folder?.canChange ?? false }
}

/// Which item a screen is about, before it is loaded.
struct ItemRef: Hashable {
    let id: String
    let isFolder: Bool
}

/// What one screen lists.
struct Listing: Equatable {
    var folders: [DriveFolder] = []
    var files: [DriveFile] = []

    var isEmpty: Bool { folders.isEmpty && files.isEmpty }
}

/// Where a list comes from.
enum DriveSource: Hashable {
    /// A folder's contents; My Drive without an id.
    case folder(String?)
    case recent, starred, shared, trash
    /// Without words, everything the filter lets through.
    case search(String, SearchFilter)
}

enum SortBy: String, CaseIterable, Identifiable {
    case name, modified, size

    var id: String { rawValue }
}

/// Someone who can open an item, or could be added to it.
struct DrivePerson: Hashable, Identifiable {
    let userID: String
    let name: String?
    let email: String?
    let picture: String?

    var id: String { userID }

    /// Their name, else their email.
    var label: String {
        if let name, !name.trimmingCharacters(in: .whitespaces).isEmpty { return name }
        return email ?? ""
    }

    /// Their email, when the label isn't that already.
    var detail: String? { email == label ? nil : email }
}

/// A person's access; `folderName` names the folder above it comes from.
struct ShareEntry: Hashable, Identifiable {
    let person: DrivePerson
    let role: AccessRole
    var folderName: String?

    var id: String { "\(person.userID)-\(folderName ?? "")" }
}

struct SharingInfo: Equatable {
    let owner: DrivePerson?
    let general: GeneralAccess
    /// What applies once the folders above are counted.
    let effectiveGeneral: GeneralAccess
    let role: AccessRole
    let shares: [ShareEntry]
    let inherited: [ShareEntry]

    /// Everyone in it once, the owner first, then who it was shared with.
    var people: [DrivePerson] {
        var known: Set<String> = []
        return ([owner].compactMap { $0 } + (shares + inherited).map(\.person)).filter { known.insert($0.userID).inserted }
    }

    /// A folder above limits it further than its own setting says.
    var limitedByFolder: Bool { effectiveGeneral == .restricted && general != .restricted }
}

struct PublicLinkInfo: Equatable {
    let token: String?
    let hasPassword: Bool
    let allowDownload: Bool
    let expiresAt: Date?
    let expired: Bool
    let views: Int
    let downloads: Int
    let lastViewedAt: Date?
}

struct PublicLinkState: Equatable {
    /// The workspace allows public links.
    let allowed: Bool
    /// This file can have one.
    let linkable: Bool
    /// The server is set up for them.
    let configured: Bool
    var link: PublicLinkInfo?
}

/// A change to a public link: what is left out stays as it is.
struct PublicLinkChange {
    /// Empty removes the password.
    var password: String?
    var expiresAt: Date?
    var neverExpires = false
    var allowDownload: Bool?
}

/// Where a link or a tapped notification leads.
enum DriveRoute: Equatable {
    case file(String)
    case folder(String)
    /// A page of the web platform (a Weld document), by its path.
    case web(String)
    case shared
}

/// A file on the phone, ready to upload.
struct LocalFile {
    let name: String
    let mimeType: String
    let size: Int64
    let url: URL
}

/// How an upload of one or more files goes.
struct UploadProgress: Equatable {
    var total: Int
    var done: Int
    var sent: Int64
    var bytes: Int64

    var fraction: Double { bytes <= 0 ? 0 : min(max(Double(sent) / Double(bytes), 0), 1) }
}
