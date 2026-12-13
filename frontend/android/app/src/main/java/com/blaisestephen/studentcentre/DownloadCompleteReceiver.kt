package com.blaisestephen.studentcentre

import android.app.DownloadManager
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.net.Uri
import android.os.Build

class DownloadCompleteReceiver : BroadcastReceiver() {
    override fun onReceive(context: Context, intent: Intent) {
        if (intent.action != DownloadManager.ACTION_DOWNLOAD_COMPLETE) return

        val downloadId = intent.getLongExtra(
            DownloadManager.EXTRA_DOWNLOAD_ID,
            -1L
        )
        if (downloadId < 0L) return

        val preferences = context.getSharedPreferences(
            "students_centre_downloads",
            Context.MODE_PRIVATE
        )
        val resourceId = preferences.getString("download_$downloadId", null)
            ?: return
        val title = preferences.getString(
            "title_$downloadId",
            "Your resource"
        ) ?: "Your resource"
        val userId = preferences.getString("user_$downloadId", null)
            ?: return

        val query = DownloadManager.Query().setFilterById(downloadId)
        val cursor = (context.getSystemService(Context.DOWNLOAD_SERVICE) as DownloadManager)
            .query(query)

        val successful = try {
            cursor?.use {
                it.moveToFirst() &&
                    it.getInt(it.getColumnIndexOrThrow(DownloadManager.COLUMN_STATUS)) ==
                    DownloadManager.STATUS_SUCCESSFUL
            } ?: false
        } catch (_: Exception) {
            false
        }

        if (!successful) return

        val channelId = "downloads"
        val notificationManager =
            context.getSystemService(Context.NOTIFICATION_SERVICE) as NotificationManager

        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            notificationManager.createNotificationChannel(
                NotificationChannel(
                    channelId,
                    "Downloads",
                    NotificationManager.IMPORTANCE_DEFAULT
                )
            )
        }

        val openIntent = Intent(
            context,
            MainActivity::class.java
        ).apply {
            action = Intent.ACTION_VIEW
            data = Uri.parse("studentscentre://download/$resourceId")
                .buildUpon()
                .appendQueryParameter("accountId", userId)
                .build()
            flags = Intent.FLAG_ACTIVITY_CLEAR_TOP or Intent.FLAG_ACTIVITY_SINGLE_TOP
        }

        val pendingIntent = PendingIntent.getActivity(
            context,
            downloadId.toInt(),
            openIntent,
            PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
        )

        val builder = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            android.app.Notification.Builder(context, channelId)
        } else {
            android.app.Notification.Builder(context)
        }

        val notification = builder
            .setSmallIcon(R.drawable.ic_stat_download)
            .setContentTitle("Downloaded")
            .setContentText(title)
            .setStyle(
                android.app.Notification.BigTextStyle()
                    .bigText("$title is ready to open.")
            )
            .setContentIntent(pendingIntent)
            .setAutoCancel(true)
            .build()

        notificationManager.notify(downloadId.toInt(), notification)
        preferences.edit()
            .remove("download_$downloadId")
            .remove("title_$downloadId")
            .remove("user_$downloadId")
            .apply()
    }
}
