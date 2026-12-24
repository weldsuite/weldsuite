package com.weldsuite.welddrive

import android.content.Context
import android.net.Uri
import android.provider.OpenableColumns
import android.webkit.MimeTypeMap
import androidx.core.content.FileProvider
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.sync.Semaphore
import kotlinx.coroutines.sync.withPermit
import kotlinx.coroutines.withContext
import java.io.File
import java.io.IOException
import java.util.UUID

/** What became of a file the person picked. */
sealed interface PickResult {
    data class Ready(val file: LocalFile) : PickResult
    data class TooLarge(val name: String) : PickResult
    data class Failed(val name: String) : PickResult
}

/** Copies picked files into the app, makes room for camera photos, and hands files to other apps. */
object DeviceFiles {
    /**
     * A copy of what [uri] points at: the upload may outlive the permission
     * to read it, and the server wants the exact length up front.
     */
    suspend fun copy(context: Context, uri: Uri, fallbackName: String): PickResult = withContext(Dispatchers.IO) {
        val resolver = context.contentResolver
        var name = fallbackName
        var known: Long? = null
        runCatching {
            resolver.query(uri, arrayOf(OpenableColumns.DISPLAY_NAME, OpenableColumns.SIZE), null, null, null)?.use { cursor ->
                if (cursor.moveToFirst()) {
                    val nameIndex = cursor.getColumnIndex(OpenableColumns.DISPLAY_NAME)
                    val sizeIndex = cursor.getColumnIndex(OpenableColumns.SIZE)
                    if (nameIndex >= 0) cursor.getString(nameIndex)?.takeIf { it.isNotBlank() }?.let { name = it }
                    if (sizeIndex >= 0 && !cursor.isNull(sizeIndex)) known = cursor.getLong(sizeIndex)
                }
            }
        }
        if ((known ?: 0) > DriveLogic.MAX_UPLOAD_BYTES) return@withContext PickResult.TooLarge(name)
        val target = File(File(context.cacheDir, "uploads").apply { mkdirs() }, UUID.randomUUID().toString())
        try {
            val size = resolver.openInputStream(uri)?.use { input ->
                target.outputStream().use { output -> input.copyUpTo(output, DriveLogic.MAX_UPLOAD_BYTES) }
            } ?: return@withContext PickResult.Failed(name)
            if (size > DriveLogic.MAX_UPLOAD_BYTES) {
                target.delete()
                return@withContext PickResult.TooLarge(name)
            }
            PickResult.Ready(LocalFile(name, resolver.getType(uri) ?: mimeTypeOf(name), size, target))
        } catch (_: IOException) {
            target.delete()
            PickResult.Failed(name)
        } catch (_: SecurityException) {
            target.delete()
            PickResult.Failed(name)
        }
    }

    /** Copies at most one byte more than [limit], which tells a file is too large. */
    private fun java.io.InputStream.copyUpTo(output: java.io.OutputStream, limit: Long): Long {
        val chunk = ByteArray(64 * 1024)
        var total = 0L
        while (total <= limit) {
            val read = read(chunk)
            if (read < 0) break
            output.write(chunk, 0, read)
            total += read
        }
        return total
    }

    fun mimeTypeOf(name: String): String =
        MimeTypeMap.getSingleton().getMimeTypeFromExtension(DriveLogic.extension(name)) ?: "application/octet-stream"

    /** A new file for the camera to write a photo to. */
    fun cameraFile(context: Context): File =
        File(File(context.cacheDir, "camera").apply { mkdirs() }, "photo-${System.currentTimeMillis()}.jpg")

    /** [file] as an address another app may read or write (the app's FileProvider). */
    fun uriFor(context: Context, file: File): Uri =
        FileProvider.getUriForFile(context, "${context.packageName}.files", file)

    /** Copies [file] to where the person chose to keep it. */
    suspend fun save(context: Context, file: File, target: Uri): Boolean = withContext(Dispatchers.IO) {
        runCatching {
            context.contentResolver.openOutputStream(target)?.use { output -> file.inputStream().use { it.copyTo(output) } } != null
        }.getOrDefault(false)
    }
}

/**
 * Opened files, kept in the app's cache so a preview or thumbnail doesn't
 * download twice. Emptied at a change of person or workspace.
 */
class FileCache(context: Context, private val repository: DriveRepository) {
    private val root = File(context.applicationContext.cacheDir, "files")
    private val uploads = File(context.applicationContext.cacheDir, "uploads")
    private val camera = File(context.applicationContext.cacheDir, "camera")
    private val marker = File(context.applicationContext.cacheDir, "files-owner")

    /** Thumbnails wait for each other, a preview doesn't. */
    private val thumbnails = Semaphore(4)

    suspend fun thumbnail(file: DriveFile): File = cached(file) ?: thumbnails.withPermit { get(file) }

    /** The file's bytes on this phone, downloaded when they aren't here yet. */
    suspend fun get(file: DriveFile, onProgress: (Float) -> Unit = {}): File {
        cached(file)?.let { return it }
        val body = repository.content(file.id)
        return withContext(Dispatchers.IO) {
            val target = location(file)
            target.parentFile?.mkdirs()
            // Under a name of its own until it is whole: two screens may ask for it at once.
            val partial = File(target.parentFile, "${UUID.randomUUID()}.part")
            try {
                body.use { source ->
                    val total = source.contentLength().takeIf { it > 0 } ?: file.size ?: 0
                    partial.outputStream().use { output ->
                        val input = source.byteStream()
                        val chunk = ByteArray(64 * 1024)
                        var written = 0L
                        while (true) {
                            val read = input.read(chunk)
                            if (read < 0) break
                            output.write(chunk, 0, read)
                            written += read
                            if (total > 0) onProgress((written.toFloat() / total).coerceIn(0f, 1f))
                        }
                    }
                }
                if (!partial.renameTo(target)) throw IOException("Couldn't keep the file")
                trim()
                target
            } catch (exception: IOException) {
                partial.delete()
                throw org.weldsuite.core.api.ApiException(status = null, code = null, message = exception.message, cause = exception)
            }
        }
    }

    private suspend fun cached(file: DriveFile): File? = withContext(Dispatchers.IO) {
        location(file).takeIf { it.isFile }?.also { it.setLastModified(System.currentTimeMillis()) }
    }

    /** A folder per version of the file, so a changed file is downloaded again, under its own name. */
    private fun location(file: DriveFile): File {
        val version = (file.updatedAt ?: file.createdAt)?.toEpochMilli() ?: 0
        return File(File(root, "${file.id}-$version"), DriveLogic.diskName(file.name))
    }

    /** Keeps the newest files up to [MAX_BYTES]. */
    private fun trim() {
        val files = root.walkBottomUp().filter { it.isFile && it.extension != "part" }.sortedByDescending { it.lastModified() }.toList()
        var total = 0L
        files.forEach { file ->
            total += file.length()
            if (total > MAX_BYTES) file.parentFile?.deleteRecursively()
        }
    }

    /** Makes the cache [owner]'s (a person in a workspace): another one's files go first. */
    suspend fun claim(owner: String) = withContext(Dispatchers.IO) {
        if (runCatching { marker.readText() }.getOrNull() == owner) return@withContext
        clear()
        runCatching { marker.writeText(owner) }
        Unit
    }

    suspend fun clear() = withContext(Dispatchers.IO) {
        listOf(root, uploads, camera, marker).forEach { it.deleteRecursively() }
    }

    private companion object {
        const val MAX_BYTES = 300L * 1024 * 1024
    }
}
