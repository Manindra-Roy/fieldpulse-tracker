const fs = require('fs');
const path = require('path');
const {
  withAndroidManifest,
  withAppBuildGradle,
  withDangerousMod,
  withMainApplication,
} = require('@expo/config-plugins');

const PLAYSTORE_UPDATE_MODULE_KT = `package \`in\`.jgmindustries.fieldforce

import android.app.Activity
import android.content.Intent
import com.facebook.react.bridge.Arguments
import com.facebook.react.bridge.BaseActivityEventListener
import com.facebook.react.bridge.LifecycleEventListener
import com.facebook.react.bridge.Promise
import com.facebook.react.bridge.ReactApplicationContext
import com.facebook.react.bridge.ReactContextBaseJavaModule
import com.facebook.react.bridge.ReactMethod
import com.facebook.react.modules.core.DeviceEventManagerModule
import com.google.android.play.core.appupdate.AppUpdateInfo
import com.google.android.play.core.appupdate.AppUpdateManager
import com.google.android.play.core.appupdate.AppUpdateManagerFactory
import com.google.android.play.core.appupdate.AppUpdateOptions
import com.google.android.play.core.install.InstallStateUpdatedListener
import com.google.android.play.core.install.model.AppUpdateType
import com.google.android.play.core.install.model.InstallStatus
import com.google.android.play.core.install.model.UpdateAvailability

class InAppUpdateModule(reactContext: ReactApplicationContext) :
  ReactContextBaseJavaModule(reactContext), LifecycleEventListener {

  private val appUpdateManager: AppUpdateManager = AppUpdateManagerFactory.create(reactContext)
  private var pendingUpdatePromise: Promise? = null
  private var activeUpdateType: Int = AppUpdateType.FLEXIBLE
  private var installListener: InstallStateUpdatedListener? = null

  private val activityListener = object : BaseActivityEventListener() {
    override fun onActivityResult(
      activity: Activity,
      requestCode: Int,
      resultCode: Int,
      data: Intent?
    ) {
      if (requestCode != UPDATE_REQUEST_CODE) return
      val p = pendingUpdatePromise ?: return
      pendingUpdatePromise = null
      if (resultCode == Activity.RESULT_OK) {
        p.resolve("accepted")
      } else if (resultCode == Activity.RESULT_CANCELED) {
        p.resolve("canceled")
      } else {
        p.reject("PLAY_UPDATE_FAILED", "Google Play update flow failed (code $resultCode)")
      }
    }
  }

  init {
    reactContext.addActivityEventListener(activityListener)
    reactContext.addLifecycleEventListener(this)
  }

  override fun getName(): String = "InAppUpdateModule"

  @ReactMethod
  fun addListener(eventName: String) {
    // Required for NativeEventEmitter
  }

  @ReactMethod
  fun removeListeners(count: Int) {
    // Required for NativeEventEmitter
  }

  @ReactMethod
  fun getChannel(promise: Promise) {
    promise.resolve("playstore")
  }

  @ReactMethod
  fun checkPlayUpdate(promise: Promise) {
    appUpdateManager.appUpdateInfo
      .addOnSuccessListener { info: AppUpdateInfo ->
        val map = Arguments.createMap().apply {
          putBoolean("available", info.updateAvailability() == UpdateAvailability.UPDATE_AVAILABLE)
          putBoolean(
            "developerTriggered",
            info.updateAvailability() == UpdateAvailability.DEVELOPER_TRIGGERED_UPDATE_IN_PROGRESS
          )
          putInt("availableVersionCode", info.availableVersionCode())
          putInt("updatePriority", info.updatePriority())
          putInt("stalenessDays", info.clientVersionStalenessDays() ?: -1)
          putBoolean("immediateAllowed", info.isUpdateTypeAllowed(AppUpdateType.IMMEDIATE))
          putBoolean("flexibleAllowed", info.isUpdateTypeAllowed(AppUpdateType.FLEXIBLE))
          putInt("installStatus", info.installStatus())
        }
        promise.resolve(map)
      }
      .addOnFailureListener { err ->
        promise.reject("PLAY_UPDATE_CHECK_ERROR", err.message, err)
      }
  }

  @ReactMethod
  fun startPlayUpdate(mode: String, promise: Promise) {
    val activity = currentActivity
    if (activity == null) {
      promise.reject("NO_ACTIVITY", "App must be in foreground to launch update")
      return
    }
    val requestedType = if (mode == "immediate") AppUpdateType.IMMEDIATE else AppUpdateType.FLEXIBLE

    appUpdateManager.appUpdateInfo
      .addOnSuccessListener { info ->
        val availability = info.updateAvailability()
        if (
          availability != UpdateAvailability.UPDATE_AVAILABLE &&
          availability != UpdateAvailability.DEVELOPER_TRIGGERED_UPDATE_IN_PROGRESS
        ) {
          promise.resolve("not_available")
          return@addOnSuccessListener
        }

        val resolvedType = when {
          requestedType == AppUpdateType.IMMEDIATE && info.isUpdateTypeAllowed(AppUpdateType.IMMEDIATE) ->
            AppUpdateType.IMMEDIATE
          info.isUpdateTypeAllowed(AppUpdateType.FLEXIBLE) -> AppUpdateType.FLEXIBLE
          info.isUpdateTypeAllowed(AppUpdateType.IMMEDIATE) -> AppUpdateType.IMMEDIATE
          else -> {
            promise.resolve("not_allowed")
            return@addOnSuccessListener
          }
        }

        activeUpdateType = resolvedType
        attachInstallListener()
        pendingUpdatePromise = promise

        try {
          val started = appUpdateManager.startUpdateFlowForResult(
            info,
            activity,
            AppUpdateOptions.newBuilder(resolvedType).build(),
            UPDATE_REQUEST_CODE
          )
          if (!started) {
            pendingUpdatePromise = null
            promise.reject("PLAY_UPDATE_NOT_STARTED", "Unable to start Google Play update UI")
          }
        } catch (e: Exception) {
          pendingUpdatePromise = null
          promise.reject("PLAY_UPDATE_START_ERROR", e.message, e)
        }
      }
      .addOnFailureListener { err ->
        promise.reject("PLAY_UPDATE_INFO_ERROR", err.message, err)
      }
  }

  @ReactMethod
  fun completeFlexibleUpdate(promise: Promise) {
    appUpdateManager.completeUpdate()
      .addOnSuccessListener { promise.resolve(true) }
      .addOnFailureListener { err -> promise.reject("PLAY_COMPLETE_ERROR", err.message, err) }
  }

  private fun attachInstallListener() {
    if (installListener != null) return
    val listener = InstallStateUpdatedListener { state ->
      val total = state.totalBytesToDownload()
      val downloaded = state.bytesDownloaded()
      val percent = if (total > 0L) ((downloaded * 100L) / total).toInt().coerceIn(0, 100) else 0
      val payload = Arguments.createMap().apply {
        putInt("status", state.installStatus())
        putDouble("bytesDownloaded", downloaded.toDouble())
        putDouble("totalBytes", total.toDouble())
        putInt("percent", percent)
        putBoolean("downloaded", state.installStatus() == InstallStatus.DOWNLOADED)
      }
      if (reactApplicationContext.hasActiveReactInstance()) {
        reactApplicationContext
          .getJSModule(DeviceEventManagerModule.RCTDeviceEventEmitter::class.java)
          .emit("InAppUpdateProgress", payload)
      }
    }
    installListener = listener
    appUpdateManager.registerListener(listener)
  }

  override fun onHostResume() {
    val activity = currentActivity ?: return
    appUpdateManager.appUpdateInfo.addOnSuccessListener { info ->
      if (
        info.updateAvailability() == UpdateAvailability.DEVELOPER_TRIGGERED_UPDATE_IN_PROGRESS &&
        activeUpdateType == AppUpdateType.IMMEDIATE
      ) {
        try {
          appUpdateManager.startUpdateFlowForResult(
            info,
            activity,
            AppUpdateOptions.newBuilder(AppUpdateType.IMMEDIATE).build(),
            UPDATE_REQUEST_CODE
          )
        } catch (_: Exception) {
          // ignore resume failure
        }
      } else if (info.installStatus() == InstallStatus.DOWNLOADED) {
        if (reactApplicationContext.hasActiveReactInstance()) {
          val payload = Arguments.createMap().apply {
            putInt("status", InstallStatus.DOWNLOADED)
            putInt("percent", 100)
            putBoolean("downloaded", true)
          }
          reactApplicationContext
            .getJSModule(DeviceEventManagerModule.RCTDeviceEventEmitter::class.java)
            .emit("InAppUpdateProgress", payload)
        }
      }
    }
  }

  override fun onHostPause() {}

  override fun onHostDestroy() {}

  override fun invalidate() {
    super.invalidate()
    pendingUpdatePromise = null
    installListener?.let {
      try {
        appUpdateManager.unregisterListener(it)
      } catch (_: Exception) {
        // ignore
      }
    }
    installListener = null
    reactApplicationContext.removeActivityEventListener(activityListener)
    reactApplicationContext.removeLifecycleEventListener(this)
  }

  companion object {
    private const val UPDATE_REQUEST_CODE = 9402
  }
}
`;

