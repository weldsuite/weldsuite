package com.weldsuite.welddrive

import java.net.URI
import java.net.URLDecoder
import java.net.URLEncoder
import java.text.NumberFormat
import java.time.Duration
import java.time.Instant
import java.time.LocalDate
import java.time.ZoneId
import java.util.Locale

/** WeldDrive's rules, as the web platform has them (`drive-utils.ts`, `drive-items.ts`), without Android in them. */
object DriveLogic {
    /** The most one uploaded file may be: the server's cap. */
    const val MAX_UPLOAD_BYTES = 100L * 1024 * 1024

    /** Files in a page; the server's maximum. */
    const val PAGE_SIZE = 200

    /** How many pages a list reads at most. */
    const val MAX_PAGES = 10

    /** How many days back the Recent tab goes. */
    const val RECENT_DAYS = 30L

    /** How many days the trash keeps an item. */
    const val TRASH_DAYS = 30L
    const val SEARCH_DEBOUNCE_MS = 300L

    /** How much of a text file the preview shows. */
    const val MAX_TEXT_BYTES = 512 * 1024

    /** An image larger than this gets its icon in a list, not a thumbnail. */
    const val MAX_THUMBNAIL_BYTES = 10L * 1024 * 1024
    const val PASSWORD_MIN = 6
    const val PASSWORD_MAX = 128
    const val NAME_MAX = 500
    private const val INVALID_CHARACTERS = "/\\:*?\"<>|"

    /** What a name can't contain, as the message shows it. */
    val invalidCharactersLabel: String = INVALID_CHARACTERS.toList().joinToString(" ")

    // Names

    /** "report.final.pdf" → ("report.final", ".pdf"); no extension (or a dotfile) → (name, ""). */
    fun splitExtension(name: String): Pair<String, String> {
        val dot = name.lastIndexOf('.')
        if (dot <= 0 || dot == name.length - 1) return name to ""
        return name.substring(0, dot) to name.substring(dot)
    }

    fun isValidName(name: String): Boolean {
        val trimmed = name.trim()
        return trimmed.isNotEmpty() && trimmed.length <= NAME_MAX && trimmed != "." && trimmed != ".." &&
            trimmed.none { it in INVALID_CHARACTERS || it.isISOControl() }
    }

    /** The name has a character the server refuses. */
    fun hasInvalidCharacters(name: String): Boolean = name.any { it in INVALID_CHARACTERS || it.isISOControl() }

    /** A name for a file on the phone's own disk. */
    fun diskName(name: String): String {
        val safe = name.map { if (it in INVALID_CHARACTERS || it.isISOControl()) '_' else it }.joinToString("").trim().trim('.')
        if (safe.isEmpty()) return "file"
        val (base, extension) = splitExtension(safe)
        return base.take(100) + extension.take(20)
    }

    // Order

    /** "File 2" before "File 10", without regard to case. */
    val nameOrder: Comparator<String> = Comparator { a, b -> compareNames(a, b) }

    private fun compareNames(a: String, b: String): Int {
        var i = 0
        var j = 0
        while (i < a.length && j < b.length) {
            if (a[i].isDigit() && b[j].isDigit()) {
                val first = a.substring(i).takeWhile { it.isDigit() }
                val second = b.substring(j).takeWhile { it.isDigit() }
                val left = first.trimStart('0')
                val right = second.trimStart('0')
                val order = if (left.length != right.length) left.length - right.length else left.compareTo(right)
                if (order != 0) return order
                i += first.length
                j += second.length
            } else {
                val order = a[i].lowercaseChar().compareTo(b[j].lowercaseChar())
                if (order != 0) return order
                i++
                j++
            }
        }
        return (a.length - i) - (b.length - j)
    }

    /** Folders and files in the chosen order: names A to Z, else the newest or the largest first. */
    fun sorted(listing: Listing, by: SortBy): Listing {
        val folderNames = compareBy(nameOrder, DriveFolder::name)
        val fileNames = compareBy(nameOrder, DriveFile::name)
        return when (by) {
            SortBy.NAME -> Listing(listing.folders.sortedWith(folderNames), listing.files.sortedWith(fileNames))
            SortBy.MODIFIED -> Listing(
                listing.folders.sortedWith(compareByDescending<DriveFolder> { it.changedAt ?: Instant.EPOCH }.then(folderNames)),
                listing.files.sortedWith(compareByDescending<DriveFile> { it.changedAt ?: Instant.EPOCH }.then(fileNames)),
            )
            // A folder has no size, so folders keep their names' order.
            SortBy.SIZE -> Listing(
                listing.folders.sortedWith(folderNames),
                listing.files.sortedWith(compareByDescending<DriveFile> { it.size ?: 0 }.then(fileNames)),
            )
        }
    }

