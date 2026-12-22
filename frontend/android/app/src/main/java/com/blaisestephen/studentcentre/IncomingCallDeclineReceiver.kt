package com.blaisestephen.studentcentre

import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import java.net.HttpURLConnection
import java.net.URL

/** Handles the Decline pill: stops the ring and tells the server, without opening the app. */
class IncomingCallDeclineReceiver : BroadcastReceiver() {
    override fun onReceive(context: Context, intent: Intent) {
        val callId = intent.getStringExtra("callId") ?: return
        IncomingCallNotifier.cancel(context, callId)

        val url = intent.getStringExtra("declineUrl")
        val token = intent.getStringExtra("token")
        val method = intent.getStringExtra("declineMethod") ?: "POST"
        if (url.isNullOrEmpty() || token.isNullOrEmpty()) return

        val pending = goAsync()
        Thread {
            try {
                val conn = URL(url).openConnection() as HttpURLConnection
                conn.requestMethod = method
                conn.connectTimeout = 8000
                conn.readTimeout = 8000
                conn.setRequestProperty("Authorization", "Bearer $token")
                conn.setRequestProperty("Content-Type", "application/json")
                conn.doOutput = true
                conn.outputStream.use { it.write("{}".toByteArray()) }
                conn.responseCode
                conn.disconnect()
            } catch (_: Exception) {
            } finally {
                pending.finish()
            }
        }.start()
    }
}
