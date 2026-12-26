package com.weldsuite.welddrive

import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.flow.Flow
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.map
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.withLock
import kotlinx.serialization.json.JsonNull
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.put
import okhttp3.ResponseBody
import org.weldsuite.api.welddrive.apis.DefaultApi
import org.weldsuite.api.welddrive.models.CreateFileInput
import org.weldsuite.api.welddrive.models.CreateFolderInput
import org.weldsuite.api.welddrive.models.FileRecord
import org.weldsuite.api.welddrive.models.Folder
import org.weldsuite.api.welddrive.models.FolderResponse
import org.weldsuite.api.welddrive.models.MoveResponse
import org.weldsuite.api.welddrive.models.PublicLink
import org.weldsuite.api.welddrive.models.SavedPublicLinkResponse
import org.weldsuite.api.welddrive.models.ShareInput
import org.weldsuite.api.welddrive.models.Sharing
import org.weldsuite.api.welddrive.models.UpdateFileInput
import org.weldsuite.api.welddrive.models.UpdateFolderInput
import org.weldsuite.core.AppEnvironment
import org.weldsuite.core.WeldDate
import org.weldsuite.core.api.apiCall
import org.weldsuite.core.api.apiCallNoContent
import retrofit2.Response
import retrofit2.http.Body
import retrofit2.http.GET
import retrofit2.http.PATCH
import retrofit2.http.POST
import retrofit2.http.PUT
import retrofit2.http.Path
import retrofit2.http.Streaming
import org.weldsuite.api.welddrive.models.DriveFile as ApiFile
import org.weldsuite.api.welddrive.models.Share as ApiShare

/**
 * What the OpenAPI contract can't describe, or the generated client can't
 * send (see `welddrive.yaml`): a file's bytes, and the bodies in which an
 * explicit `null` means something. Same client, same headers.
 */
internal interface DriveRawApi {
    @Streaming
    @GET("api/files/{id}/content")
    suspend fun content(@Path("id") id: String): Response<ResponseBody>

    @POST("api/files/{id}/move")
    suspend fun moveFile(@Path("id") id: String, @Body body: JsonObject): Response<MoveResponse>

    @PATCH("api/folders/{id}")
    suspend fun moveFolder(@Path("id") id: String, @Body body: JsonObject): Response<FolderResponse>

    @PUT("api/files/{id}/public-link")
    suspend fun savePublicLink(@Path("id") id: String, @Body body: JsonObject): Response<SavedPublicLinkResponse>
}

/**
 * WeldDrive's calls. The generated API types are mapped to the app's own
 * models here and nowhere else, so a rename in the generated code stays in
 * this file.
 */
class DriveRepository(private val env: AppEnvironment) {
    private val api: DefaultApi get() = env.api.create()
    private val raw: DriveRawApi get() = env.api.create()

    private val changesFlow = MutableStateFlow(0)

    /** Counts what this app changed, so every list on screen loads again. */
    val changes: StateFlow<Int> = changesFlow.asStateFlow()

    private val membersLock = Mutex()
    private val roster = MutableStateFlow<Pair<String, List<DrivePerson>>?>(null)

    /** The teammates known so far, by user id, without the person themselves: whose items a list shows. */
    val teammates: Flow<Map<String, DrivePerson>> = roster.map { known ->
        known?.second.orEmpty().filter { it.userId != env.session?.snapshot?.value?.person?.id }.associateBy { it.userId }
    }

    private fun changed() = changesFlow.update { it + 1 }

    // Lists

    suspend fun folders(): List<DriveFolder> = apiCall { api.listFolders(all = "true") }.data.map(::folder)

    /** What a list shows. */
    suspend fun load(source: DriveSource): Listing = when (source) {
        is DriveSource.Folder -> Listing(DriveLogic.foldersIn(folders(), source.id), files(folderId = source.id.orEmpty()))
        DriveSource.Recent -> Listing(files = page(sortBy = "updatedAt", page = 1).first.filter { DriveLogic.isRecent(it) })
        DriveSource.Starred -> Listing(files = files().filter { it.isStarred })
        DriveSource.Shared -> apiCall { api.listSharedWithMe() }.data.let { Listing(it.folders.map(::folder), it.files.map(::file)) }
        DriveSource.Trash -> apiCall { api.listTrash() }.data.let { Listing(it.folders.map(::folder), it.files.map(::record)) }
        is DriveSource.Search -> found(source.query.trim(), source.filter)
    }