    // The filter

    /** The kinds a list can be filtered by: the ones in it, and the chosen one. */
    fun filters(listing: Listing, chosen: FileKind?): List<FileKind> {
        val present = listing.files.mapTo(HashSet()) { it.kind.filter }
        return FileKind.entries.filter { it != FileKind.OTHER && (it in present || it == chosen) }
    }

    /** The files of one kind, without the folders; everything without a kind. */
    fun filtered(listing: Listing, by: FileKind?): Listing =
        if (by == null) listing else Listing(files = listing.files.filter { it.kind.filter == by })

    // The folder tree

    /**
     * The folders directly in [parentId] (null: My Drive). A folder whose own
     * parent isn't listed, because the person can't open it, shows in My Drive
     * rather than nowhere.
     */
    fun foldersIn(folders: List<DriveFolder>, parentId: String?): List<DriveFolder> {
        val known = folders.mapTo(HashSet()) { it.id }
        return folders.filter { folder ->
            if (parentId != null) folder.parentId == parentId else folder.parentId == null || folder.parentId !in known
        }
    }

    /** The folders from My Drive down to [id], the last one included. */
    fun path(folders: List<DriveFolder>, id: String?): List<DriveFolder> {
        val byId = folders.associateBy { it.id }
        val path = ArrayDeque<DriveFolder>()
        var next = id
        // Guarded against a loop in the data.
        while (next != null && path.size < folders.size) {
            val folder = byId[next] ?: break
            path.addFirst(folder)
            next = folder.parentId
        }
        return path.toList()
    }

    /** Can [item] go into [target] (null: My Drive)? Not where it is, nor a folder into itself or below. */
    fun canMove(item: DriveItem, target: DriveFolder?, folders: List<DriveFolder>): Boolean {
        if (item.parentId == target?.id) return false
        if (target == null) return true
        if (!target.canChange) return false
        return item !is DriveFolder || path(folders, target.id).none { it.id == item.id }
    }

    // Lists

    fun isRecent(file: DriveFile, now: Instant = Instant.now()): Boolean =
        file.changedAt?.isAfter(now.minus(Duration.ofDays(RECENT_DAYS))) == true

    /** Every folder matches a search without words. */
    fun matches(folder: DriveFolder, query: String): Boolean = folder.name.contains(query.trim(), ignoreCase = true)

    /** The days until the trash deletes an item; 0 when it's due. */
    fun daysLeft(deletedAt: Instant?, now: Instant = Instant.now()): Int {
        val gone = deletedAt?.let { Duration.between(it, now).toDays() } ?: 0
        return (TRASH_DAYS - gone).coerceIn(0, TRASH_DAYS).toInt()
    }

    // Kinds

    private val codeExtensions = setOf(
        "js", "ts", "py", "go", "rs", "java", "cpp", "c", "h", "css", "html", "json", "xml", "yaml", "yml", "sh", "sql",
    )
    private val textExtensions = codeExtensions + setOf(
        "txt", "text", "md", "markdown", "csv", "tsv", "log", "ini", "conf", "cfg", "toml", "env", "jsx", "tsx", "scss",
        "htm", "kt", "cs", "rb", "php", "swift",
    )
    private val textTypes = Regex("^application/(json|xml|x-yaml|yaml|x-sh|javascript|x-javascript|sql|x-ndjson)\\b")

    fun extension(name: String): String = splitExtension(name).second.drop(1).lowercase()

    /** The kind the server gives an upload (`guess_file_type`). */
    fun kindOf(mimeType: String?, name: String): FileKind {
        val mime = mimeType?.lowercase().orEmpty()
        fun has(vararg parts: String) = parts.any { it in mime }
        return when {
            mime.startsWith("image/") -> FileKind.IMAGE
            mime.startsWith("video/") -> FileKind.VIDEO
            mime.startsWith("audio/") -> FileKind.AUDIO
            mime == "application/pdf" -> FileKind.PDF
            has("spreadsheet", "excel", "csv") -> FileKind.SPREADSHEET
            has("presentation", "powerpoint") -> FileKind.PRESENTATION
            has("document", "word", "text/") -> FileKind.DOCUMENT
            has("zip", "rar", "tar", "gzip") -> FileKind.ARCHIVE
            extension(name) in codeExtensions -> FileKind.CODE
            else -> FileKind.OTHER
        }
    }

