import Foundation

/// WeldDrive's rules, as the web platform has them (`drive-utils.ts`,
/// `drive-items.ts`), without the screens in them.
enum DriveLogic {
    /// The most one uploaded file may be: the server's cap.
    static let maxUploadBytes: Int64 = 100 * 1024 * 1024
    /// Files in a page; the server's maximum.
    static let pageSize = 200
    /// How many pages a list reads at most.
    static let maxPages = 10
    /// How many days back the Recent tab goes.
    static let recentDays = 30
    /// How many days the trash keeps an item.
    static let trashDays = 30
    static let searchDebounce = Duration.milliseconds(300)
    /// An image larger than this gets its icon in a list, not a thumbnail.
    static let maxThumbnailBytes: Int64 = 10 * 1024 * 1024
    static let passwordMin = 6
    static let passwordMax = 128
    static let nameMax = 500
    static let messageMax = 1000
    private static let invalidCharacters = "/\\:*?\"<>|"

    /// What a name can't contain, as the message shows it.
    static let invalidCharactersLabel = invalidCharacters.map(String.init).joined(separator: " ")

    // MARK: Names

    /// "report.final.pdf" → ("report.final", ".pdf"); no extension (or a dotfile) → (name, "").
    static func splitExtension(_ name: String) -> (base: String, suffix: String) {
        guard let dot = name.lastIndex(of: "."), dot != name.startIndex, name.index(after: dot) != name.endIndex else { return (name, "") }
        return (String(name[..<dot]), String(name[dot...]))
    }

    static func fileExtension(_ name: String) -> String {
        String(splitExtension(name).suffix.dropFirst()).lowercased()
    }

    static func isValidName(_ name: String) -> Bool {
        let trimmed = name.trimmingCharacters(in: .whitespacesAndNewlines)
        return !trimmed.isEmpty && trimmed.utf16.count <= nameMax && trimmed != "." && trimmed != ".." && !hasInvalidCharacters(trimmed)
    }

    /// The name has a character the server refuses.
    static func hasInvalidCharacters(_ name: String) -> Bool {
        name.contains(where: isInvalid)
    }

    private static func isInvalid(_ character: Character) -> Bool {
        invalidCharacters.contains(character) || character.unicodeScalars.contains { CharacterSet.controlCharacters.contains($0) && $0.properties.generalCategory == .control }
    }

    /// A name for a file on the phone's own disk.
    static func diskName(_ name: String) -> String {
        let safe = String(name.map { isInvalid($0) ? "_" : $0 })
            .trimmingCharacters(in: .whitespacesAndNewlines)
            .trimmingCharacters(in: CharacterSet(charactersIn: "."))
        guard !safe.isEmpty else { return "file" }
        let (base, suffix) = splitExtension(safe)
        return String(base.prefix(60)) + String(suffix.prefix(20))
    }

    // MARK: Order

    /// "File 2" before "File 10", without regard to case.
    static func nameBefore(_ first: String, _ second: String) -> Bool {
        first.localizedStandardCompare(second) == .orderedAscending
    }

    /// Folders and files in the chosen order: names A to Z, else the newest or the largest first.
    static func sorted(_ listing: Listing, by sort: SortBy) -> Listing {
        func newest(_ first: Date?, _ second: Date?, _ names: (String, String)) -> Bool {
            let (left, right) = (first ?? .distantPast, second ?? .distantPast)
            return left == right ? nameBefore(names.0, names.1) : left > right
        }
        switch sort {
        case .name:
            return Listing(
                folders: listing.folders.sorted { nameBefore($0.name, $1.name) },
                files: listing.files.sorted { nameBefore($0.name, $1.name) }
            )
        case .modified:
            return Listing(
                folders: listing.folders.sorted { newest($0.changedAt, $1.changedAt, ($0.name, $1.name)) },
                files: listing.files.sorted { newest($0.changedAt, $1.changedAt, ($0.name, $1.name)) }
            )
        case .size:
            // A folder has no size, so folders keep their names' order.
            return Listing(
                folders: listing.folders.sorted { nameBefore($0.name, $1.name) },
                files: listing.files.sorted {
                    let (left, right) = ($0.size ?? 0, $1.size ?? 0)
                    return left == right ? nameBefore($0.name, $1.name) : left > right
                }
            )
        }
    }

