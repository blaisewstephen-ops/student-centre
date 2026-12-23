package com.blaisestephen.studentcentre

import com.facebook.react.bridge.NativeModule
import com.facebook.react.bridge.ReactApplicationContext
import com.facebook.react.bridge.ReactContextBaseJavaModule
import com.facebook.react.bridge.ReactMethod
import com.facebook.react.bridge.ReadableMap
import com.facebook.react.ReactPackage
import com.facebook.react.uimanager.ViewManager

class IncomingCallModule(private val rc: ReactApplicationContext) : ReactContextBaseJavaModule(rc) {
    override fun getName() = "IncomingCall"

    @ReactMethod
    fun show(p: ReadableMap) {
        fun str(key: String): String? = if (p.hasKey(key) && !p.isNull(key)) p.getString(key) else null
        val callId = str("callId") ?: return
        IncomingCallNotifier.show(
            rc,
            callId,
            str("callerName") ?: "Student Centre",
            str("callType") == "video",
            str("avatarUrl"),
            str("token"),
            str("declineUrl"),
            str("declineMethod"),
            p.hasKey("updateOnly") && p.getBoolean("updateOnly")
        )
    }

    @ReactMethod
    fun cancel(callId: String) {
        IncomingCallNotifier.cancel(rc, callId)
    }
}

class IncomingCallPackage : ReactPackage {
    override fun createNativeModules(rc: ReactApplicationContext): List<NativeModule> =
        listOf(IncomingCallModule(rc), CallOverlayModule(rc))

    override fun createViewManagers(rc: ReactApplicationContext): List<ViewManager<*, *>> =
        emptyList()
}
