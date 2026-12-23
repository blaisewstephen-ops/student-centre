package com.blaisestephen.studentcentre

import android.annotation.SuppressLint
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.content.Context
import android.content.Intent
import android.graphics.Bitmap
import android.graphics.BitmapFactory
import android.graphics.BitmapShader
import android.graphics.Canvas
import android.graphics.Paint
import android.graphics.Shader
import android.net.Uri
import android.os.Build
import android.widget.RemoteViews
import androidx.core.app.NotificationCompat
import androidx.core.app.NotificationManagerCompat
import java.net.HttpURLConnection
import java.net.URL
import kotlin.math.min

object IncomingCallNotifier {
    private const val CHANNEL_ID = "sc_call_ring_v2"
    private const val PRIMARY = 0xFF129A51.toInt()
    private const val SCHEME = "studentscentre"
    private val active: MutableSet<String> = java.util.Collections.synchronizedSet(HashSet<String>())

    private fun notificationId(callId: String) = 7000 + (callId.hashCode() and 0xFFFF)

    private fun ensureChannel(ctx: Context) {
        if (Build.VERSION.SDK_INT < 26) return
        val nm = ctx.getSystemService(Context.NOTIFICATION_SERVICE) as NotificationManager
        val channel = NotificationChannel(CHANNEL_ID, "Incoming calls", NotificationManager.IMPORTANCE_HIGH).apply {
            description = "Rings when someone calls you on Student Centre"
            setSound(null, null) // the ringtone is played by CallRinger
            enableVibration(true)
            vibrationPattern = longArrayOf(0, 600, 400, 600)
            lockscreenVisibility = android.app.Notification.VISIBILITY_PUBLIC
            setShowBadge(false)
        }
        nm.createNotificationChannel(channel)
    }

    fun show(
        ctx: Context,
        callId: String,
        callerName: String,
        isVideo: Boolean,
        avatarUrl: String?,
        token: String?,
        declineUrl: String?,
        declineMethod: String?,
        updateOnly: Boolean
    ) {
        val app = ctx.applicationContext
        if (updateOnly && !active.contains(callId)) return
        val first = active.add(callId)
        ensureChannel(app)
        if (first) CallRinger.start(app)

        if (avatarUrl.isNullOrEmpty()) {
            post(app, callId, callerName, isVideo, letterAvatar(callerName), token, declineUrl, declineMethod, first)
        } else {
            Thread {
                val photo = fetchAvatar(avatarUrl, token)
                post(
                    app, callId, callerName, isVideo,
                    photo ?: letterAvatar(callerName),
                    token, declineUrl, declineMethod, first
                )
            }.start()
        }
    }

    fun cancel(ctx: Context, callId: String) {
        val app = ctx.applicationContext
        active.remove(callId)
        NotificationManagerCompat.from(app).cancel(notificationId(callId))
        if (active.isEmpty()) CallRinger.stop(app)
    }

    @SuppressLint("MissingPermission")
    private fun post(
        app: Context,
        callId: String,
        callerName: String,
        isVideo: Boolean,
        avatar: Bitmap,
        token: String?,
        declineUrl: String?,
        declineMethod: String?,
        first: Boolean
    ) {
        if (!active.contains(callId)) return
        val res = app.resources
        fun idOf(name: String) = res.getIdentifier(name, "id", app.packageName)

        val views = RemoteViews(app.packageName, res.getIdentifier("notification_incoming_call", "layout", app.packageName))
        views.setTextViewText(idOf("sc_call_name"), callerName)
        views.setImageViewBitmap(idOf("sc_call_avatar"), avatar)

        val notifId = notificationId(callId)

        fun viewIntent(action: String, request: Int): PendingIntent {
            val intent = Intent(
                Intent.ACTION_VIEW,
                Uri.parse("$SCHEME://incoming-call?callId=$callId&action=$action")
            ).apply {
                setPackage(app.packageName)
                addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_CLEAR_TOP or Intent.FLAG_ACTIVITY_SINGLE_TOP)
            }
            return PendingIntent.getActivity(
                app, notifId * 4 + request, intent,
                PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
            )
        }