    // MARK: The filter

    /// The kinds a list can be filtered by: the ones in it, and the chosen one.
    static func filters(_ listing: Listing, chosen: FileKind?) -> [FileKind] {
        let present = Set(listing.files.map(\.kind.filter) + [chosen].compactMap { $0 })
        return FileKind.allCases.filter { $0 != .other && present.contains($0) }
    }

    /// The files of one kind, without the folders; everything without a kind.
    static func filtered(_ listing: Listing, by kind: FileKind?) -> Listing {
        guard let kind else { return listing }
        return Listing(files: listing.files.filter { $0.kind.filter == kind })
    }

    // MARK: The folder tree

    /// The folders directly in `parentID` (nil: My Drive). A folder whose own
    /// parent isn't listed, because the person can't open it, shows in My
    /// Drive rather than nowhere.
    static func folders(_ folders: [DriveFolder], in parentID: String?) -> [DriveFolder] {
        let known = Set(folders.map(\.id))
        return folders.filter { folder in
            if let parentID { return folder.parentID == parentID }
            guard let parent = folder.parentID else { return true }
            return !known.contains(parent)
        }
    }

    /// The folders from My Drive down to `id`, the last one included.
    static func path(_ folders: [DriveFolder], to id: String?) -> [DriveFolder] {
        let byID = Dictionary(folders.map { ($0.id, $0) }, uniquingKeysWith: { first, _ in first })
        var path: [DriveFolder] = []
        var next = id
        // Guarded against a loop in the data.
        while let current = next, path.count < folders.count, let folder = byID[current] {
            path.insert(folder, at: 0)
            next = folder.parentID
        }
        return path
    }

    /// Can `item` go into `target` (nil: My Drive)? Not where it is, nor a folder into itself or below.
    static func canMove(_ item: DriveItem, to target: DriveFolder?, folders: [DriveFolder]) -> Bool {
        if item.parentID == target?.id { return false }
        guard let target else { return true }
        guard target.canChange else { return false }
        guard let folder = item.folder else { return true }
        return !path(folders, to: target.id).contains { $0.id == folder.id }
    }

    // MARK: Lists

    static func isRecent(_ file: DriveFile, now: Date = Date()) -> Bool {
        guard let changed = file.changedAt else { return false }
        return changed > now.addingTimeInterval(-Double(recentDays) * 86400)
    }

    /// Every folder matches a search without words.
    static func matches(_ folder: DriveFolder, query: String) -> Bool {
        let text = query.trimmingCharacters(in: .whitespacesAndNewlines)
        return text.isEmpty || folder.name.localizedCaseInsensitiveContains(text)
    }

    /// The days until the trash deletes an item; 0 when it's due.
    static func daysLeft(_ deletedAt: Date?, now: Date = Date()) -> Int {
        let gone = deletedAt.map { Int(now.timeIntervalSince($0) / 86400) } ?? 0
        return min(max(trashDays - gone, 0), trashDays)
    }

    // MARK: Kinds

    private static let codeExtensions: Set<String> = [
        "js", "ts", "py", "go", "rs", "java", "cpp", "c", "h", "css", "html", "json", "xml", "yaml", "yml", "sh", "sql",
    ]

