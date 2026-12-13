const fs = require('fs');
const path = require('path');
const { withAndroidManifest, withDangerousMod, withMainApplication } = require('@expo/config-plugins');

const VOICE_CALL_FG_SERVICE_KT = `package \`in\`.jgmindustries.fieldforce

import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.Service
import android.content.Context
import android.content.Intent
import android.content.pm.ServiceInfo
import android.os.Build
import android.os.IBinder

class VoiceCallForegroundService : Service() {

  override fun onBind(intent: Intent?): IBinder? = null

  override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
    if (intent?.action == ACTION_STOP) {
      if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.N) {
        stopForeground(STOP_FOREGROUND_REMOVE)
      } else {
        @Suppress("DEPRECATION")
        stopForeground(true)
      }
      stopSelf()
      return START_NOT_STICKY
    }

    val roomName = intent?.getStringExtra(EXTRA_ROOM_NAME) ?: "Live Voice Channel"
    ensureChannel()
    val notification = buildNotification(roomName)

    try {
      if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) {
        startForeground(
          NOTIFICATION_ID,
          notification,
          ServiceInfo.FOREGROUND_SERVICE_TYPE_MICROPHONE
        )
      } else {
        startForeground(NOTIFICATION_ID, notification)
      }
    } catch (_: Exception) {
      stopSelf()
    }
    return START_NOT_STICKY
  }

  private fun ensureChannel() {
    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
      val manager = getSystemService(Context.NOTIFICATION_SERVICE) as? NotificationManager ?: return
      val existing = manager.getNotificationChannel(CHANNEL_ID)
      if (existing == null) {
        val channel = NotificationChannel(
          CHANNEL_ID,
          "JGM Live Voice Call",
          NotificationManager.IMPORTANCE_LOW
        )
        manager.createNotificationChannel(channel)
      }
    }
  }

  private fun buildNotification(roomName: String): Notification {
    val builder = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
      Notification.Builder(this, CHANNEL_ID)
    } else {
      @Suppress("DEPRECATION")
      Notification.Builder(this)
    }
    return builder
      .setContentTitle("JGM ONE Live Voice")
      .setContentText("Connected to $roomName")
      .setSmallIcon(applicationInfo.icon)
      .setOngoing(true)
      .build()
  }

  companion object {
    const val CHANNEL_ID = "jgm-live-voice"
    const val NOTIFICATION_ID = 9401
    const val ACTION_START = "in.jgmindustries.fieldforce.ACTION_START_VOICE_FG"
    const val ACTION_STOP = "in.jgmindustries.fieldforce.ACTION_STOP_VOICE_FG"
    const val EXTRA_ROOM_NAME = "roomName"
  }
}
`;

