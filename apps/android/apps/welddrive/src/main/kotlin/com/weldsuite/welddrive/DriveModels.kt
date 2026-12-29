package com.weldsuite.welddrive

import java.time.Instant

/** What the person may do with an item: its owner and editors change it, a viewer only opens it. */
enum class AccessRole {
    OWNER, EDITOR, VIEWER;

    companion object {
        /** A role this version doesn't know, or none, counts as editing: the server has the last word. */
        fun of(value: String?): AccessRole = when (value) {
            "owner" -> OWNER
            "viewer" -> VIEWER
            else -> EDITOR
        }
    }
}

/** Who can open an item without being added to it. */
enum class GeneralAccess(val value: String) {
    WORKSPACE_EDIT("workspace_edit"),
    WORKSPACE_VIEW("workspace_view"),
    RESTRICTED("restricted");

    companion object {
        fun of(value: String?): GeneralAccess = entries.firstOrNull { it.value == value } ?: WORKSPACE_EDIT
    }
}

/** The kind of file, which gives it its icon, colour and name. */
enum class FileKind(val value: String) {
    IMAGE("image"),
    VIDEO("video"),
    AUDIO("audio"),
    PDF("pdf"),
    DOCUMENT("document"),
    RICH_DOCUMENT("rich-document"),
    SPREADSHEET("spreadsheet"),
    PRESENTATION("presentation"),
    RECORDING("recording"),
    WHITEBOARD("whiteboard"),
    ARCHIVE("archive"),
    CODE("code"),
    OTHER("file");

    /** What the filter calls it: a Weld document is a document like any other. */
    val filter: FileKind get() = if (this == RICH_DOCUMENT) DOCUMENT else this

    companion object {
        fun of(value: String?): FileKind = entries.firstOrNull { it.value == value } ?: OTHER
    }
}

/** The picture a file has in a list (`file_pdf` and so on in the drawables). */
enum class FileIcon { PDF, CSV, XLS, DOC, PPT, TEXT, IMAGE, VIDEO, AUDIO, ZIP, CODE, OTHER }

/** What a search looks for: everything, folders, or one kind of file. */
sealed interface SearchFilter {
    /** The server's file types to ask for; null for every type, none for folders. */
    val types: List<String>?
    val key: String

    data object All : SearchFilter {
        override val types: List<String>? get() = null
        override val key: String get() = "all"
    }

    data object Folders : SearchFilter {
        override val types: List<String> get() = emptyList()
        override val key: String get() = "folder"
    }

    data class Kind(val kind: FileKind) : SearchFilter {
        override val types: List<String> get() = FileKind.entries.filter { it.filter == kind }.map { it.value }
        override val key: String get() = kind.value
    }

    companion object {
        /** In the order the buttons stand. */
        val choices: List<SearchFilter> = listOf(All, Folders) + listOf(
            FileKind.DOCUMENT, FileKind.SPREADSHEET, FileKind.PRESENTATION, FileKind.PDF, FileKind.IMAGE, FileKind.VIDEO,
            FileKind.AUDIO, FileKind.WHITEBOARD, FileKind.RECORDING, FileKind.ARCHIVE, FileKind.CODE,
        ).map(::Kind)
    }
}

/** The WeldSuite app a file is written in, which gives it its logo. */
enum class EditorApp { WELDSHEETS, WELDDOCS, WELDBOARD, WELDSLIDES }

/** A file or a folder, as the lists show it. */
sealed interface DriveItem {
    val id: String
    val name: String
    val role: AccessRole

    /** The folder it is in; null in My Drive. */
    val parentId: String?
    val createdAt: Instant?
    val updatedAt: Instant?
    val deletedAt: Instant?

    /** Renaming, moving, sharing and trashing. */
    val canChange: Boolean

    /** Unique in a list that holds files and folders. */
    val key: String

    /** The person who put it there; null when a module did. */
    val ownerId: String?

    /** When it last changed. */
    val changedAt: Instant? get() = updatedAt ?: createdAt
}

data class DriveFile(
    override val id: String,
    override val name: String,
    val kind: FileKind = FileKind.OTHER,
    val mimeType: String? = null,
    /** In bytes. */
    val size: Long? = null,
    /** `drive`, or the module that keeps the file. */
    val source: String = "drive",
    /** The web page it opens in, when a module gives it one. */
    val navigateTo: String? = null,
    val isWeldDoc: Boolean = false,
    /** The kind of record it belongs to in another module; null for an upload to Drive. */
    val entityType: String? = null,
    val folderId: String? = null,
    val isStarred: Boolean = false,
    val description: String? = null,
    val uploadedById: String? = null,
    val access: GeneralAccess? = null,
    override val role: AccessRole = AccessRole.OWNER,
    override val createdAt: Instant? = null,
    override val updatedAt: Instant? = null,
    override val deletedAt: Instant? = null,
) : DriveItem {
    override val parentId: String? get() = folderId
    override val key: String get() = "file-$id"
    override val ownerId: String? get() = uploadedById
    override val canChange: Boolean get() = source == "drive" && role != AccessRole.VIEWER
}