    /// The picture of an upload: a CSV, an Excel file, a Word file and plain text each have
    /// their own, where the server only knows sheets and documents. Nil for a whiteboard.
    static func icon(_ file: DriveFile) -> FileIcon? {
        let mime = file.mimeType?.lowercased() ?? ""
        let ending = fileExtension(file.name)
        switch file.kind {
        case .image: return .image
        case .video: return .video
        case .audio: return .audio
        case .pdf: return .pdf
        case .spreadsheet: return mime.contains("csv") || ["csv", "tsv"].contains(ending) ? .csv : .xls
        case .presentation: return .ppt
        case .document, .richDocument:
            if codeExtensions.contains(ending) { return .code }
            let isWord = mime.contains("word") || mime.contains("document") || ["doc", "docx", "odt", "rtf"].contains(ending)
            return isWord ? .doc : .text
        case .recording: return mime.hasPrefix("video/") ? .video : .audio
        case .archive: return .zip
        case .code: return .code
        case .whiteboard: return nil
        case .other: return .other
        }
    }

    /// The kind the server gives an upload (`guess_file_type`).
    static func kind(mimeType: String?, name: String) -> FileKind {
        let mime = mimeType?.lowercased() ?? ""
        func has(_ parts: String...) -> Bool { parts.contains { mime.contains($0) } }
        if mime.hasPrefix("image/") { return .image }
        if mime.hasPrefix("video/") { return .video }
        if mime.hasPrefix("audio/") { return .audio }
        if mime == "application/pdf" { return .pdf }
        if has("spreadsheet", "excel", "csv") { return .spreadsheet }
        if has("presentation", "powerpoint") { return .presentation }
        if has("document", "word", "text/") { return .document }
        if has("zip", "rar", "tar", "gzip") { return .archive }
        return codeExtensions.contains(fileExtension(name)) ? .code : .other
    }

    /// A small enough image to show in a list; one in the trash has no picture to load.
    static func hasThumbnail(_ file: DriveFile) -> Bool {
        let isImage = file.mimeType?.hasPrefix("image/") ?? (file.kind == .image)
        guard file.deletedAt == nil, file.source == "drive", isImage, file.mimeType != "image/svg+xml", let size = file.size else { return false }
        return size > 0 && size <= maxThumbnailBytes
    }

    /// "2.4 MB", in the phone's number format.
    static func formatSize(_ bytes: Int64, locale: Locale = .current) -> String {
        let units = ["B", "KB", "MB", "GB", "TB"]
        var value = Double(bytes)
        var unit = 0
        while value >= 1024, unit < units.count - 1 {
            value /= 1024
            unit += 1
        }
        let number = value.formatted(.number.precision(.fractionLength(0 ... (unit == 0 ? 0 : 1))).locale(locale))
        return "\(number) \(units[unit])"
    }

    // MARK: Links

    /// The web editors that keep their documents in Drive.
    private static let editors = ["/weldsheets/", "/welddocs/", "/weldboard/", "/weldslides/"]

    /// The web page a file opens in instead of the preview: a Weld document
    /// has its content in an editor, not in a file. Nil for everything else.
    static func webPath(_ file: DriveFile) -> String? {
        if file.isWeldDoc { return "/documents/\(encode(file.id))" }
        guard let path = file.navigateTo else { return nil }
        let inEditor = editors.contains { path.hasPrefix($0) }
        let inProject = path.hasPrefix("/weldflow/project/")
            && (path.contains("/table/") || path.contains("/whiteboard/") || path.hasSuffix("/documents"))
        return inEditor || inProject ? path : nil
    }

    /// The app whose logo a file carries. Nil for an upload, an Excel or Word file included.
    static func app(_ file: DriveFile) -> EditorApp? {
        guard let path = webPath(file) else { return nil }
        if path.hasPrefix("/weldsheets/") || path.contains("/table/") { return .weldsheets }
        if path.hasPrefix("/weldboard/") || path.contains("/whiteboard/") { return .weldboard }
        return path.hasPrefix("/weldslides/") ? .weldslides : .welddocs
    }

    /// The editor's page of a stored file, by its metadata (`weld_module_url`).
    static func editorPath(sheet: String?, doc: String?, board: String?, deck: String?) -> String? {
        if let sheet { return "/weldsheets/\(sheet)" }
        if let doc { return "/welddocs/\(doc)" }
        if let board { return "/weldboard/\(board)" }
        return deck.map { "/weldslides/\($0)" }
    }

