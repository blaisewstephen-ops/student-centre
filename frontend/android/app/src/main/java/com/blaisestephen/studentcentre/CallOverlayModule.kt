package com.blaisestephen.studentcentre

import android.content.Intent
import android.net.Uri
import android.provider.Settings
import androidx.core.content.ContextCompat
import com.facebook.react.bridge.Promise
import com.facebook.react.bridge.ReactApplicationContext
import com.facebook.react.bridge.ReactContextBaseJavaModule
import com.facebook.react.bridge.ReactMethod
import com.facebook.react.bridge.ReadableMap

class CallOverlayModule(private val rc: ReactApplicationContext) : ReactContextBaseJavaModule(rc) {
    init {
        CallOverlayManager.reactContext = rc
    }

    override fun getName() = "CallOverlay"

    @ReactMethod
    fun hasPermission(promise: Promise) {
        promise.resolve(Settings.canDrawOverlays(rc))
    }

    @ReactMethod
    fun requestPermission() {
        val intent = Intent(Settings.ACTION_MANAGE_OVERLAY_PERMISSION, Uri.parse("package:${rc.packageName}"))
            .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
        try { rc.startActivity(intent) } catch (_: Exception) {}
    }

    @ReactMethod
    fun show(p: ReadableMap) {
        fun str(key: String): String? = if (p.hasKey(key) && !p.isNull(key)) p.getString(key) else null
        val callId = str("callId") ?: return
        CallOverlayManager.show(
            rc, callId,
            str("name") ?: "Student Centre",
            str("mode") ?: "ringing",
            str("avatarUrl"),
            str("token")
        )
    }

    @ReactMethod
    fun setMode(mode: String) {
        CallOverlayManager.setMode(mode)
    }

    @ReactMethod
    fun setLevel(level: Double) {
        CallOverlayManager.setLevel(level.toFloat())
    }

    @ReactMethod
    fun hide() {
        CallOverlayManager.hide()
    }

    @ReactMethod
    fun startKeepAlive(name: String, promise: Promise) {
        try {
            val intent = Intent(rc, CallKeepAliveService::class.java).putExtra("name", name)
            ContextCompat.startForegroundService(rc, intent)
            promise.resolve(true)
        } catch (_: Exception) {
            promise.resolve(false)
        }
    }

    @ReactMethod
    fun stopKeepAlive() {
        try { rc.stopService(Intent(rc, CallKeepAliveService::class.java)) } catch (_: Exception) {}
    }
}
