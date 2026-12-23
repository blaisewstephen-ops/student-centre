package com.blaisestephen.studentcentre

import android.animation.ValueAnimator
import android.content.Context
import android.content.Intent
import android.graphics.PixelFormat
import android.net.Uri
import android.os.Build
import android.os.Handler
import android.os.Looper
import android.provider.Settings
import android.view.Gravity
import android.view.MotionEvent
import android.view.ViewConfiguration
import android.view.WindowManager
import com.facebook.react.bridge.ReactApplicationContext
import com.facebook.react.modules.core.DeviceEventManagerModule
import kotlin.math.hypot

/** Owns the system-overlay window that shows the call bubble over other apps. */
object CallOverlayManager {
    @Volatile
    var reactContext: ReactApplicationContext? = null

    private val main = Handler(Looper.getMainLooper())
    private var bubble: CallBubbleView? = null
    private var zone: CloseZoneView? = null
    private var bubbleParams: WindowManager.LayoutParams? = null
    private var zoneParams: WindowManager.LayoutParams? = null
    private var currentCallId = ""
    private var currentAvatarUrl = ""

    @Suppress("DEPRECATION")
    private fun overlayType(): Int =
        if (Build.VERSION.SDK_INT >= 26) WindowManager.LayoutParams.TYPE_APPLICATION_OVERLAY
        else WindowManager.LayoutParams.TYPE_PHONE

    private fun windowManager(app: Context) = app.getSystemService(Context.WINDOW_SERVICE) as WindowManager

    fun show(ctx: Context, callId: String, name: String, mode: String, avatarUrl: String?, token: String?) {
        val app = ctx.applicationContext
        main.post {
            if (!Settings.canDrawOverlays(app)) return@post
            currentCallId = callId
            if (bubble == null) create(app)
            val view = bubble ?: return@post
            view.setName(name)
            view.setMode(mode)

            val url = avatarUrl ?: ""
            if (url.isNotEmpty() && url != currentAvatarUrl) {
                currentAvatarUrl = url
                Thread {
                    val bmp = IncomingCallNotifier.fetchAvatar(url, token)
                    if (bmp != null) main.post { bubble?.setAvatar(bmp) }
                }.start()
            }
        }
    }

    fun setMode(mode: String) {
        main.post { bubble?.setMode(mode) }
    }

    fun setLevel(level: Float) {
        main.post { bubble?.setLevel(level) }
    }

    fun hide() {
        main.post {
            val wm = bubble?.context?.let { windowManager(it) }
            try { bubble?.let { wm?.removeView(it) } } catch (_: Exception) {}
            try { zone?.let { wm?.removeView(it) } } catch (_: Exception) {}
            bubble = null
            zone = null
            bubbleParams = null
            zoneParams = null
            currentAvatarUrl = ""
        }
    }

    private fun create(app: Context) {
        val wm = windowManager(app)
        val d = app.resources.displayMetrics.density
        val screenW = app.resources.displayMetrics.widthPixels
        val screenH = app.resources.displayMetrics.heightPixels
        val size = (96 * d).toInt()

        val lp = WindowManager.LayoutParams(
            size, size, overlayType(),
            WindowManager.LayoutParams.FLAG_NOT_FOCUSABLE or
                WindowManager.LayoutParams.FLAG_NOT_TOUCH_MODAL or
                WindowManager.LayoutParams.FLAG_LAYOUT_IN_SCREEN,
            PixelFormat.TRANSLUCENT
        ).apply {
            gravity = Gravity.TOP or Gravity.START
            x = screenW - size - (8 * d).toInt()
            y = (screenH * 0.25f).toInt()
        }

        val view = CallBubbleView(app)
        val slop = ViewConfiguration.get(app).scaledTouchSlop
        var downX = 0f
        var downY = 0f
        var startX = 0
        var startY = 0
        var moved = false

        view.setOnTouchListener { _, e ->
            when (e.action) {
                MotionEvent.ACTION_DOWN -> {
                    downX = e.rawX; downY = e.rawY
                    startX = lp.x; startY = lp.y
                    moved = false
                    true
                }
                MotionEvent.ACTION_MOVE -> {
                    val dx = e.rawX - downX
                    val dy = e.rawY - downY
                    if (!moved && hypot(dx, dy) > slop) {
                        moved = true
                        showZone(app)
                    }
                    if (moved) {
                        lp.x = (startX + dx).toInt()
                        lp.y = (startY + dy).toInt().coerceIn(0, screenH - size)
                        try { wm.updateViewLayout(view, lp) } catch (_: Exception) {}
                        zone?.hot = isOverZone(app, lp, size)
                    }
                    true
                }
                MotionEvent.ACTION_UP -> {
                    if (!moved) {
                        openApp(app)
                    } else {
                        val over = isOverZone(app, lp, size)
                        hideZone(app)
                        if (over) closeCall() else snapToEdge(app, view, lp)
                    }
                    true
                }
                MotionEvent.ACTION_CANCEL -> {
                    hideZone(app)
                    true
                }
                else -> false
            }
        }

        try {
            wm.addView(view, lp)
            bubble = view
            bubbleParams = lp
        } catch (_: Exception) {
        }
    }

