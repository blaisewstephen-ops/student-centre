package com.blaisestephen.studentcentre

import android.content.Context
import android.graphics.Bitmap
import android.graphics.Canvas
import android.graphics.Paint
import android.graphics.RectF
import android.os.SystemClock
import android.view.View
import androidx.core.content.ContextCompat
import kotlin.math.abs
import kotlin.math.sin

/** The floating call bubble: ripple + call icon while ringing, voice bars while active. */
class CallBubbleView(context: Context) : View(context) {
    private val d = resources.displayMetrics.density
    private val primary = 0xFF129A51.toInt()

    private var mode = "ringing"
    private var modeProgress = 0f
    private var avatar: Bitmap? = null
    private var placeholder: Bitmap? = null
    private var level = 0f
    private var target = 0f
    private var lastLevelAt = 0L

    private val icon = ContextCompat.getDrawable(
        context,
        resources.getIdentifier("sc_ic_call_primary", "drawable", context.packageName)
    )
    private val fill = Paint(Paint.ANTI_ALIAS_FLAG).apply {
        color = 0xFFE5E7EB.toInt()
        setShadowLayer(6 * d, 0f, 2 * d, 0x55000000)
    }
    private val ring = Paint(Paint.ANTI_ALIAS_FLAG).apply {
        style = Paint.Style.STROKE
        strokeWidth = 2 * d
        color = primary
    }
    private val bar = Paint(Paint.ANTI_ALIAS_FLAG).apply { color = primary }
    private val border = Paint(Paint.ANTI_ALIAS_FLAG).apply { color = 0xFFFFFFFF.toInt() }
    private val bitmapPaint = Paint(Paint.ANTI_ALIAS_FLAG or Paint.FILTER_BITMAP_FLAG)

    init {
        setLayerType(LAYER_TYPE_SOFTWARE, null)
    }

    private val ticker = object : Runnable {
        override fun run() {
            val goal = if (mode == "active") 1f else 0f
            modeProgress += (goal - modeProgress) * 0.18f
            if (abs(goal - modeProgress) < 0.01f) modeProgress = goal
            if (SystemClock.uptimeMillis() - lastLevelAt > 250) target *= 0.85f
            level += (target - level) * 0.4f
            invalidate()
            if (isAttachedToWindow) postOnAnimation(this)
        }
    }

    override fun onAttachedToWindow() {
        super.onAttachedToWindow()
        postOnAnimation(ticker)
    }

    override fun onDetachedFromWindow() {
        removeCallbacks(ticker)
        super.onDetachedFromWindow()
    }

    fun setMode(value: String) {
        mode = if (value == "active") "active" else "ringing"
    }

    fun setName(name: String) {
        if (avatar == null) placeholder = IncomingCallNotifier.letterAvatar(name)
    }

    fun setAvatar(bitmap: Bitmap) {
        avatar = bitmap
    }

    fun setLevel(value: Float) {
        target = value.coerceIn(0f, 1f)
        lastLevelAt = SystemClock.uptimeMillis()
    }

    override fun onDraw(c: Canvas) {
        val cx = width / 2f
        val cy = height / 2f
        val r = 30 * d
        val now = SystemClock.uptimeMillis()

        // Outward ripples (ringing only, fading out as the call becomes active)
        val rippleVisibility = 1f - modeProgress
        if (rippleVisibility > 0.02f) {
            for (k in 0..1) {
                val p = ((now % 1800L) / 1800f + k * 0.5f) % 1f
                ring.alpha = (255 * (1f - p) * 0.55f * rippleVisibility).toInt()
                c.drawCircle(cx, cy, r + 16 * d * p, ring)
            }
        }

        c.drawCircle(cx, cy, r, fill)

        // Call icon fades out ...
        icon?.let {
            val alpha = (255 * (1f - modeProgress)).toInt()
            if (alpha > 0) {
                val s = (28 * d).toInt()
                it.setBounds((cx - s / 2).toInt(), (cy - s / 2).toInt(), (cx + s / 2).toInt(), (cy + s / 2).toInt())
                it.alpha = alpha
                it.draw(c)
            }
        }

        // ... and the voice bars fade in
        if (modeProgress > 0.02f) {
            bar.alpha = (255 * modeProgress).toInt()
            val bw = 4 * d
            val gap = 4 * d
            var x = cx - (5 * bw + 4 * gap) / 2f
            for (i in 0..4) {
                val wave = 0.5f + 0.5f * sin(now / 130f + i * 1.4f)
                val h = 5 * d + 22 * d * (level * (0.5f + 0.5f * wave)).coerceIn(0f, 1f)
                c.drawRoundRect(RectF(x, cy - h / 2, x + bw, cy + h / 2), bw / 2, bw / 2, bar)
                x += bw + gap
            }
        }

        // Profile photo bubble at the bottom right
        val br = 13 * d
        val bx = cx + r * 0.72f
        val by = cy + r * 0.72f
        c.drawCircle(bx, by, br + 2 * d, border)
        (avatar ?: placeholder)?.let {
            c.drawBitmap(it, null, RectF(bx - br, by - br, bx + br, by + br), bitmapPaint)
        }
    }
}