        val openIntent = viewIntent("open", 0)
        val acceptIntent = viewIntent("accept", 1)

        val declineBroadcast = Intent(app, IncomingCallDeclineReceiver::class.java).apply {
            putExtra("callId", callId)
            putExtra("token", token ?: "")
            putExtra("declineUrl", declineUrl ?: "")
            putExtra("declineMethod", declineMethod ?: "POST")
        }
        val declineIntent = PendingIntent.getBroadcast(
            app, notifId * 4 + 2, declineBroadcast,
            PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
        )

        views.setOnClickPendingIntent(idOf("sc_call_accept"), acceptIntent)
        views.setOnClickPendingIntent(idOf("sc_call_decline"), declineIntent)

        val smallIconRes = res.getIdentifier("notification_icon", "drawable", app.packageName)
            .takeIf { it != 0 } ?: app.applicationInfo.icon

        val notification = NotificationCompat.Builder(app, CHANNEL_ID)
            .setSmallIcon(smallIconRes)
            .setColor(PRIMARY)
            .setSubText(if (isVideo) "Incoming video call" else "Incoming call")
            .setCategory(NotificationCompat.CATEGORY_CALL)
            .setPriority(NotificationCompat.PRIORITY_MAX)
            .setVisibility(NotificationCompat.VISIBILITY_PUBLIC)
            .setOngoing(true)
            .setAutoCancel(false)
            .setOnlyAlertOnce(!first)
            .setTimeoutAfter(45_000L)
            .setStyle(NotificationCompat.DecoratedCustomViewStyle())
            .setCustomContentView(views)
            .setCustomHeadsUpContentView(views)
            .setCustomBigContentView(views)
            .setContentIntent(openIntent)
            .setFullScreenIntent(openIntent, true)
            .build()

        try {
            NotificationManagerCompat.from(app).notify(notifId, notification)
        } catch (_: Exception) {
        }
    }

    internal fun fetchAvatar(url: String, token: String?): Bitmap? {
        return try {
            val conn = URL(url).openConnection() as HttpURLConnection
            conn.connectTimeout = 8000
            conn.readTimeout = 8000
            if (!token.isNullOrEmpty()) conn.setRequestProperty("Authorization", "Bearer $token")
            conn.inputStream.use { stream ->
                val raw = BitmapFactory.decodeStream(stream) ?: return null
                circle(raw)
            }
        } catch (_: Exception) {
            null
        }
    }

    private fun circle(src: Bitmap, size: Int = 128): Bitmap {
        val d = min(src.width, src.height)
        val square = Bitmap.createBitmap(src, (src.width - d) / 2, (src.height - d) / 2, d, d)
        val scaled = Bitmap.createScaledBitmap(square, size, size, true)
        val out = Bitmap.createBitmap(size, size, Bitmap.Config.ARGB_8888)
        val paint = Paint(Paint.ANTI_ALIAS_FLAG)
        paint.shader = BitmapShader(scaled, Shader.TileMode.CLAMP, Shader.TileMode.CLAMP)
        Canvas(out).drawCircle(size / 2f, size / 2f, size / 2f, paint)
        return out
    }

    internal fun letterAvatar(name: String, size: Int = 128): Bitmap {
        val out = Bitmap.createBitmap(size, size, Bitmap.Config.ARGB_8888)
        val canvas = Canvas(out)
        val bg = Paint(Paint.ANTI_ALIAS_FLAG).apply { color = PRIMARY }
        canvas.drawCircle(size / 2f, size / 2f, size / 2f, bg)
        val text = Paint(Paint.ANTI_ALIAS_FLAG).apply {
            color = 0xFFFFFFFF.toInt()
            textSize = size * 0.5f
            isFakeBoldText = true
            textAlign = Paint.Align.CENTER
        }
        val letter = name.trim().firstOrNull()?.uppercaseChar()?.toString() ?: "S"
        val fm = text.fontMetrics
        canvas.drawText(letter, size / 2f, size / 2f - (fm.ascent + fm.descent) / 2f, text)
        return out
    }
}
