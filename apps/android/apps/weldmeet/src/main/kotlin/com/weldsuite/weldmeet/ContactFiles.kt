package com.weldsuite.weldmeet

import android.content.ActivityNotFoundException
import android.content.Context
import android.content.Intent
import android.webkit.MimeTypeMap
import androidx.core.content.FileProvider
import java.io.File
import java.io.IOException
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import okhttp3.Request
import org.weldsuite.core.AppEnvironment
import org.weldsuite.core.api.ApiException

/**
 * A contact's files, opened from the Files tab: downloaded into the app's
 * cache and handed to a viewer. The bytes aren't JSON, so they aren't in the
 * OpenAPI file. A file on this server is read with the session's headers (a
 * private one has no public URL); one elsewhere is fetched as it is.
 */
class ContactFiles(private val context: Context, private val env: AppEnvironment) {
    suspend fun download(file: PersonFile): File = withContext(Dispatchers.IO) {
        val link = file.url ?: throw ApiException(404, null, "The file has no address")
        val url = if (link.startsWith("/")) env.serverOrigin + link else link
        val builder = try {
            Request.Builder().url(url).get()
        } catch (error: IllegalArgumentException) {
            throw ApiException(0, null, error.message, error)
        }
        builder.header("Accept", "*/*")
        if (MeetLogic.isOnServer(url, env.serverOrigin)) {
            builder.header("X-Weld-App", env.app.code)
            env.session?.getToken()?.let { builder.header("Authorization", "Bearer $it") }
            env.session?.activeWorkspaceId?.let { builder.header("X-Weld-Workspace", it) }
        }
        try {
            env.http.newCall(builder.build()).execute().use { response ->
                if (!response.isSuccessful) throw ApiException(response.code, null, "Download failed")
                val body = response.body ?: throw ApiException(response.code, null, "Empty download")
                val folder = File(File(context.cacheDir, CACHE_FOLDER), MeetLogic.safeFileName(file.id)).apply { mkdirs() }
                File(folder, MeetLogic.safeFileName(file.name)).also { copy ->
                    copy.outputStream().use { out -> body.byteStream().copyTo(out) }
                }
            }
        } catch (error: IOException) {
            throw ApiException(null, null, error.message, error)
        }
    }

    /** Hands a downloaded file to a viewer. False when the phone has none for it. */
    fun open(copy: File, mimeType: String?): Boolean {
        val uri = FileProvider.getUriForFile(context, "${context.packageName}.files", copy)
        val type = mimeType ?: MimeTypeMap.getSingleton().getMimeTypeFromExtension(copy.extension.lowercase()) ?: "*/*"
        val view = Intent(Intent.ACTION_VIEW).setDataAndType(uri, type).addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION)
        return try {
            // From the application's context, which has no task of its own.
            context.startActivity(Intent.createChooser(view, copy.name).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK))
            true
        } catch (_: ActivityNotFoundException) {
            false
        }
    }

    private companion object {
        const val CACHE_FOLDER = "contact-files"
    }
}
