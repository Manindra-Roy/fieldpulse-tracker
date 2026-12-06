import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  FlatList,
  RefreshControl,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import { StatusBar } from 'expo-status-bar';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useFocusEffect } from '@react-navigation/native';
import { Ionicons } from '@expo/vector-icons';
import { apiRequest } from '../services/api';
import { useAuth } from '../context/AuthContext';
import PinCard from '../components/PinCard';
import { SlidingSegment, triggerSmoothLayout } from '../components/SmoothUI';
import { COLORS, RADIUS } from '../theme/tokens';

export default function PinsScreen({ navigation }) {
  const { subscribePinEvents } = useAuth();
  const insets = useSafeAreaInsets();
  const topInset = Math.max(insets.top, 24);

  const [pins, setPins] = useState([]);
  const [loading, setLoading] = useState(true);
  const [filter, setFilter] = useState('active'); // active | completed | all

  const loadPins = useCallback(async () => {
    setLoading(true);
    try {
      const data = await apiRequest('/api/pins?mine=true');
      setPins(data.pins || []);
    } catch (err) {
      console.warn('[Pins] Fetch error:', err.message);
    } finally {
      setLoading(false);
    }
  }, []);

  useFocusEffect(
    useCallback(() => {
      loadPins();
    }, [loadPins])
  );

  useEffect(() => {
    return subscribePinEvents((evt) => {
      if (!evt?.pin) return;
      setPins((prev) => {
        const idx = prev.findIndex((p) => p._id === evt.pin._id);
        if (idx === -1) return [evt.pin, ...prev];
        const next = [...prev];
        next[idx] = evt.pin;
        return next;
      });
    });
  }, [subscribePinEvents]);

  const counts = useMemo(() => {
    let active = 0;
    let completed = 0;
    for (const p of pins) {
      if (p.status === 'assigned' || p.status === 'arrived') active += 1;
      else if (p.status === 'completed') completed += 1;
    }
    return { active, completed, all: pins.length };
  }, [pins]);

  const visiblePins = useMemo(() => {
    if (filter === 'active') {
      return pins.filter((p) => p.status === 'assigned' || p.status === 'arrived');
    }
    if (filter === 'completed') {
      return pins.filter((p) => p.status === 'completed');
    }
    return pins;
  }, [pins, filter]);

  return (
    <View style={styles.container}>
      <StatusBar style="dark" backgroundColor={COLORS.canvas} />

      {/* Clean Editorial Header */}
      <View style={[styles.pageHeader, { paddingTop: topInset + 14 }]}>
        <View style={styles.titleRow}>
          <View>
            <Text style={styles.pageTitle}>Field Pins</Text>
            <Text style={styles.pageSub}>
              {counts.active > 0
                ? `${counts.active} visit${counts.active === 1 ? '' : 's'} remaining today`
                : 'All assigned visits completed'}
            </Text>
          </View>
          {counts.active > 0 ? (
            <View style={styles.countBadge}>
              <Text style={styles.countBadgeText}>{counts.active} active</Text>
            </View>
          ) : null}
        </View>

        <View style={styles.segmentWrap}>
          <SlidingSegment
            selectedKey={filter}
            onSelect={(key) => {
              triggerSmoothLayout();
              setFilter(key);
            }}
            options={[
              { key: 'active', label: `Active (${counts.active})` },
              { key: 'completed', label: `Done (${counts.completed})` },
              { key: 'all', label: `All (${counts.all})` },
            ]}
          />
        </View>
      </View>

      <FlatList
        data={visiblePins}
        keyExtractor={(item) => item._id}
        contentContainerStyle={styles.list}
        showsVerticalScrollIndicator={false}
        refreshControl={<RefreshControl refreshing={loading} onRefresh={loadPins} />}
        renderItem={({ item }) => (
          <PinCard
            pin={item}
            onOpenCheckIn={(pin) => navigation.navigate('CheckIn', { pin })}
          />
        )}
        ListEmptyComponent={
          !loading ? (
            <View style={styles.empty}>
              <View style={styles.emptyIcon}>
                <Ionicons
                  name={filter === 'completed' ? 'checkmark-done-outline' : 'location-outline'}
                  size={28}
                  color={COLORS.inkMuted}
                />
              </View>
              <Text style={styles.emptyTitle}>
                {filter === 'active'
                  ? 'No Active Visits'
                  : filter === 'completed'
                    ? 'No Completed Visits Yet'
                    : 'No Dispatched Pins Yet'}
              </Text>
              <Text style={styles.emptySub}>
                {filter === 'active' && counts.completed > 0
                  ? 'Great work! Switch to Done or All to review your completed visits.'
                  : 'Locations dispatched by your guider will appear here automatically.'}
              </Text>
            </View>
          ) : null
        }
      />
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: COLORS.canvas,
  },
  pageHeader: {
    paddingHorizontal: 18,
    paddingBottom: 12,
    backgroundColor: COLORS.canvas,
  },
  titleRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 10,
  },
  pageTitle: {
    fontSize: 28,
    fontWeight: '800',
    color: COLORS.ink,
    letterSpacing: -0.6,
  },
  pageSub: {
    marginTop: 2,
    fontSize: 13,
    fontWeight: '500',
    color: COLORS.inkMuted,
  },
  countBadge: {
    backgroundColor: COLORS.cobaltSoft,
    paddingHorizontal: 11,
    paddingVertical: 5,
    borderRadius: RADIUS.pill,
  },
  countBadgeText: {
    color: COLORS.cobalt,
    fontSize: 12,
    fontWeight: '700',
  },
  segmentWrap: {
    marginTop: 14,
  },
  list: {
    paddingHorizontal: 18,
    paddingTop: 4,
    paddingBottom: 112,
  },
  empty: {
    marginTop: 68,
    alignItems: 'center',
    paddingHorizontal: 28,
  },
  emptyIcon: {
    width: 62,
    height: 62,
    borderRadius: 31,
    backgroundColor: COLORS.surface,
    borderWidth: 1,
    borderColor: COLORS.border,
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: 14,
  },
  emptyTitle: {
    fontSize: 17,
    fontWeight: '800',
    color: COLORS.ink,
    letterSpacing: -0.2,
  },
  emptySub: {
    marginTop: 6,
    fontSize: 13.5,
    color: COLORS.inkMuted,
    textAlign: 'center',
    lineHeight: 20,
  },
});