    fun isPdf(file: DriveFile): Boolean = file.mimeType == "application/pdf" || file.kind == FileKind.PDF

    fun isImage(file: DriveFile): Boolean = file.mimeType?.startsWith("image/") ?: (file.kind == FileKind.IMAGE)

    /** Plain text the preview can show. */
    fun isText(file: DriveFile): Boolean {
        val mime = file.mimeType.orEmpty()
        return mime.startsWith("text/") || textTypes.containsMatchIn(mime) || extension(file.name) in textExtensions
    }

    /** A small enough image to show in a list; one in the trash has no picture to load. */
    fun hasThumbnail(file: DriveFile): Boolean =
        file.deletedAt == null && file.source == "drive" && isImage(file) && file.mimeType != "image/svg+xml" && (file.size ?: 0) in 1..MAX_THUMBNAIL_BYTES

    /** "2.4 MB", in the phone's number format. */
    fun formatSize(bytes: Long, locale: Locale = Locale.getDefault()): String {
        val units = listOf("B", "KB", "MB", "GB", "TB")
        var value = bytes.toDouble()
        var unit = 0
        while (value >= 1024 && unit < units.lastIndex) {
            value /= 1024
            unit++
        }
        val number = NumberFormat.getNumberInstance(locale).apply { maximumFractionDigits = if (unit == 0) 0 else 1 }
        return "${number.format(value)} ${units[unit]}"
    }

    // Links

    /** The web editors that keep their documents in Drive. */
    private val editors = listOf("/weldsheets/", "/welddocs/", "/weldboard/", "/weldslides/")

    /**
     * The web page a file opens in instead of the preview: a Weld document
     * has its content in an editor, not in a file. Null for everything else.
     */
    fun webPath(file: DriveFile): String? {
        if (file.isWeldDoc) return "/documents/${encode(file.id)}"
        val path = file.navigateTo ?: return null
        val inEditor = editors.any { path.startsWith(it) }
        val inProject = path.startsWith("/weldflow/project/") && ("/table/" in path || "/whiteboard/" in path || path.endsWith("/documents"))
        return path.takeIf { inEditor || inProject }
    }

    /**
     * The picture of an upload: a CSV, an Excel file, a Word file and plain text each have
     * their own, where the server only knows sheets and documents. Null for a whiteboard.
     */
    fun icon(file: DriveFile): FileIcon? {
        val mime = file.mimeType?.lowercase().orEmpty()
        val ending = extension(file.name)
        return when (file.kind) {
            FileKind.IMAGE -> FileIcon.IMAGE
            FileKind.VIDEO -> FileIcon.VIDEO
            FileKind.AUDIO -> FileIcon.AUDIO
            FileKind.PDF -> FileIcon.PDF
            FileKind.SPREADSHEET -> if ("csv" in mime || ending in setOf("csv", "tsv")) FileIcon.CSV else FileIcon.XLS
            FileKind.PRESENTATION -> FileIcon.PPT
            FileKind.DOCUMENT, FileKind.RICH_DOCUMENT -> when {
                ending in codeExtensions -> FileIcon.CODE
                "word" in mime || "document" in mime || ending in setOf("doc", "docx", "odt", "rtf") -> FileIcon.DOC
                else -> FileIcon.TEXT
            }
            FileKind.RECORDING -> if (mime.startsWith("video/")) FileIcon.VIDEO else FileIcon.AUDIO
            FileKind.ARCHIVE -> FileIcon.ZIP
            FileKind.CODE -> FileIcon.CODE
            FileKind.WHITEBOARD -> null
            FileKind.OTHER -> FileIcon.OTHER
        }
    }

    /** The app whose logo a file carries. Null for an upload, an Excel or Word file included. */
    fun app(file: DriveFile): EditorApp? {
        val path = webPath(file) ?: return null
        return when {
            path.startsWith("/weldsheets/") || "/table/" in path -> EditorApp.WELDSHEETS
            path.startsWith("/weldboard/") || "/whiteboard/" in path -> EditorApp.WELDBOARD
            path.startsWith("/weldslides/") -> EditorApp.WELDSLIDES
            else -> EditorApp.WELDDOCS
        }
    }

