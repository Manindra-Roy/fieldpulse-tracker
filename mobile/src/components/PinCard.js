import React from 'react';
import { Alert, Linking, StyleSheet, Text, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { buildGoogleMapsNavUrl } from '../utils/geo';
import { formatTimeIST } from '../utils/formatters';
import { ScalePressable } from './SmoothUI';
import { COLORS, RADIUS, SHADOW } from '../theme/tokens';

const STATUS_COLORS = {
  assigned: { bg: COLORS.cobaltSoft, text: COLORS.cobalt, border: '#BFDBFE', bar: COLORS.cobalt },
  arrived: { bg: '#F3E8FF', text: '#7E22CE', border: '#E9D5FF', bar: '#9333EA' },
  completed: { bg: COLORS.emeraldSoft, text: COLORS.emerald, border: '#A7F3D0', bar: COLORS.emerald },
  cancelled: { bg: COLORS.surfaceMuted, text: COLORS.inkSecondary, border: COLORS.border, bar: COLORS.inkSubtle },
};

export default function PinCard({ pin, onOpenCheckIn }) {
  const badge = STATUS_COLORS[pin.status] || STATUS_COLORS.assigned;
  const isUrgent = pin.priority === 'urgent' || pin.priority === 'high';

  function openGoogleMaps() {
    const url = buildGoogleMapsNavUrl(pin.lat, pin.lng);
    Linking.openURL(url).catch(() => {
      Alert.alert('Google Maps Error', 'Could not open Google Maps on this device.');
    });
  }

  return (
    <View style={styles.card}>
      <View style={styles.header}>
        <View style={styles.titleRow}>
          <View style={[styles.pinIconWrap, { backgroundColor: badge.bg }]}>
            <Ionicons name="location" size={14} color={badge.text} />
          </View>
          <Text style={styles.title} numberOfLines={1}>
            {pin.title}
          </Text>
        </View>
        <View style={[styles.badge, { backgroundColor: badge.bg, borderColor: badge.border }]}>
          <View style={[styles.badgeDot, { backgroundColor: badge.bar }]} />
          <Text style={[styles.badgeText, { color: badge.text }]}>
            {(pin.status || 'assigned').toUpperCase()}
          </Text>
        </View>
      </View>

      {pin.address ? <Text style={styles.address}>{pin.address}</Text> : null}
      {pin.notes ? (
        <View style={styles.notesBox}>
          <Text style={styles.notes}>{pin.notes}</Text>
        </View>
      ) : null}

      <View style={styles.metaRow}>
        <Ionicons name="time-outline" size={12} color={COLORS.inkSubtle} />
        <Text style={styles.meta}>Dispatched {formatTimeIST(pin.dispatchedAt)}</Text>
        <View style={[styles.priorityPill, isUrgent && styles.priorityPillUrgent]}>
          <Text style={[styles.priorityText, isUrgent && styles.priorityTextUrgent]}>
            {(pin.priority || 'normal').toUpperCase()}
          </Text>
        </View>
      </View>

      {pin.status === 'completed' ? (
        <View style={styles.outcomeBox}>
          <Ionicons name="checkmark-circle" size={15} color={COLORS.emerald} />
          <Text style={styles.outcomeText}>
            {pin.leadName
              ? `${pin.leadName} · ${pin.outcome || 'Completed'}`
              : `Photo & GPS Verified · ${pin.outcome || 'Completed'}`}
          </Text>
        </View>
      ) : null}

      {(pin.status === 'assigned' || pin.status === 'arrived') && (
        <View style={styles.actions}>
          <ScalePressable style={styles.navBtn} onPress={openGoogleMaps} scaleTo={0.97}>
            <Ionicons name="navigate-outline" size={15} color={COLORS.ink} />
            <Text style={styles.navBtnText}>Google Map</Text>
          </ScalePressable>
          <ScalePressable
            style={styles.checkBtn}
            onPress={() => onOpenCheckIn(pin)}
            scaleTo={0.97}
          >
            <Ionicons
              name={pin.status === 'assigned' ? 'camera-outline' : 'checkmark-done-outline'}
              size={15}
              color={COLORS.white}
            />
            <Text style={styles.checkBtnText}>
              {pin.status === 'assigned' ? 'Check-In (100m)' : 'Complete Visit'}
            </Text>
          </ScalePressable>
        </View>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  card: {
    backgroundColor: COLORS.surface,
    borderRadius: 20,
    padding: 16,
    marginBottom: 12,
    borderWidth: 1,
    borderColor: COLORS.border,
    ...SHADOW.card,
  },
  pinIconWrap: {
    width: 30,
    height: 30,
    borderRadius: 10,
    alignItems: 'center',
    justifyContent: 'center',
  },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
  },
  titleRow: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  title: {
    flex: 1,
    fontSize: 15.5,
    fontWeight: '700',
    color: COLORS.ink,
    letterSpacing: -0.2,
  },
  badge: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    paddingHorizontal: 9,
    paddingVertical: 4,
    borderRadius: RADIUS.pill,
    borderWidth: 1,
  },
  badgeDot: {
    width: 6,
    height: 6,
    borderRadius: 3,
  },
  badgeText: {
    fontSize: 10,
    fontWeight: '800',
    letterSpacing: 0.4,
  },
  address: {
    marginTop: 6,
    fontSize: 13,
    color: COLORS.inkSecondary,
    lineHeight: 18,
  },
  notesBox: {
    marginTop: 7,
    backgroundColor: COLORS.canvas,
    borderRadius: RADIUS.sm,
    paddingHorizontal: 10,
    paddingVertical: 7,
    borderWidth: 1,
    borderColor: COLORS.border,
  },
  notes: {
    fontSize: 12,
    color: COLORS.inkSecondary,
    lineHeight: 17,
  },
  metaRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    marginTop: 9,
  },
  meta: {
    fontSize: 11,
    color: COLORS.inkMuted,
    fontWeight: '600',
    flex: 1,
  },
  priorityPill: {
    backgroundColor: COLORS.surfaceMuted,
    borderRadius: 6,
    paddingHorizontal: 7,
    paddingVertical: 2,
  },
  priorityPillUrgent: {
    backgroundColor: COLORS.dangerLight,
  },
  priorityText: {
    fontSize: 9,
    fontWeight: '800',
    color: COLORS.inkSecondary,
    letterSpacing: 0.4,
  },
  priorityTextUrgent: {
    color: COLORS.danger,
  },
  outcomeBox: {
    marginTop: 10,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    backgroundColor: COLORS.emeraldSoft,
    borderWidth: 1,
    borderColor: '#A7F3D0',
    padding: 9,
    borderRadius: RADIUS.md,
  },
  outcomeText: {
    fontSize: 12,
    color: '#065F46',
    fontWeight: '600',
    flex: 1,
  },
  actions: {
    flexDirection: 'row',
    gap: 10,
    marginTop: 14,
  },
  navBtn: {
    flex: 1,
    height: 44,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    backgroundColor: COLORS.surfaceMuted,
    borderRadius: 13,
  },
  navBtnText: {
    color: COLORS.ink,
    fontWeight: '700',
    fontSize: 13.5,
  },
  checkBtn: {
    flex: 1.25,
    height: 44,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    backgroundColor: COLORS.chrome,
    borderRadius: 13,
  },
  checkBtnText: {
    color: COLORS.white,
    fontWeight: '700',
    fontSize: 13.5,
  },
});