    /// An in-app path as a teammate opens it, in the right workspace.
    static func webURL(origin: URL, workspace: String, path: String) -> String {
        "\(base(origin))/w/\(encode(workspace))\(path)"
    }

    /// What "Copy link" copies: the page clicking the item on the web opens.
    static func itemLink(origin: URL, workspace: String, item: DriveItem) -> String {
        let path: String
        switch item {
        case let .file(file): path = webPath(file) ?? file.navigateTo ?? "/welddrive?file=\(encode(file.id))"
        case let .folder(folder): path = "/welddrive?folderId=\(encode(folder.id))"
        }
        return webURL(origin: origin, workspace: workspace, path: path)
    }

    /// The page a visitor opens a public link at.
    static func publicLink(origin: URL, token: String) -> String {
        "\(base(origin))/s/drive/\(encode(token))"
    }

    private static func base(_ origin: URL) -> String {
        let text = origin.absoluteString
        return text.hasSuffix("/") ? String(text.dropLast()) : text
    }

    /// `welddrive://file/<id>` and `welddrive://folder/<id>`.
    static func route(forLink link: String) -> DriveRoute? {
        guard let url = URLComponents(string: link), url.scheme?.lowercased() == "welddrive" else { return nil }
        let id = url.path.trimmingCharacters(in: CharacterSet(charactersIn: "/"))
        guard isID(id) else { return nil }
        switch url.host?.lowercased() {
        case "file": return .file(id)
        case "folder": return .folder(id)
        default: return nil
        }
    }

    /// Where a tapped "Ada shared … with you" leads: what was shared.
    static func route(forPush values: [String: String]) -> DriveRoute {
        let url = values["actionUrl"] ?? ""
        let query = URLComponents(string: url)?.queryItems ?? []
        func item(_ name: String) -> String? { query.first { $0.name == name }?.value.flatMap { isID($0) ? $0 : nil } }
        if let id = item("file") { return .file(id) }
        if let id = item("folderId") { return .folder(id) }
        // A path of the platform, never another site.
        if (editors + ["/documents/"]).contains(where: { url.hasPrefix($0) }) { return .web(url) }
        if let id = values["entityId"], isID(id) {
            if values["entityType"] == "file" { return .file(id) }
            if values["entityType"] == "folder" { return .folder(id) }
        }
        return .shared
    }

    private static let unreserved = CharacterSet(charactersIn: "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-._~")
    private static let idCharacters = CharacterSet(charactersIn: "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_")

    private static func isID(_ text: String) -> Bool {
        !text.isEmpty && text.count <= 200 && text.unicodeScalars.allSatisfy(idCharacters.contains)
    }

    static func encode(_ text: String) -> String {
        text.addingPercentEncoding(withAllowedCharacters: unreserved) ?? text
    }

    // MARK: Sharing

    /// The people who can still be added: not the person themselves, nor who has access already.
    static func addable(_ members: [DrivePerson], sharing: SharingInfo, me: String, query: String) -> [DrivePerson] {
        var taken = Set(sharing.shares.map(\.person.userID))
        taken.insert(me)
        if let owner = sharing.owner { taken.insert(owner.userID) }
        let text = query.trimmingCharacters(in: .whitespacesAndNewlines)
        return members
            .filter { !taken.contains($0.userID) && !$0.label.isEmpty }
            .filter {
                text.isEmpty || ($0.name ?? "").localizedCaseInsensitiveContains(text) || ($0.email ?? "").localizedCaseInsensitiveContains(text)
            }
            .sorted { nameBefore($0.label, $1.label) }
    }

    /// A public link lasts until the end of the picked day, in the person's own time zone.
    static func endOfDay(_ day: Date, calendar: Calendar = .current) -> Date {
        let start = calendar.startOfDay(for: day)
        return (calendar.date(byAdding: .day, value: 1, to: start) ?? start).addingTimeInterval(-0.001)
    }
}