    /** The editor's page of a stored file, by its metadata (`weld_module_url`). */
    fun editorPath(sheet: String?, doc: String?, board: String?, deck: String?): String? = when {
        sheet != null -> "/weldsheets/$sheet"
        doc != null -> "/welddocs/$doc"
        board != null -> "/weldboard/$board"
        deck != null -> "/weldslides/$deck"
        else -> null
    }

    /** An in-app path as a teammate opens it, in the right workspace. */
    fun webUrl(origin: String, workspace: String, path: String): String = "${origin.trimEnd('/')}/w/${encode(workspace)}$path"

    /** What "Copy link" copies: the page clicking the item on the web opens. */
    fun itemLink(origin: String, workspace: String, item: DriveItem): String = webUrl(
        origin,
        workspace,
        when (item) {
            is DriveFile -> webPath(item) ?: item.navigateTo ?: "/welddrive?file=${encode(item.id)}"
            is DriveFolder -> "/welddrive?folderId=${encode(item.id)}"
        },
    )

    /** The page a visitor opens a public link at. */
    fun publicLink(origin: String, token: String): String = "${origin.trimEnd('/')}/s/drive/${encode(token)}"

    /** `welddrive://file/<id>` and `welddrive://folder/<id>`. */
    fun routeForLink(link: String?): DriveRoute? {
        val uri = link?.let { runCatching { URI(it) }.getOrNull() } ?: return null
        if (!uri.scheme.equals("welddrive", ignoreCase = true)) return null
        val id = uri.path?.trim('/')?.takeIf { isId(it) } ?: return null
        return when (uri.host?.lowercase()) {
            "file" -> DriveRoute.File(id)
            "folder" -> DriveRoute.Folder(id)
            else -> null
        }
    }

    /** Where a tapped "Ada shared … with you" leads: what was shared. */
    fun routeForPush(values: Map<String, String>): DriveRoute {
        val url = values["actionUrl"].orEmpty()
        val query = queryOf(url)
        query["file"]?.takeIf(::isId)?.let { return DriveRoute.File(it) }
        query["folderId"]?.takeIf(::isId)?.let { return DriveRoute.Folder(it) }
        // A path of the platform, never another site.
        if ((editors + "/documents/").any { url.startsWith(it) }) return DriveRoute.Web(url)
        val id = values["entityId"]?.takeIf(::isId)
        return when {
            id != null && values["entityType"] == "file" -> DriveRoute.File(id)
            id != null && values["entityType"] == "folder" -> DriveRoute.Folder(id)
            else -> DriveRoute.Shared
        }
    }

    private fun isId(text: String): Boolean = text.length in 1..200 && text.all { it.isLetterOrDigit() || it == '_' || it == '-' }

    private fun queryOf(url: String): Map<String, String> = url.substringAfter('?', "").substringBefore('#').split('&')
        .mapNotNull { pair ->
            val parts = pair.split('=', limit = 2)
            if (parts.size < 2) return@mapNotNull null
            runCatching { parts[0] to URLDecoder.decode(parts[1], "UTF-8") }.getOrNull()
        }
        .toMap()

    private fun encode(text: String): String = URLEncoder.encode(text, "UTF-8").replace("+", "%20")

    // Sharing

    /** The people who can still be added: not the person themselves, nor who has access already. */
    fun addable(members: List<DrivePerson>, sharing: SharingInfo, me: String, query: String): List<DrivePerson> {
        val taken = sharing.shares.mapTo(hashSetOf(me)) { it.person.userId }
        sharing.owner?.let { taken += it.userId }
        val text = query.trim()
        return members
            .filter { it.userId !in taken && it.label.isNotEmpty() }
            .filter { text.isEmpty() || it.name.orEmpty().contains(text, true) || it.email.orEmpty().contains(text, true) }
            .sortedWith(compareBy(nameOrder, DrivePerson::label))
    }

    /** A public link lasts until the end of the picked day, in the person's own time zone. */
    fun endOfDay(day: LocalDate, zone: ZoneId = ZoneId.systemDefault()): Instant =
        day.plusDays(1).atStartOfDay(zone).toInstant().minusMillis(1)
}