    /** The folders and files with [text] in their name that the filter lets through, the last changed first. */
    private suspend fun found(text: String, filter: SearchFilter): Listing {
        val folders = if (filter is SearchFilter.Kind) emptyList() else folders().filter { DriveLogic.matches(it, text) }
        // The server filters by one type at a time; no type is every file.
        val files = (filter.types ?: listOf(null)).flatMap { page(search = text, type = it, sortBy = "updatedAt", page = 1).first }
        val listing = Listing(folders, files)
        return if (filter == SearchFilter.All) listing else DriveLogic.sorted(listing, SortBy.MODIFIED)
    }

    /** Every file, or every file of a folder (empty: outside every folder), page after page. */
    private suspend fun files(folderId: String? = null): List<DriveFile> {
        val files = LinkedHashMap<String, DriveFile>()
        for (number in 1..DriveLogic.MAX_PAGES) {
            val (items, hasMore) = page(folderId = folderId, sortBy = "createdAt", page = number)
            items.associateByTo(files) { it.id }
            if (!hasMore) break
        }
        return files.values.toList()
    }

    private suspend fun page(
        folderId: String? = null,
        search: String? = null,
        type: String? = null,
        sortBy: String,
        page: Int,
    ): Pair<List<DriveFile>, Boolean> {
        val result = apiCall {
            api.listFiles(
                folderId = folderId,
                search = search,
                type = type,
                sortBy = sortBy,
                sortOrder = "desc",
                page = page,
                pageSize = DriveLogic.PAGE_SIZE,
            )
        }
        return result.data.map(::file) to result.pagination.hasMore
    }

    suspend fun file(id: String): DriveFile = record(apiCall { api.getFile(id) }.data)

    suspend fun folder(id: String): DriveFolder = folder(apiCall { api.getFolder(id) }.data)

    // Changes

    suspend fun createFolder(name: String, parentId: String?): DriveFolder =
        folder(apiCall { api.createFolder(CreateFolderInput(name = name.trim(), parentId = parentId)) }.data).also { changed() }

    suspend fun rename(item: DriveItem, name: String) {
        when (item) {
            is DriveFile -> apiCall { api.updateFile(item.id, UpdateFileInput(fileName = name.trim())) }
            is DriveFolder -> apiCall { api.updateFolder(item.id, UpdateFolderInput(name = name.trim())) }
        }
        changed()
    }

    suspend fun describe(file: DriveFile, description: String) {
        apiCall { api.updateFile(file.id, UpdateFileInput(description = description)) }
        changed()
    }

    /** Whether it is starred now. */
    suspend fun toggleStar(file: DriveFile): Boolean =
        apiCall { api.starFile(file.id) }.data.isStarred.also { changed() }

    /** Into a folder, or My Drive (null). */
    suspend fun move(item: DriveItem, folderId: String?) {
        when (item) {
            is DriveFile -> apiCall { raw.moveFile(item.id, nullable("folderId", folderId)) }
            is DriveFolder -> apiCall { raw.moveFolder(item.id, nullable("parentId", folderId)) }
        }
        changed()
    }

    suspend fun trash(item: DriveItem) {
        when (item) {
            is DriveFile -> apiCall { api.deleteFile(item.id) }
            is DriveFolder -> apiCall { api.deleteFolder(item.id) }
        }
        changed()
    }

    suspend fun restore(item: DriveItem) {
        when (item) {
            is DriveFile -> apiCall { api.restoreFile(item.id) }
            is DriveFolder -> apiCall { api.restoreFolder(item.id) }
        }
        changed()
    }

    suspend fun purge(item: DriveItem) {
        when (item) {
            is DriveFile -> apiCall { api.purgeFile(item.id) }
            is DriveFolder -> apiCall { api.purgeFolder(item.id) }
        }
        changed()
    }

    suspend fun emptyTrash() {
        apiCall { api.emptyTrash() }
        changed()
    }

