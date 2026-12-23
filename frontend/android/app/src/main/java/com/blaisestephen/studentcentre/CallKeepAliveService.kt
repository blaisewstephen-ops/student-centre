package com.blaisestephen.studentcentre

import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.app.Service
import android.content.Context
import android.content.Intent
import android.content.pm.ServiceInfo
import android.net.Uri
import android.os.Build
import android.os.IBinder
import androidx.core.app.NotificationCompat

/** Keeps the process (and the call audio) alive while the app is in the background. */
class CallKeepAliveService : Service() {
    override fun onBind(intent: Intent?): IBinder? = null

    override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
        val name = intent?.getStringExtra("name") ?: "someone"

        if (Build.VERSION.SDK_INT >= 26) {
            val nm = getSystemService(Context.NOTIFICATION_SERVICE) as NotificationManager
            nm.createNotificationChannel(
                NotificationChannel("sc_call_keepalive_v1", "Call in progress", NotificationManager.IMPORTANCE_LOW)
            )
        }

        val open = PendingIntent.getActivity(
            this, 0,
            Intent(Intent.ACTION_VIEW, Uri.parse("studentscentre://incoming-call?callId=0&action=open")).apply {
                setPackage(packageName)
                addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_SINGLE_TOP)
            },
            PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
        )

        val smallIcon = resources.getIdentifier("notification_icon", "drawable", packageName)
            .takeIf { it != 0 } ?: applicationInfo.icon

        val notification: Notification = NotificationCompat.Builder(this, "sc_call_keepalive_v1")
            .setSmallIcon(smallIcon)
            .setColor(0xFF129A51.toInt())
            .setContentTitle("Student Centre")
            .setContentText("Call in progress with $name")
            .setCategory(NotificationCompat.CATEGORY_CALL)
            .setOngoing(true)
            .setPriority(NotificationCompat.PRIORITY_LOW)
            .setContentIntent(open)
            .build()

        try {
            if (Build.VERSION.SDK_INT >= 29) {
                startForeground(7777, notification, ServiceInfo.FOREGROUND_SERVICE_TYPE_MICROPHONE)
            } else {
                startForeground(7777, notification)
            }
        } catch (_: Exception) {
            // Microphone access not granted yet or the system refused: stop quietly.
            stopSelf()
        }
        return START_NOT_STICKY
    }
}