data class DriveFolder(
    override val id: String,
    override val name: String,
    override val parentId: String? = null,
    val color: String? = null,
    val createdById: String? = null,
    val access: GeneralAccess? = null,
    override val role: AccessRole = AccessRole.OWNER,
    override val createdAt: Instant? = null,
    override val updatedAt: Instant? = null,
    override val deletedAt: Instant? = null,
) : DriveItem {
    override val key: String get() = "folder-$id"
    override val ownerId: String? get() = createdById
    override val canChange: Boolean get() = role != AccessRole.VIEWER
}

/** What one screen lists. */
data class Listing(val folders: List<DriveFolder> = emptyList(), val files: List<DriveFile> = emptyList()) {
    val isEmpty: Boolean get() = folders.isEmpty() && files.isEmpty()
}

/** Where a list comes from. */
sealed interface DriveSource {
    /** A folder's contents; My Drive without an id. */
    data class Folder(val id: String?) : DriveSource
    data object Recent : DriveSource
    data object Starred : DriveSource
    data object Shared : DriveSource
    data object Trash : DriveSource
    /** Without words, everything the filter lets through. */
    data class Search(val query: String, val filter: SearchFilter) : DriveSource
}

enum class SortBy { NAME, MODIFIED, SIZE }

/** How the lists are shown, kept on the phone. */
data class ViewOptions(val sort: SortBy = SortBy.NAME, val grid: Boolean = false)

/** Someone who can open an item, or could be added to it. */
data class DrivePerson(val userId: String, val name: String?, val email: String?, val picture: String?) {
    /** Their name, else their email. */
    val label: String get() = name?.takeIf { it.isNotBlank() } ?: email.orEmpty()
}

/** A person's access; [folderName] names the folder above it comes from. */
data class ShareEntry(val person: DrivePerson, val role: AccessRole, val folderName: String? = null)

data class SharingInfo(
    val owner: DrivePerson?,
    val general: GeneralAccess,
    /** What applies once the folders above are counted. */
    val effectiveGeneral: GeneralAccess,
    val role: AccessRole,
    val shares: List<ShareEntry>,
    val inherited: List<ShareEntry>,
) {
    /** A folder above limits it further than its own setting says. */
    val limitedByFolder: Boolean get() = effectiveGeneral == GeneralAccess.RESTRICTED && general != GeneralAccess.RESTRICTED

    /** Everyone in it once, the owner first, then who it was shared with. */
    val people: List<DrivePerson> get() = (listOfNotNull(owner) + (shares + inherited).map { it.person }).distinctBy { it.userId }
}

data class PublicLinkInfo(
    val token: String?,
    val hasPassword: Boolean,
    val allowDownload: Boolean,
    val expiresAt: Instant?,
    val expired: Boolean,
    val views: Int,
    val downloads: Int,
    val lastViewedAt: Instant?,
)

data class PublicLinkState(
    /** The workspace allows public links. */
    val allowed: Boolean,
    /** This file can have one. */
    val linkable: Boolean,
    /** The server is set up for them. */
    val configured: Boolean,
    val link: PublicLinkInfo?,
)

/** A change to a public link: what is left null stays as it is. */
data class PublicLinkChange(
    /** Empty removes the password. */
    val password: String? = null,
    val expiresAt: Instant? = null,
    val neverExpires: Boolean = false,
    val allowDownload: Boolean? = null,
)

/** Where a link or a tapped notification leads. */
sealed interface DriveRoute {
    data class File(val id: String) : DriveRoute
    data class Folder(val id: String) : DriveRoute

    /** A page of the web platform (a Weld document), by its path. */
    data class Web(val path: String) : DriveRoute
    data object Shared : DriveRoute
}

/** A file on the phone, ready to upload. */
data class LocalFile(val name: String, val mimeType: String, val size: Long, val file: java.io.File)

/** How an upload of one or more files goes. */
data class UploadProgress(val total: Int, val done: Int, val sent: Long, val bytes: Long) {
    val fraction: Float get() = if (bytes <= 0) 0f else (sent.toFloat() / bytes).coerceIn(0f, 1f)
}
