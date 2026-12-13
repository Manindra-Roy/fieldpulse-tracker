import { Platform, Linking } from 'react-native';
import * as Device from 'expo-device';
import * as IntentLauncher from 'expo-intent-launcher';
import { ANDROID_PACKAGE_NAME, IS_PLAYSTORE_BUILD } from '../config/env';

const AGGRESSIVE_OEMS = ['xiaomi', 'redmi', 'poco', 'vivo', 'oppo', 'realme', 'oneplus', 'huawei', 'samsung'];

export function getOemBatteryProfile() {
  const brand = (Device.brand || Device.manufacturer || '').toLowerCase();
  const isAggressiveOem = Platform.OS === 'android' && AGGRESSIVE_OEMS.some((oem) => brand.includes(oem));

  return {
    brand: Device.brand || Device.manufacturer || 'Android',
    model: Device.modelName || '',
    isAggressiveOem,
    guidance: isAggressiveOem
      ? `Your ${Device.brand || 'Android'} device aggressively kills background GPS services. Set JGM ONE battery mode to "Unrestricted" / "No Restrictions" and enable Autostart.`
      : 'Disable Android Battery Optimization for JGM ONE to ensure uninterrupted background shift GPS.',
  };
}

export async function openBatteryOptimizationSettings() {
  if (Platform.OS !== 'android') return;

  if (!IS_PLAYSTORE_BUILD) {
    try {
      // Request direct exemption dialog for this package on direct APK builds
      await IntentLauncher.startActivityAsync(
        IntentLauncher.ActivityAction.REQUEST_IGNORE_BATTERY_OPTIMIZATIONS,
        {
          data: `package:${ANDROID_PACKAGE_NAME}`,
        }
      );
      return;
    } catch {
      // fall through to general settings
    }
  }

  try {
    // Google Play compliant: open system Battery Optimization settings without REQUEST_IGNORE_BATTERY_OPTIMIZATIONS
    await IntentLauncher.startActivityAsync(
      IntentLauncher.ActivityAction.IGNORE_BATTERY_OPTIMIZATION_SETTINGS
    );
  } catch {
    await openAppDetailsSettings();
  }
}

export async function openAppDetailsSettings() {
  if (Platform.OS !== 'android') {
    await Linking.openSettings();
    return;
  }
  try {
    await IntentLauncher.startActivityAsync(
      IntentLauncher.ActivityAction.APPLICATION_DETAILS_SETTINGS,
      {
        data: `package:${ANDROID_PACKAGE_NAME}`,
      }
    );
  } catch {
    await Linking.openSettings();
  }
}
