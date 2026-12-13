import React from 'react';
import { Linking, Modal, StyleSheet, Text, TouchableOpacity, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { PRIVACY_POLICY_URL } from '../config/env';
import { COLORS, RADIUS } from '../theme/tokens';

/**
 * Prominent Background Location Disclosure Modal required by Google Play Location Policy
 * before triggering Android's foreground/background location permission dialogs.
 */
export default function LocationDisclosureModal({ visible, onAccept, onDecline }) {
  if (!visible) return null;

  return (
    <Modal visible={visible} transparent animationType="fade" onRequestClose={onDecline}>
      <View style={styles.backdrop}>
        <View style={styles.card}>
          <View style={styles.iconWrap}>
            <Ionicons name="navigate-circle" size={32} color={COLORS.emerald} />
          </View>

          <Text style={styles.title}>Background Location Access</Text>
          <Text style={styles.subtitle}>
            JGM ONE collects location data to enable live shift route tracking, territory geofence
            alerts, and road-snapped mileage calculation even when the app is closed or not in use.
          </Text>

          <View style={styles.bullets}>
            <View style={styles.bulletRow}>
              <Ionicons name="checkmark-circle" size={16} color={COLORS.emerald} />
              <Text style={styles.bulletText}>
                Active strictly from Punch-In until Punch-Out during your work shift.
              </Text>
            </View>
            <View style={styles.bulletRow}>
              <Ionicons name="checkmark-circle" size={16} color={COLORS.emerald} />
              <Text style={styles.bulletText}>
                Stops immediately when you end your shift on Punch-Out.
              </Text>
            </View>
            <View style={styles.bulletRow}>
              <Ionicons name="checkmark-circle" size={16} color={COLORS.emerald} />
              <Text style={styles.bulletText}>
                Never used for advertising or sold to third parties.
              </Text>
            </View>
          </View>

          <TouchableOpacity
            onPress={() => Linking.openURL(PRIVACY_POLICY_URL).catch(() => {})}
            style={styles.policyLink}
            activeOpacity={0.7}
          >
            <Text style={styles.policyLinkText}>Read Privacy Policy</Text>
          </TouchableOpacity>

          <TouchableOpacity style={styles.primaryBtn} onPress={onAccept} activeOpacity={0.85}>
            <Text style={styles.primaryBtnText}>Allow &amp; Continue</Text>
          </TouchableOpacity>

          <TouchableOpacity style={styles.secondaryBtn} onPress={onDecline} activeOpacity={0.7}>
            <Text style={styles.secondaryBtnText}>Not Now</Text>
          </TouchableOpacity>
        </View>
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  backdrop: {
    flex: 1,
    backgroundColor: 'rgba(15, 23, 42, 0.58)',
    alignItems: 'center',
    justifyContent: 'center',
    padding: 22,
  },
  card: {
    width: '100%',
    maxWidth: 370,
    backgroundColor: COLORS.surface,
    borderRadius: RADIUS.xl || 24,
    padding: 22,
    borderWidth: 1,
    borderColor: COLORS.border,
  },
  iconWrap: {
    width: 56,
    height: 56,
    borderRadius: 18,
    backgroundColor: '#ECFDF5',
    alignItems: 'center',
    justifyContent: 'center',
    alignSelf: 'center',
    marginBottom: 14,
  },
  title: {
    fontSize: 18,
    fontWeight: '800',
    color: COLORS.ink,
    textAlign: 'center',
  },
  subtitle: {
    marginTop: 10,
    fontSize: 13.5,
    lineHeight: 20,
    color: COLORS.inkSecondary,
    textAlign: 'center',
  },
  bullets: {
    marginTop: 14,
    backgroundColor: COLORS.canvas,
    borderRadius: 14,
    padding: 12,
    gap: 8,
    borderWidth: 1,
    borderColor: COLORS.border,
  },
  bulletRow: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: 8,
  },
  bulletText: {
    flex: 1,
    fontSize: 12.5,
    lineHeight: 17,
    color: COLORS.inkSecondary,
    fontWeight: '500',
  },
  policyLink: {
    alignSelf: 'center',
    marginTop: 12,
    paddingVertical: 4,
  },
  policyLinkText: {
    fontSize: 12.5,
    fontWeight: '700',
    color: COLORS.emerald,
    textDecorationLine: 'underline',
  },
  primaryBtn: {
    marginTop: 14,
    width: '100%',
    backgroundColor: COLORS.emerald,
    borderRadius: 14,
    paddingVertical: 13,
    alignItems: 'center',
  },
  primaryBtnText: {
    color: COLORS.white,
    fontSize: 14,
    fontWeight: '800',
  },
  secondaryBtn: {
    marginTop: 8,
    width: '100%',
    paddingVertical: 10,
    alignItems: 'center',
  },
  secondaryBtnText: {
    color: COLORS.inkMuted,
    fontSize: 13,
    fontWeight: '600',
  },
});
