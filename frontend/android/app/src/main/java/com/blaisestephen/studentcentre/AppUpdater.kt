package com.blaisestephen.studentcentre

import android.content.Intent
import android.content.pm.PackageInfo
import android.content.pm.PackageManager
import android.net.Uri
import android.os.Build
import android.provider.Settings
import androidx.core.content.FileProvider
import com.facebook.react.ReactPackage
import com.facebook.react.bridge.NativeModule
import com.facebook.react.bridge.Promise
import com.facebook.react.bridge.ReactApplicationContext
import com.facebook.react.bridge.ReactContextBaseJavaModule
import com.facebook.react.bridge.ReactMethod
import com.facebook.react.bridge.WritableNativeMap
import com.facebook.react.uimanager.ViewManager
import java.io.File

class UpdateFileProvider : FileProvider()

class AppUpdaterModule(private val ctx: ReactApplicationContext) :
  ReactContextBaseJavaModule(ctx) {

  override fun getName(): String = "AppUpdater"

  @Suppress("DEPRECATION")
  private fun codeOf(info: PackageInfo): Long =
    if (Build.VERSION.SDK_INT >= 28) info.longVersionCode else info.versionCode.toLong()

  private fun toFile(path: String): File {
    val clean = if (path.startsWith("file://")) (Uri.parse(path).path ?: path) else path
    return File(clean)
  }

  @Suppress("DEPRECATION")
  private fun signers(info: PackageInfo?): Set<String>? {
    if (info == null) return null
    if (Build.VERSION.SDK_INT >= 28) {
      val signing = info.signingInfo ?: return null
      val list = if (signing.hasMultipleSigners()) signing.apkContentsSigners else signing.signingCertificateHistory
      return list?.map { it.toCharsString() }?.toSet()
    }
    return info.signatures?.map { it.toCharsString() }?.toSet()
  }

  @Suppress("DEPRECATION")
  @ReactMethod
  fun getInstalledVersion(promise: Promise) {
    try {
      val info = ctx.packageManager.getPackageInfo(ctx.packageName, 0)
      val map = WritableNativeMap()
      map.putDouble("versionCode", codeOf(info).toDouble())
      map.putString("versionName", info.versionName ?: "")
      map.putString("packageName", ctx.packageName)
      promise.resolve(map)
    } catch (e: Exception) {
      promise.reject("E_VERSION", e.message, e)
    }
  }

  @ReactMethod
  fun canInstall(promise: Promise) {
    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
      promise.resolve(ctx.packageManager.canRequestPackageInstalls())
    } else {
      promise.resolve(true)
    }
  }

  @ReactMethod
  fun openInstallSettings(promise: Promise) {
    try {
      val intent = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
        Intent(Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES, Uri.parse("package:" + ctx.packageName))
      } else {
        Intent(Settings.ACTION_SECURITY_SETTINGS)
      }
      intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
      ctx.startActivity(intent)
      promise.resolve(true)
    } catch (e: Exception) {
      promise.reject("E_SETTINGS", e.message, e)
    }
  }

  @Suppress("DEPRECATION")
  @ReactMethod
  fun inspectApk(path: String, promise: Promise) {
    try {
      val file = toFile(path)
      if (!file.exists()) {
        promise.reject("E_NO_FILE", "The update file is missing.")
        return
      }
      val pm = ctx.packageManager
      val flags = if (Build.VERSION.SDK_INT >= 28) PackageManager.GET_SIGNING_CERTIFICATES else PackageManager.GET_SIGNATURES
      val archive = pm.getPackageArchiveInfo(file.absolutePath, flags)
      if (archive == null) {
        promise.reject("E_PARSE", "The update file is not a valid app.")
        return
      }
      val installed = pm.getPackageInfo(ctx.packageName, flags)
      val a = signers(archive)
      val b = signers(installed)
      val same = if (a == null || b == null) true else a.intersect(b).isNotEmpty()
      val map = WritableNativeMap()
      map.putString("packageName", archive.packageName ?: "")
      map.putDouble("versionCode", codeOf(archive).toDouble())
      map.putString("versionName", archive.versionName ?: "")
      map.putBoolean("sameSigner", same)
      promise.resolve(map)
    } catch (e: Exception) {
      promise.reject("E_INSPECT", e.message, e)
    }
  }

  @ReactMethod
  fun install(path: String, promise: Promise) {
    try {
      val file = toFile(path)
      if (!file.exists()) {
        promise.reject("E_NO_FILE", "The update file is missing.")
        return
      }
      val uri = FileProvider.getUriForFile(ctx, ctx.packageName + ".updatefiles", file)
      val intent = Intent(Intent.ACTION_VIEW)
      intent.setDataAndType(uri, "application/vnd.android.package-archive")
      intent.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION or Intent.FLAG_ACTIVITY_NEW_TASK)
      ctx.startActivity(intent)
      promise.resolve(true)
    } catch (e: Exception) {
      promise.reject("E_INSTALL", e.message, e)
    }
  }
}

class AppUpdaterPackage : ReactPackage {
  override fun createNativeModules(reactContext: ReactApplicationContext): List<NativeModule> =
    listOf(AppUpdaterModule(reactContext))

  override fun createViewManagers(reactContext: ReactApplicationContext): List<ViewManager<*, *>> =
    emptyList()
}