const AUDIO_ROUTE_MODULE_KT = `package \`in\`.jgmindustries.fieldforce

import android.content.Context
import android.content.Intent
import android.media.AudioAttributes
import android.media.AudioDeviceInfo
import android.media.AudioFocusRequest
import android.media.AudioManager
import android.os.Build
import com.facebook.react.bridge.Promise
import com.facebook.react.bridge.ReactApplicationContext
import com.facebook.react.bridge.ReactContextBaseJavaModule
import com.facebook.react.bridge.ReactMethod

class AudioRouteModule(reactContext: ReactApplicationContext) :
  ReactContextBaseJavaModule(reactContext) {

  private var audioFocusRequest: AudioFocusRequest? = null
  private val focusChangeListener = AudioManager.OnAudioFocusChangeListener { }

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
        startVoiceForegroundService("Team Radio")
        requestVoiceAudioFocus(audioManager)
        audioManager.mode = AudioManager.MODE_IN_COMMUNICATION
        applySpeakerRoute(audioManager, speakerOn)
      } else {
        cleanupAudioRoute(audioManager)
      }

      promise.resolve(true)
    } catch (e: Exception) {
      promise.reject("AUDIO_ROUTE_ERROR", e.message, e)
    }
  }

  override fun invalidate() {
    super.invalidate()
    try {
      val audioManager =
        reactApplicationContext.getSystemService(Context.AUDIO_SERVICE) as? AudioManager
      if (audioManager != null) {
        cleanupAudioRoute(audioManager)
      } else {
        stopVoiceForegroundService()
      }
    } catch (_: Exception) {
      // ignore teardown errors
    }
  }

  private fun cleanupAudioRoute(audioManager: AudioManager) {
    stopVoiceForegroundService()
    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
      audioManager.clearCommunicationDevice()
    } else {
      @Suppress("DEPRECATION")
      if (audioManager.isBluetoothScoOn) {
        audioManager.stopBluetoothSco()
        audioManager.isBluetoothScoOn = false
      }
      @Suppress("DEPRECATION")
      audioManager.isSpeakerphoneOn = false
    }
    abandonVoiceAudioFocus(audioManager)
    audioManager.mode = AudioManager.MODE_NORMAL
  }

  private fun startVoiceForegroundService(roomName: String) {
    try {
      val intent = Intent(reactApplicationContext, VoiceCallForegroundService::class.java).apply {
        action = VoiceCallForegroundService.ACTION_START
        putExtra(VoiceCallForegroundService.EXTRA_ROOM_NAME, roomName)
      }
      if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
        reactApplicationContext.startForegroundService(intent)
      } else {
        reactApplicationContext.startService(intent)
      }
    } catch (_: Exception) {
      // Android 14+ may reject foreground mic service if app is already backgrounded
    }
  }

  private fun stopVoiceForegroundService() {
    try {
      val intent = Intent(reactApplicationContext, VoiceCallForegroundService::class.java).apply {
        action = VoiceCallForegroundService.ACTION_STOP
      }
      reactApplicationContext.stopService(intent)
    } catch (_: Exception) {
      // ignore
    }
  }

  private fun requestVoiceAudioFocus(audioManager: AudioManager) {
    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
      if (audioFocusRequest == null) {
        val attrs = AudioAttributes.Builder()
          .setUsage(AudioAttributes.USAGE_VOICE_COMMUNICATION)
          .setContentType(AudioAttributes.CONTENT_TYPE_SPEECH)
          .build()
        audioFocusRequest = AudioFocusRequest.Builder(AudioManager.AUDIOFOCUS_GAIN_TRANSIENT_EXCLUSIVE)
          .setAudioAttributes(attrs)
          .setOnAudioFocusChangeListener(focusChangeListener)
          .build()
      }
      audioFocusRequest?.let { audioManager.requestAudioFocus(it) }
    } else {
      @Suppress("DEPRECATION")
      audioManager.requestAudioFocus(
        focusChangeListener,
        AudioManager.STREAM_VOICE_CALL,
        AudioManager.AUDIOFOCUS_GAIN_TRANSIENT_EXCLUSIVE
      )
    }
  }

  private fun abandonVoiceAudioFocus(audioManager: AudioManager) {
    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
      audioFocusRequest?.let { audioManager.abandonAudioFocusRequest(it) }
      audioFocusRequest = null
    } else {
      @Suppress("DEPRECATION")
      audioManager.abandonAudioFocus(focusChangeListener)
    }
  }

  private fun applySpeakerRoute(audioManager: AudioManager, speakerOn: Boolean) {
    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
      if (speakerOn) {
        val target = audioManager.availableCommunicationDevices
          .firstOrNull { it.type == AudioDeviceInfo.TYPE_BUILTIN_SPEAKER }
        if (target != null) {
          audioManager.setCommunicationDevice(target)
        }
      } else {
        // Clearing communication device automatically restores Bluetooth/wired headsets or earpiece
        audioManager.clearCommunicationDevice()
      }
    } else {
      @Suppress("DEPRECATION")
      if (!speakerOn && audioManager.isBluetoothScoAvailableOffCall) {
        audioManager.startBluetoothSco()
        audioManager.isBluetoothScoOn = true
      } else if (audioManager.isBluetoothScoOn) {
        audioManager.stopBluetoothSco()
        audioManager.isBluetoothScoOn = false
      }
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
 * Generates and registers native Android AudioRouteModule + VoiceCallForegroundService for
 * WebRTC microphone foreground execution, Audio Focus, and Speakerphone/Bluetooth/Earpiece routing.
 */
module.exports = function withAudioRouteModule(config) {
  config = withAndroidManifest(config, (modConfig) => {
    const app = modConfig.modResults.manifest?.application?.[0];
    if (app) {
      app.service = app.service || [];
      const hasVoiceSvc = app.service.some(
        (s) => s.$?.['android:name'] === '.VoiceCallForegroundService'
      );
      if (!hasVoiceSvc) {
        app.service.push({
          $: {
            'android:name': '.VoiceCallForegroundService',
            'android:exported': 'false',
            'android:foregroundServiceType': 'microphone',
          },
        });
      }
    }
    return modConfig;
  });

  config = withDangerousMod(config, [
    'android',
    async (modConfig) => {
      const pkgDir = path.join(
        modConfig.modRequest.platformProjectRoot,
        'app/src/main/java/in/jgmindustries/fieldforce'
      );
      fs.mkdirSync(pkgDir, { recursive: true });
      fs.writeFileSync(path.join(pkgDir, 'VoiceCallForegroundService.kt'), VOICE_CALL_FG_SERVICE_KT);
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
