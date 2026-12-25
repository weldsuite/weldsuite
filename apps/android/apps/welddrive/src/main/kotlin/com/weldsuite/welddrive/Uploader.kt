package com.weldsuite.welddrive

import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.runInterruptible
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.withLock
import kotlinx.serialization.Serializable
import okhttp3.MediaType
import okhttp3.MediaType.Companion.toMediaTypeOrNull
import okhttp3.OkHttpClient
import okhttp3.Request
import okhttp3.RequestBody
import okio.BufferedSink
import org.weldsuite.core.AppEnvironment
import org.weldsuite.core.api.ApiException
import org.weldsuite.core.api.apiCall
import retrofit2.Response
import retrofit2.http.Body
import retrofit2.http.POST
import java.io.File
import java.io.IOException
import java.util.concurrent.TimeUnit

@Serializable
internal data class UploadUrlInput(val fileName: String, val contentType: String, val fileSize: Long, val folder: String)

@Serializable
internal data class UploadUrlAnswer(val uploadUrl: String, val uploadToken: String, val fileKey: String)

@Serializable
internal data class ConfirmUploadInput(val uploadToken: String, val fileKey: String)

@Serializable
internal data class ConfirmUploadAnswer(val file: StoredFile)

/** What the upload broker stored. */
@Serializable
data class StoredFile(val fileKey: String, val url: String? = null)

/** The upload broker (`/api/storage`), whose steps `welddrive.yaml` only names: the bytes between them aren't JSON. */
internal interface UploadApi {
    @POST("api/storage/generate-upload-url")
    suspend fun start(@Body input: UploadUrlInput): Response<UploadUrlAnswer>

    @POST("api/storage/confirm-upload")
    suspend fun confirm(@Body input: ConfirmUploadInput): Response<ConfirmUploadAnswer>
}

/** What came of an upload of several files. */
data class UploadResult(val uploaded: Int, val failed: List<String>)

/** Uploads files to Drive one after another, and says how far it is. */
class Uploader(private val env: AppEnvironment, private val repository: DriveRepository) {
    private val progressFlow = MutableStateFlow<UploadProgress?>(null)

    /** Null while nothing uploads. */
    val progress: StateFlow<UploadProgress?> = progressFlow.asStateFlow()
    private val lock = Mutex()

    private val http: OkHttpClient by lazy {
        env.http.newBuilder().writeTimeout(60, TimeUnit.SECONDS).readTimeout(60, TimeUnit.SECONDS).build()
    }

    /** Uploads [files] into a folder (null: My Drive); a file that fails doesn't stop the rest. */
    suspend fun upload(files: List<LocalFile>, folderId: String?): UploadResult {
        if (files.isEmpty()) return UploadResult(0, emptyList())
        val bytes = files.sumOf { it.size }
        val workspace = env.session?.activeWorkspaceId
        progressFlow.update { current ->
            current?.let { it.copy(total = it.total + files.size, bytes = it.bytes + bytes) } ?: UploadProgress(files.size, 0, 0, bytes)
        }
        val failed = mutableListOf<String>()
        lock.withLock {
            files.forEach { file ->
                val before = progressFlow.value?.sent ?: 0
                try {
                    requireWorkspace(workspace)
                    val stored = store(file) { sent -> progressFlow.update { it?.copy(sent = before + sent) } }
                    requireWorkspace(workspace)
                    repository.addUploaded(file, stored, folderId)
                } catch (exception: CancellationException) {
                    progressFlow.value = null
                    throw exception
                } catch (_: ApiException) {
                    failed += file.name
                } finally {
                    file.file.delete()
                }
                progressFlow.update { current ->
                    val next = current?.copy(done = current.done + 1, sent = before + file.size)
                    next?.takeIf { it.done < it.total }
                }
            }
        }
        return UploadResult(files.size - failed.size, failed)
    }

    /** Every call goes to the active workspace: after a switch, the rest must not end up in another one. */
    private fun requireWorkspace(id: String?) {
        if (env.session?.activeWorkspaceId != id) throw ApiException(status = null, code = null, message = "Another workspace is active")
    }

    private suspend fun store(file: LocalFile, onSent: (Long) -> Unit): StoredFile {
        val api = env.api.create<UploadApi>()
        val start = apiCall { api.start(UploadUrlInput(file.name, file.mimeType, file.size, folder = "drive")) }
        // The address carries its own token: the session's isn't sent along.
        val request = Request.Builder().url(start.uploadUrl).put(FileBody(file.file, file.size, file.mimeType.toMediaTypeOrNull(), onSent)).build()
        try {
            runInterruptible(Dispatchers.IO) {
                http.newCall(request).execute().use { response ->
                    if (!response.isSuccessful) throw ApiException(response.code, null, "Upload refused")
                }
            }
        } catch (exception: IOException) {
            throw ApiException(status = null, code = null, message = exception.message, cause = exception)
        }
        return apiCall { api.confirm(ConfirmUploadInput(start.uploadToken, start.fileKey)) }.file
    }
}

/** A file as a request body of exactly its length, telling how much is sent. */
private class FileBody(
    private val file: File,
    private val size: Long,
    private val type: MediaType?,
    private val onSent: (Long) -> Unit,
) : RequestBody() {
    override fun contentType(): MediaType? = type

    override fun contentLength(): Long = size

    override fun writeTo(sink: BufferedSink) {
        file.inputStream().use { input ->
            val chunk = ByteArray(64 * 1024)
            var sent = 0L
            while (true) {
                val read = input.read(chunk)
                if (read < 0) break
                sink.write(chunk, 0, read)
                sent += read
                onSent(sent)
            }
        }
    }
}
