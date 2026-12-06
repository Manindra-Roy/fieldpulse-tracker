import React from 'react';
import { Modal, StyleSheet, Text, TouchableOpacity, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import {
  getOemBatteryProfile,
  openAppDetailsSettings,
  openBatteryOptimizationSettings,
} from '../services/batteryOptimization';
import { COLORS, RADIUS } from '../theme/tokens';

export default function BatteryWarningModal({ visible, onClose }) {
  const profile = getOemBatteryProfile();

  return (
    <Modal visible={visible} transparent animationType="fade" onRequestClose={onClose}>
      <View style={styles.backdrop}>
        <View style={styles.card}>
          <View style={styles.badgeRow}>
            <View style={styles.badgeIcon}>
              <Ionicons name="battery-charging" size={16} color={COLORS.amber} />
            </View>
            <Text style={styles.badge}>ANDROID BATTERY SAFEGUARD</Text>
          </View>

          <Text style={styles.title}>Keep GPS Alive on {profile.brand}</Text>
          <Text style={styles.body}>{profile.guidance}</Text>

          <View style={styles.steps}>
            <Text style={styles.step}>1. Tap "Disable Battery Optimization" below.</Text>
            <Text style={styles.step}>2. Choose "Unrestricted" or "Don't optimize".</Text>
            <Text style={styles.step}>3. Enable Background Location ("Allow all the time").</Text>
          </View>

          <TouchableOpacity
            style={styles.primaryBtn}
            onPress={openBatteryOptimizationSettings}
            activeOpacity={0.8}
          >
            <Ionicons name="settings-outline" size={16} color={COLORS.chrome} />
            <Text style={styles.primaryBtnText}>Disable Battery Optimization</Text>
          </TouchableOpacity>

          <TouchableOpacity
            style={styles.secondaryBtn}
            onPress={openAppDetailsSettings}
            activeOpacity={0.8}
          >
            <Ionicons name="phone-portrait-outline" size={16} color={COLORS.white} />
            <Text style={styles.secondaryBtnText}>Open App Info & Autostart</Text>
          </TouchableOpacity>

          <TouchableOpacity style={styles.dismissBtn} onPress={onClose}>
            <Text style={styles.dismissText}>I Have Configured This</Text>
          </TouchableOpacity>
        </View>
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  backdrop: {
    flex: 1,
    backgroundColor: 'rgba(11, 19, 32, 0.78)',
    justifyContent: 'center',
    padding: 20,
  },
  card: {
    backgroundColor: COLORS.chrome,
    borderRadius: RADIUS.xl,
    padding: 20,
    borderWidth: 1,
    borderColor: COLORS.chromeBorder,
  },
  badgeRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  badgeIcon: {
    width: 28,
    height: 28,
    borderRadius: 8,
    backgroundColor: 'rgba(217, 119, 6, 0.16)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  badge: {
    color: '#FCD34D',
    fontSize: 11,
    fontWeight: '800',
    letterSpacing: 1,
  },
  title: {
    color: COLORS.white,
    fontSize: 18,
    fontWeight: '700',
    marginTop: 12,
  },
  body: {
    color: '#CBD5E1',
    fontSize: 13,
    lineHeight: 19,
    marginTop: 6,
  },
  steps: {
    marginTop: 14,
    backgroundColor: COLORS.chromeElevated,
    borderRadius: RADIUS.md,
    borderWidth: 1,
    borderColor: COLORS.chromeBorder,
    padding: 12,
    gap: 6,
  },
  step: {
    color: '#E2E8F0',
    fontSize: 12,
    lineHeight: 18,
  },
  primaryBtn: {
    marginTop: 16,
    backgroundColor: '#F59E0B',
    borderRadius: RADIUS.md,
    paddingVertical: 13,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
  },
  primaryBtnText: {
    color: COLORS.chrome,
    fontWeight: '800',
    fontSize: 14,
  },
  secondaryBtn: {
    marginTop: 10,
    backgroundColor: COLORS.chromeElevated,
    borderWidth: 1,
    borderColor: COLORS.chromeBorder,
    borderRadius: RADIUS.md,
    paddingVertical: 12,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
  },
  secondaryBtnText: {
    color: COLORS.white,
    fontWeight: '600',
    fontSize: 13,
  },
  dismissBtn: {
    marginTop: 12,
    alignItems: 'center',
    paddingVertical: 6,
  },
  dismissText: {
    color: COLORS.chromeMuted,
    fontSize: 12,
    fontWeight: '600',
  },
});
