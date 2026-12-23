package com.blaisestephen.studentcentre

import android.content.Context
import android.graphics.Canvas
import android.graphics.Paint
import android.view.View

/** The red ✕ target that appears while dragging the bubble. */
class CloseZoneView(context: Context) : View(context) {
    private val d = resources.displayMetrics.density
    private val fill = Paint(Paint.ANTI_ALIAS_FLAG).apply { color = 0xE6DC2626.toInt() }
    private val cross = Paint(Paint.ANTI_ALIAS_FLAG).apply {
        color = 0xFFFFFFFF.toInt()
        strokeWidth = 3 * d
        strokeCap = Paint.Cap.ROUND
    }

    var hot: Boolean = false
        set(value) {
            field = value
            invalidate()
        }

    override fun onDraw(c: Canvas) {
        val cx = width / 2f
        val cy = height / 2f
        val r = (if (hot) 34 else 28) * d
        c.drawCircle(cx, cy, r, fill)
        val a = 8 * d
        c.drawLine(cx - a, cy - a, cx + a, cy + a, cross)
        c.drawLine(cx + a, cy - a, cx - a, cy + a, cross)
    }
}
