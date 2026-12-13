package com.blaisestephen.studentcentre

import android.app.DownloadManager
import android.content.Context
import android.database.Cursor
import android.net.Uri
import android.os.Environment
import java.io.File
import android.webkit.MimeTypeMap
import com.facebook.react.bridge.Arguments
import com.facebook.react.bridge.Promise
import com.facebook.react.bridge.ReactApplicationContext
import com.facebook.react.bridge.ReactContextBaseJavaModule
import com.facebook.react.bridge.ReactMethod

class NativeDownloadModule(
    private val context: ReactApplicationContext
) : ReactContextBaseJavaModule(context) {

    override fun getName(): String = "NativeDownload"

    private fun downloadManager(): DownloadManager {
        return context.getSystemService(Context.DOWNLOAD_SERVICE) as DownloadManager
    }

    private fun safeSegment(value: String): String {
        return value.trim()
            .replace(Regex("[\\\\/:*?\"<>|]"), "_")
            .replace(Regex("\\s+"), "_")
            .take(100)
            .ifBlank { "resource" }
    }

    @ReactMethod
    fun enqueueDownload(
        url: String,
        title: String,
        resourceId: String,
        userId: String,
        fileName: String,
        mimeType: String,
        promise: Promise
    ) {
        try {
            if (url.isBlank() || resourceId.isBlank() || userId.isBlank()) {
                promise.reject("INVALID_DOWNLOAD", "Download information is incomplete.")
                return
            }

            val uri = Uri.parse(url)
            if (uri.scheme != "https" && uri.scheme != "http") {
                promise.reject("INVALID_URL", "The download URL is not valid.")
                return
            }

            val safeFileName =
                "${safeSegment(userId)}_${safeSegment(resourceId)}_${safeSegment(fileName)}"

            val request = DownloadManager.Request(uri)
                .setTitle("Downloading $title")
                .setDescription("Downloading...")
                .setNotificationVisibility(
                    DownloadManager.Request.VISIBILITY_VISIBLE
                )
                .setAllowedOverMetered(true)
                .setAllowedOverRoaming(false)
                .setDestinationInExternalFilesDir(
                    context,
                    Environment.DIRECTORY_DOWNLOADS,
                    safeFileName
                )

            if (mimeType.isNotBlank()) {
                request.setMimeType(mimeType)
            } else {
                val extension = safeFileName.substringAfterLast('.', "")
                val guessed = MimeTypeMap.getSingleton()
                    .getMimeTypeFromExtension(extension)
                if (!guessed.isNullOrBlank()) request.setMimeType(guessed)
            }

            val downloadId = downloadManager().enqueue(request)

            context.getSharedPreferences(
                "students_centre_downloads",
                Context.MODE_PRIVATE
            ).edit()
                .putString("download_$downloadId", resourceId)
                .putString("title_$downloadId", title)
                .putString("user_$downloadId", userId)
                .apply()

            promise.resolve(downloadId.toDouble())
        } catch (error: Exception) {
            promise.reject("DOWNLOAD_ENQUEUE_FAILED", error.message, error)
        }
    }

    @ReactMethod
    fun getDownloadStatus(downloadId: Double, promise: Promise) {
        var cursor: Cursor? = null
        try {
            val query = DownloadManager.Query().setFilterById(downloadId.toLong())
            cursor = downloadManager().query(query)

            if (cursor == null || !cursor.moveToFirst()) {
                promise.resolve(null)
                return
            }

            val result = Arguments.createMap()

            fun intColumn(name: String): Int {
                val index = cursor!!.getColumnIndex(name)
                return if (index >= 0) cursor!!.getInt(index) else 0
            }

            fun longColumn(name: String): Long {
                val index = cursor!!.getColumnIndex(name)
                return if (index >= 0) cursor!!.getLong(index) else 0L
            }

            fun stringColumn(name: String): String? {
                val index = cursor!!.getColumnIndex(name)
                return if (index >= 0 && !cursor!!.isNull(index)) {
                    cursor!!.getString(index)
                } else null
            }

            val status = intColumn(DownloadManager.COLUMN_STATUS)
            val statusName = when (status) {
                DownloadManager.STATUS_PENDING -> "pending"
                DownloadManager.STATUS_RUNNING -> "running"
                DownloadManager.STATUS_PAUSED -> "paused"
                DownloadManager.STATUS_SUCCESSFUL -> "successful"
                DownloadManager.STATUS_FAILED -> "failed"
                else -> "unknown"
            }

            result.putString("status", statusName)
            result.putInt("statusCode", status)
            result.putLong(
                "bytesDownloaded",
                longColumn(DownloadManager.COLUMN_BYTES_DOWNLOADED_SO_FAR)
            )
            result.putLong(
                "totalBytes",
                longColumn(DownloadManager.COLUMN_TOTAL_SIZE_BYTES)
            )
            result.putInt("reason", intColumn(DownloadManager.COLUMN_REASON))
            result.putString("localUri", stringColumn(DownloadManager.COLUMN_LOCAL_URI))
            result.putString("title", stringColumn(DownloadManager.COLUMN_TITLE))
            promise.resolve(result)
        } catch (error: Exception) {
            promise.reject("DOWNLOAD_STATUS_FAILED", error.message, error)
        } finally {
            cursor?.close()
        }
    }

    @ReactMethod
    fun deleteLegacyFile(
        userId: String,
        resourceId: String,
        fileName: String,
        promise: Promise
    ) {
        try {
            if (userId.isBlank() || resourceId.isBlank() || fileName.isBlank()) {
                promise.reject("INVALID_LEGACY_DOWNLOAD", "Download information is incomplete.")
                return
            }

            val downloadDirectory =
                context.getExternalFilesDir(Environment.DIRECTORY_DOWNLOADS)
                    ?: throw IllegalStateException("App download directory is unavailable.")

            val expectedPrefix =
                "${safeSegment(userId)}_${safeSegment(resourceId)}_"
            val expectedFileName = expectedPrefix + safeSegment(fileName)

            val directory = downloadDirectory.canonicalFile
            val target = File(directory, expectedFileName).canonicalFile

            if (target.parentFile != directory) {
                promise.reject("INVALID_LEGACY_DOWNLOAD", "Invalid download path.")
                return
            }

            if (!target.exists()) {
                promise.resolve(true)
                return
            }

            if (!target.isFile) {
                promise.reject("INVALID_LEGACY_DOWNLOAD", "The download is not a regular file.")
                return
            }

            promise.resolve(target.delete())
        } catch (error: Exception) {
            promise.reject("LEGACY_DOWNLOAD_DELETE_FAILED", error.message, error)
        }
    }

    @ReactMethod
    fun removeDownload(downloadId: Double, promise: Promise) {
        try {
            downloadManager().remove(downloadId.toLong())
            promise.resolve(true)
        } catch (error: Exception) {
            promise.reject("DOWNLOAD_REMOVE_FAILED", error.message, error)
        }
    }
}
