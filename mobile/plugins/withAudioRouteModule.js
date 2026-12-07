const fs = require('fs');
const path = require('path');
const { withDangerousMod, withMainApplication } = require('@expo/config-plugins');

const AUDIO_ROUTE_MODULE_KT = `package \`in\`.jgmindustries.fieldforce

import android.content.Context
import android.media.AudioDeviceInfo
import android.media.AudioManager
import android.os.Build
import com.facebook.react.bridge.Promise
import com.facebook.react.bridge.ReactApplicationContext
import com.facebook.react.bridge.ReactContextBaseJavaModule
import com.facebook.react.bridge.ReactMethod

class AudioRouteModule(reactContext: ReactApplicationContext) :
  ReactContextBaseJavaModule(reactContext) {

  override fun getName(): String = "AudioRouteModule"

  @ReactMethod
  fun setVoiceMode(enabled: Boolean, speakerOn: Boolean, promise: Promise) {
    try {
      val audioManager =
        reactApplicationContext.getSystemService(Context.AUDIO_SERVICE) as? AudioManager
      if (audioManager == null) {
        promise.resolve(false)
        return
      }

      if (enabled) {
        audioManager.mode = AudioManager.MODE_IN_COMMUNICATION
        applySpeakerRoute(audioManager, speakerOn)
      } else {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
          audioManager.clearCommunicationDevice()
        } else {
          @Suppress("DEPRECATION")
          audioManager.isSpeakerphoneOn = false
        }
        audioManager.mode = AudioManager.MODE_NORMAL
      }

      promise.resolve(true)
    } catch (e: Exception) {
      promise.reject("AUDIO_ROUTE_ERROR", e.message, e)
    }
  }

  private fun applySpeakerRoute(audioManager: AudioManager, speakerOn: Boolean) {
    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
      val targetType = if (speakerOn) {
        AudioDeviceInfo.TYPE_BUILTIN_SPEAKER
      } else {
        AudioDeviceInfo.TYPE_BUILTIN_EARPIECE
      }
      val devices = audioManager.availableCommunicationDevices
      val target = devices.firstOrNull { it.type == targetType }
      if (target != null) {
        audioManager.setCommunicationDevice(target)
      } else if (!speakerOn) {
        audioManager.clearCommunicationDevice()
      }
    } else {
      @Suppress("DEPRECATION")
      audioManager.isSpeakerphoneOn = speakerOn
    }
  }
}
`;

const AUDIO_ROUTE_PACKAGE_KT = `package \`in\`.jgmindustries.fieldforce

import com.facebook.react.ReactPackage
import com.facebook.react.bridge.NativeModule
import com.facebook.react.bridge.ReactApplicationContext
import com.facebook.react.uimanager.ViewManager

class AudioRoutePackage : ReactPackage {
  override fun createNativeModules(reactContext: ReactApplicationContext): List<NativeModule> =
    listOf(AudioRouteModule(reactContext))

  override fun createViewManagers(reactContext: ReactApplicationContext): List<ViewManager<*, *>> =
    emptyList()
}
`;

/**
 * Generates and registers native Android AudioRouteModule for WebRTC Speakerphone/Earpiece routing
 * so Live Voice audio routing works reliably across Android 7-15 and survives expo prebuild --clean.
 */
module.exports = function withAudioRouteModule(config) {
  config = withDangerousMod(config, [
    'android',
    async (modConfig) => {
      const pkgDir = path.join(
        modConfig.modRequest.platformProjectRoot,
        'app/src/main/java/in/jgmindustries/fieldforce'
      );
      fs.mkdirSync(pkgDir, { recursive: true });
      fs.writeFileSync(path.join(pkgDir, 'AudioRouteModule.kt'), AUDIO_ROUTE_MODULE_KT);
      fs.writeFileSync(path.join(pkgDir, 'AudioRoutePackage.kt'), AUDIO_ROUTE_PACKAGE_KT);
      return modConfig;
    },
  ]);

  config = withMainApplication(config, (modConfig) => {
    let contents = modConfig.modResults.contents;
    if (!contents.includes('AudioRoutePackage()')) {
      contents = contents.replace(
        /(val packages = PackageList\(this\)\.packages)/,
        '$1\n            packages.add(AudioRoutePackage())'
      );
    }
    modConfig.modResults.contents = contents;
    return modConfig;
  });

  return config;
};