    /** Put an uploaded file (`file` of `confirm-upload`) in Drive. */
    suspend fun addUploaded(local: LocalFile, stored: StoredFile, folderId: String?) {
        apiCall {
            api.createFile(
                CreateFileInput(
                    fileName = local.name,
                    originalName = local.name,
                    mimeType = local.mimeType,
                    fileSize = local.size,
                    fileType = DriveLogic.kindOf(local.mimeType, local.name).value,
                    storagePath = stored.fileKey,
                    fileKey = stored.fileKey,
                    url = stored.url,
                    folderId = folderId,
                ),
            )
        }
        changed()
    }

    // Sharing

    suspend fun sharing(item: DriveItem): SharingInfo = sharing(
        when (item) {
            is DriveFile -> apiCall { api.getFileSharing(item.id) }
            is DriveFolder -> apiCall { api.getFolderSharing(item.id) }
        }.data,
    ) ?: throw org.weldsuite.core.api.ApiException(404, null, "No sharing")

    suspend fun share(item: DriveItem, userId: String, role: AccessRole, notify: Boolean = false, message: String? = null): SharingInfo? {
        val input = ShareInput(
            role = if (role == AccessRole.VIEWER) ShareInput.Role.VIEWER else ShareInput.Role.EDITOR,
            notify = notify,
            message = message?.trim()?.takeIf { it.isNotEmpty() },
        )
        val answer = when (item) {
            is DriveFile -> apiCall { api.shareFile(item.id, userId, input) }
            is DriveFolder -> apiCall { api.shareFolder(item.id, userId, input) }
        }
        changed()
        return sharing(answer.data)
    }

    /** Take someone's access away; null when the person themselves can no longer open it. */
    suspend fun unshare(item: DriveItem, userId: String): SharingInfo? {
        val answer = when (item) {
            is DriveFile -> apiCall { api.unshareFile(item.id, userId) }
            is DriveFolder -> apiCall { api.unshareFolder(item.id, userId) }
        }
        changed()
        return sharing(answer.data)
    }

    suspend fun setGeneralAccess(item: DriveItem, access: GeneralAccess) {
        when (item) {
            is DriveFile -> apiCall { api.updateFile(item.id, UpdateFileInput(generalAccess = access.value)) }
            is DriveFolder -> apiCall { api.updateFolder(item.id, UpdateFolderInput(generalAccess = access.value)) }
        }
        changed()
    }

    /** Active internal members; loaded once per person and workspace. */
    suspend fun members(): List<DrivePerson> = membersLock.withLock {
        val key = scopeKey()
        roster.value?.takeIf { it.first == key }?.let { return@withLock it.second }
        val members = mutableListOf<DrivePerson>()
        var cursor: String? = null
        do {
            val page = apiCall { api.listTeamMembers(memberType = "INTERNAL", status = "ACTIVE", cursor = cursor, limit = 100) }
            page.data.mapTo(members) { DrivePerson(it.userId, it.name, it.email, it.picture) }
            cursor = page.pagination.cursor.takeIf { page.pagination.hasMore }
        } while (cursor != null && members.size < 2_000)
        members.also { roster.value = key to it }
    }

    /** The team, for a list with a teammate's items in it. Without it the list just has no avatars. */
    suspend fun loadOwners(listing: Listing) {
        val me = env.session?.snapshot?.value?.person?.id
        if ((listing.folders + listing.files).none { it.ownerId != null && it.ownerId != me }) return
        try {
            members()
        } catch (exception: CancellationException) {
            throw exception
        } catch (_: Exception) {
        }
    }

    // The public link

    suspend fun publicLink(fileId: String): PublicLinkState = apiCall { api.getPublicLink(fileId) }.data.let { state ->
        PublicLinkState(state.allowed, state.linkable, state.configured, state.link?.let(::publicLink))
    }

    suspend fun savePublicLink(fileId: String, change: PublicLinkChange): PublicLinkInfo =
        publicLink(apiCall { raw.savePublicLink(fileId, publicLinkBody(change)) }.data)

    suspend fun deletePublicLink(fileId: String) = apiCallNoContent { api.deletePublicLink(fileId) }

    /** The bytes of a file, to be read and closed off the main thread. */
    suspend fun content(id: String): ResponseBody = apiCall { raw.content(id) }

    /** Another person or workspace: nothing of the last one is kept. */
    fun clear() {
        roster.value = null
    }