    private fun showZone(app: Context) {
        if (zone != null) return
        val d = app.resources.displayMetrics.density
        val screenW = app.resources.displayMetrics.widthPixels
        val screenH = app.resources.displayMetrics.heightPixels
        val size = (80 * d).toInt()
        val lp = WindowManager.LayoutParams(
            size, size, overlayType(),
            WindowManager.LayoutParams.FLAG_NOT_FOCUSABLE or
                WindowManager.LayoutParams.FLAG_NOT_TOUCHABLE or
                WindowManager.LayoutParams.FLAG_LAYOUT_IN_SCREEN,
            PixelFormat.TRANSLUCENT
        ).apply {
            gravity = Gravity.TOP or Gravity.START
            x = (screenW - size) / 2
            y = screenH - size - (110 * d).toInt()
        }
        val view = CloseZoneView(app)
        try {
            windowManager(app).addView(view, lp)
            zone = view
            zoneParams = lp
        } catch (_: Exception) {
        }
    }

    private fun hideZone(app: Context) {
        zone?.let { try { windowManager(app).removeView(it) } catch (_: Exception) {} }
        zone = null
        zoneParams = null
    }

    private fun isOverZone(app: Context, lp: WindowManager.LayoutParams, size: Int): Boolean {
        val z = zoneParams ?: return false
        val d = app.resources.displayMetrics.density
        val bx = lp.x + size / 2f
        val by = lp.y + size / 2f
        val zx = z.x + z.width / 2f
        val zy = z.y + z.height / 2f
        return hypot(bx - zx, by - zy) < 80 * d
    }

    private fun snapToEdge(app: Context, view: CallBubbleView, lp: WindowManager.LayoutParams) {
        val d = app.resources.displayMetrics.density
        val screenW = app.resources.displayMetrics.widthPixels
        val margin = (8 * d).toInt()
        val target = if (lp.x + lp.width / 2 < screenW / 2) margin else screenW - lp.width - margin
        ValueAnimator.ofInt(lp.x, target).apply {
            duration = 180
            addUpdateListener {
                lp.x = it.animatedValue as Int
                try { windowManager(app).updateViewLayout(view, lp) } catch (_: Exception) {}
            }
            start()
        }
    }

    private fun openApp(app: Context) {
        val intent = Intent(
            Intent.ACTION_VIEW,
            Uri.parse("studentscentre://incoming-call?callId=$currentCallId&action=open")
        ).apply {
            setPackage(app.packageName)
            addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_CLEAR_TOP or Intent.FLAG_ACTIVITY_SINGLE_TOP)
        }
        try { app.startActivity(intent) } catch (_: Exception) {}
    }

    private fun closeCall() {
        val rc = reactContext
        if (rc != null && rc.hasActiveReactInstance()) {
            rc.getJSModule(DeviceEventManagerModule.RCTDeviceEventEmitter::class.java)
                .emit("scOverlayClose", currentCallId)
        }
        hide()
    }
}
