package com.blaisestephen.studentcentre

import android.content.Context
import android.media.AudioAttributes
import android.media.AudioManager
import android.media.Ringtone
import android.media.RingtoneManager
import android.os.Build
import android.os.Handler
import android.os.Looper

/** Plays the device's default ringtone at maximum ring volume while a call is incoming. */
object CallRinger {
    private var ringtone: Ringtone? = null
    private var previousVolume: Int? = null
    private val handler = Handler(Looper.getMainLooper())
    private var stopper: Runnable? = null

    @Synchronized
    fun start(context: Context) {
        stop(context)
        val app = context.applicationContext

        try {
            val am = app.getSystemService(Context.AUDIO_SERVICE) as AudioManager
            previousVolume = am.getStreamVolume(AudioManager.STREAM_RING)
            am.setStreamVolume(
                AudioManager.STREAM_RING,
                am.getStreamMaxVolume(AudioManager.STREAM_RING),
                0
            )
        } catch (_: Exception) {
            // Do Not Disturb can refuse volume changes.
        }

        try {
            val uri = RingtoneManager.getActualDefaultRingtoneUri(app, RingtoneManager.TYPE_RINGTONE)
                ?: RingtoneManager.getDefaultUri(RingtoneManager.TYPE_RINGTONE)
            val r = RingtoneManager.getRingtone(app, uri) ?: return
            r.audioAttributes = AudioAttributes.Builder()
                .setUsage(AudioAttributes.USAGE_NOTIFICATION_RINGTONE)
                .setContentType(AudioAttributes.CONTENT_TYPE_SONIFICATION)
                .build()
            if (Build.VERSION.SDK_INT >= 28) {
                r.isLooping = true
                r.volume = 1.0f
            }
            r.play()
            ringtone = r
        } catch (_: Exception) {
        }

        val timeout = Runnable { stop(app) }
        stopper = timeout
        handler.postDelayed(timeout, 45_000L)
    }

    @Synchronized
    fun stop(context: Context) {
        stopper?.let { handler.removeCallbacks(it) }
        stopper = null
        try {
            ringtone?.stop()
        } catch (_: Exception) {
        }
        ringtone = null
        previousVolume?.let {
            try {
                val am = context.applicationContext.getSystemService(Context.AUDIO_SERVICE) as AudioManager
                am.setStreamVolume(AudioManager.STREAM_RING, it, 0)
            } catch (_: Exception) {
            }
        }
        previousVolume = null
    }
}
