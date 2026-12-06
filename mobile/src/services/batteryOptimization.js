import { Platform, Linking } from 'react-native';
import * as Device from 'expo-device';
import * as IntentLauncher from 'expo-intent-launcher';
import { ANDROID_PACKAGE_NAME } from '../config/env';

const AGGRESSIVE_OEMS = ['xiaomi', 'redmi', 'poco', 'vivo', 'oppo', 'realme', 'oneplus', 'huawei', 'samsung'];

export function getOemBatteryProfile() {
  const brand = (Device.brand || Device.manufacturer || '').toLowerCase();
  const isAggressiveOem = Platform.OS === 'android' && AGGRESSIVE_OEMS.some((oem) => brand.includes(oem));

  return {
    brand: Device.brand || Device.manufacturer || 'Android',
    model: Device.modelName || '',
    isAggressiveOem,
    guidance: isAggressiveOem
      ? `Your ${Device.brand || 'Android'} device aggressively kills background GPS services. Set JGM FieldForce battery mode to "Unrestricted" / "No Restrictions" and enable Autostart.`
      : 'Disable Android Battery Optimization for JGM FieldForce to ensure uninterrupted background shift GPS.',
  };
}

export async function openBatteryOptimizationSettings() {
  if (Platform.OS !== 'android') return;

  try {
    // Request direct exemption dialog for this package
    await IntentLauncher.startActivityAsync(
      IntentLauncher.ActivityAction.REQUEST_IGNORE_BATTERY_OPTIMIZATIONS,
      {
        data: `package:${ANDROID_PACKAGE_NAME}`,
      }
    );
  } catch {
    try {
      // Fallback to general Battery Optimization list
      await IntentLauncher.startActivityAsync(
        IntentLauncher.ActivityAction.IGNORE_BATTERY_OPTIMIZATION_SETTINGS
      );
    } catch {
      await Linking.openSettings();
    }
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