    private fun scopeKey(): String {
        val session = env.session?.snapshot?.value
        return "${session?.person?.id.orEmpty()}:${session?.activeWorkspaceId.orEmpty()}"
    }

    companion object {
        /** `{ "folderId": null }`: the generated client leaves a null out, and only a null means My Drive. */
        internal fun nullable(key: String, value: String?): JsonObject =
            JsonObject(mapOf(key to (value?.let(::JsonPrimitive) ?: JsonNull)))

        internal fun publicLinkBody(change: PublicLinkChange): JsonObject = buildJsonObject {
            change.password?.let { put("password", it) }
            when {
                change.neverExpires -> put("expiresAt", JsonNull)
                change.expiresAt != null -> put("expiresAt", WeldDate.timestampString(change.expiresAt))
            }
            change.allowDownload?.let { put("allowDownload", it) }
        }

        fun file(item: ApiFile): DriveFile = DriveFile(
            id = item.id,
            name = item.name,
            kind = FileKind.of(item.fileType),
            mimeType = item.mimeType,
            size = item.fileSize,
            source = item.source,
            navigateTo = item.navigateTo,
            isWeldDoc = item.isWeldDoc,
            entityType = item.entityType,
            folderId = item.folderId,
            isStarred = item.isStarred,
            description = item.description,
            uploadedById = item.uploadedById,
            access = item.effectiveAccess?.let(GeneralAccess::of),
            role = AccessRole.of(item.accessRole),
            createdAt = WeldDate.parse(item.createdAt),
            updatedAt = WeldDate.parse(item.updatedAt),
        )

        /** A file as it is stored: one file, or one in the trash. */
        fun record(item: FileRecord): DriveFile = DriveFile(
            id = item.id,
            name = item.fileName,
            kind = FileKind.of(item.fileType),
            mimeType = item.mimeType,
            size = item.fileSize,
            navigateTo = item.metadata?.let { DriveLogic.editorPath(it.weldsheetId, it.weldDocId, it.weldBoardId, it.weldPresentationId) },
            isWeldDoc = item.metadata?.welddoc == true,
            entityType = item.entityType,
            folderId = item.folderId,
            isStarred = item.isStarred,
            description = item.metadata?.description,
            uploadedById = item.uploadedById,
            access = item.effectiveAccess?.let(GeneralAccess::of),
            role = AccessRole.of(item.accessRole),
            createdAt = WeldDate.parse(item.createdAt),
            updatedAt = WeldDate.parse(item.updatedAt),
            deletedAt = WeldDate.parse(item.deletedAt),
        )

        fun folder(item: Folder): DriveFolder = DriveFolder(
            id = item.id,
            name = item.name,
            parentId = item.parentId,
            color = item.color,
            createdById = item.createdById,
            access = item.effectiveAccess?.let(GeneralAccess::of),
            role = AccessRole.of(item.accessRole),
            createdAt = WeldDate.parse(item.createdAt),
            updatedAt = WeldDate.parse(item.updatedAt),
            deletedAt = WeldDate.parse(item.deletedAt),
        )

        fun sharing(item: Sharing?): SharingInfo? = item?.let {
            SharingInfo(
                owner = it.owner?.let { owner -> DrivePerson(owner.userId, owner.name, owner.email, owner.picture) },
                general = GeneralAccess.of(it.generalAccess),
                effectiveGeneral = GeneralAccess.of(it.effectiveGeneralAccess),
                role = AccessRole.of(it.accessRole),
                shares = it.shares.map(::share),
                inherited = it.inherited.map(::share),
            )
        }

        private fun share(item: ApiShare) = ShareEntry(
            person = DrivePerson(item.userId, item.name, item.email, item.picture),
            role = AccessRole.of(item.role),
            folderName = item.folderName,
        )

        fun publicLink(item: PublicLink): PublicLinkInfo = PublicLinkInfo(
            token = item.token,
            hasPassword = item.hasPassword,
            allowDownload = item.allowDownload,
            expiresAt = WeldDate.parse(item.expiresAt),
            expired = item.expired,
            views = item.viewCount,
            downloads = item.downloadCount,
            lastViewedAt = WeldDate.parse(item.lastViewedAt),
        )
    }
}