const DIRECT_UPDATE_MODULE_KT = `package \`in\`.jgmindustries.fieldforce

import android.content.Intent
import android.net.Uri
import android.os.Build
import android.provider.Settings
import androidx.core.content.FileProvider
import com.facebook.react.bridge.Promise
import com.facebook.react.bridge.ReactApplicationContext
import com.facebook.react.bridge.ReactContextBaseJavaModule
import com.facebook.react.bridge.ReactMethod
import java.io.File
import java.io.FileInputStream
import java.security.MessageDigest

class InAppUpdateModule(reactContext: ReactApplicationContext) :
  ReactContextBaseJavaModule(reactContext) {

  override fun getName(): String = "InAppUpdateModule"

  @ReactMethod
  fun addListener(eventName: String) {}

  @ReactMethod
  fun removeListeners(count: Int) {}

  @ReactMethod
  fun getChannel(promise: Promise) {
    promise.resolve("direct")
  }

  @ReactMethod
  fun canInstallPackages(promise: Promise) {
    try {
      if (Build.VERSION.SDK_INT < Build.VERSION_CODES.O) {
        promise.resolve(true)
        return
      }
      promise.resolve(reactApplicationContext.packageManager.canRequestPackageInstalls())
    } catch (e: Exception) {
      promise.reject("INSTALL_PERM_CHECK_ERROR", e.message, e)
    }
  }

  @ReactMethod
  fun openInstallPermissionSettings(promise: Promise) {
    try {
      if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
        val intent = Intent(
          Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES,
          Uri.parse("package:" + reactApplicationContext.packageName)
        ).apply {
          addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
        }
        reactApplicationContext.startActivity(intent)
      }
      promise.resolve(true)
    } catch (e: Exception) {
      promise.reject("INSTALL_PERM_SETTINGS_ERROR", e.message, e)
    }
  }

  @ReactMethod
  fun computeFileSha256(filePath: String, promise: Promise) {
    Thread {
      try {
        val cleanPath = filePath.removePrefix("file://")
        val file = File(cleanPath)
        if (!file.exists()) {
          promise.reject("FILE_NOT_FOUND", "APK file not found for verification")
          return@Thread
        }
        val digest = MessageDigest.getInstance("SHA-256")
        val buffer = ByteArray(65536)
        FileInputStream(file).use { fis ->
          var read = fis.read(buffer)
          while (read != -1) {
            digest.update(buffer, 0, read)
            read = fis.read(buffer)
          }
        }
        val hex = digest.digest().joinToString("") { "%02x".format(it) }
        promise.resolve(hex)
      } catch (e: Exception) {
        promise.reject("SHA256_ERROR", e.message, e)
      }
    }.start()
  }

  @ReactMethod
  fun installApk(filePath: String, promise: Promise) {
    try {
      val cleanPath = filePath.removePrefix("file://")
      val file = File(cleanPath)
      if (!file.exists()) {
        promise.reject("APK_NOT_FOUND", "Downloaded APK file does not exist")
        return
      }
      val authority = reactApplicationContext.packageName + ".jgm_apk_installer"
      val contentUri = FileProvider.getUriForFile(reactApplicationContext, authority, file)
      val intent = Intent(Intent.ACTION_VIEW).apply {
        setDataAndType(contentUri, "application/vnd.android.package-archive")
        addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION)
        addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
      }
      reactApplicationContext.startActivity(intent)
      promise.resolve(true)
    } catch (e: Exception) {
      promise.reject("APK_INSTALL_ERROR", e.message, e)
    }
  }
}
`;

const UPDATE_PACKAGE_KT = `package \`in\`.jgmindustries.fieldforce

import com.facebook.react.ReactPackage
import com.facebook.react.bridge.NativeModule
import com.facebook.react.bridge.ReactApplicationContext
import com.facebook.react.uimanager.ViewManager

class InAppUpdatePackage : ReactPackage {
  override fun createNativeModules(reactContext: ReactApplicationContext): List<NativeModule> =
    listOf(InAppUpdateModule(reactContext))

  override fun createViewManagers(reactContext: ReactApplicationContext): List<ViewManager<*, *>> =
    emptyList()
}
`;

const FILE_PROVIDER_PATHS_XML = `<?xml version="1.0" encoding="utf-8"?>
<paths xmlns:android="http://schemas.android.com/apk/res/android">
    <cache-path name="apk_updates" path="updates/" />
</paths>
`;

/**
 * Dual-Channel In-App Update Native Plugin:
 * - playstore builds: integrates com.google.android.play:app-update-ktx (Flexible & Immediate flows).
 * - direct builds: adds REQUEST_INSTALL_PACKAGES, FileProvider, SHA-256 verification, and APK install intent.
 */
module.exports = function withInAppUpdate(config) {
  const isPlayStore = process.env.EXPO_PUBLIC_DISTRIBUTION_CHANNEL === 'playstore';

  if (isPlayStore) {
    config = withAppBuildGradle(config, (modConfig) => {
      let contents = modConfig.modResults.contents;
      const playDep = 'implementation("com.google.android.play:app-update-ktx:2.1.0")';
      if (!contents.includes('com.google.android.play:app-update')) {
        contents = contents.replace(
          /dependencies\s*\{/,
          `dependencies {\n    ${playDep}`
        );
      }
      modConfig.modResults.contents = contents;
      return modConfig;
    });
  } else {
    config = withAndroidManifest(config, (modConfig) => {
      const manifest = modConfig.modResults.manifest;
      manifest['uses-permission'] = manifest['uses-permission'] || [];
      const hasInstallPerm = manifest['uses-permission'].some(
        (p) => p.$?.['android:name'] === 'android.permission.REQUEST_INSTALL_PACKAGES'
      );
      if (!hasInstallPerm) {
        manifest['uses-permission'].push({
          $: { 'android:name': 'android.permission.REQUEST_INSTALL_PACKAGES' },
        });
      }

      const app = manifest.application?.[0];
      if (app) {
        app.provider = app.provider || [];
        const hasProvider = app.provider.some(
          (p) => p.$?.['android:authorities'] === '${applicationId}.jgm_apk_installer'
        );
        if (!hasProvider) {
          app.provider.push({
            $: {
              'android:name': 'androidx.core.content.FileProvider',
              'android:authorities': '${applicationId}.jgm_apk_installer',
              'android:exported': 'false',
              'android:grantUriPermissions': 'true',
            },
            'meta-data': [
              {
                $: {
                  'android:name': 'android.support.FILE_PROVIDER_PATHS',
                  'android:resource': '@xml/jgm_apk_installer_paths',
                },
              },
            ],
          });
        }
      }
      return modConfig;
    });
  }

  config = withDangerousMod(config, [
    'android',
    async (modConfig) => {
      const platformRoot = modConfig.modRequest.platformProjectRoot;
      const pkgDir = path.join(platformRoot, 'app/src/main/java/in/jgmindustries/fieldforce');
      fs.mkdirSync(pkgDir, { recursive: true });
      fs.writeFileSync(
        path.join(pkgDir, 'InAppUpdateModule.kt'),
        isPlayStore ? PLAYSTORE_UPDATE_MODULE_KT : DIRECT_UPDATE_MODULE_KT
      );
      fs.writeFileSync(path.join(pkgDir, 'InAppUpdatePackage.kt'), UPDATE_PACKAGE_KT);

      if (!isPlayStore) {
        const xmlDir = path.join(platformRoot, 'app/src/main/res/xml');
        fs.mkdirSync(xmlDir, { recursive: true });
        fs.writeFileSync(path.join(xmlDir, 'jgm_apk_installer_paths.xml'), FILE_PROVIDER_PATHS_XML);
      }
      return modConfig;
    },
  ]);

  config = withMainApplication(config, (modConfig) => {
    let contents = modConfig.modResults.contents;
    if (!contents.includes('InAppUpdatePackage()')) {
      contents = contents.replace(
        /(val packages = PackageList\(this\)\.packages)/,
        '$1\n            packages.add(InAppUpdatePackage())'
      );
    }
    modConfig.modResults.contents = contents;
    return modConfig;
  });

  return config;
};
