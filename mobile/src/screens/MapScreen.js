import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ActivityIndicator,
  Alert,
  AppState,
  Linking,
  StyleSheet,
  Text,
  TouchableOpacity,
  View,
} from 'react-native';
import { WebView } from 'react-native-webview';
import { StatusBar } from 'expo-status-bar';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useFocusEffect } from '@react-navigation/native';
import { Ionicons } from '@expo/vector-icons';
import { useAuth } from '../context/AuthContext';
import { useLiveVoice } from '../context/LiveVoiceContext';
import { apiRequest } from '../services/api';
import { getApiBaseUrl } from '../config/env';
import { getTodayIST } from '../utils/formatters';
import { startReliableForegroundWatch } from '../services/locationFix';
import { buildGoogleMapsNavUrl, haversineMeters } from '../utils/geo';
import { COLORS, RADIUS, SHADOW } from '../theme/tokens';

function buildLeafletHtml(apiBaseUrl) {
  const cleanBase = String(apiBaseUrl || 'https://track.jgmindustries.in').replace(/\/+$/, '');
  return `<!doctype html>
<html>
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0, maximum-scale=1.0, user-scalable=no" />
  <meta name="referrer" content="strict-origin-when-cross-origin" />
  <link rel="stylesheet" href="${cleanBase}/leaflet/leaflet.css" onerror="this.onerror=null;this.href='https://unpkg.com/leaflet@1.9.4/dist/leaflet.css';" />
  <style>
    html, body, #map { margin: 0; padding: 0; width: 100%; height: 100%; background: #0f172a; }
    .agent-pulse {
      position: relative;
      width: 22px;
      height: 22px;
      display: flex;
      align-items: center;
      justify-content: center;
    }
    .agent-pulse::before {
      content: '';
      position: absolute;
      inset: -8px;
      border-radius: 9999px;
      background: rgba(37, 99, 235, 0.3);
      animation: pulse 1.8s ease-out infinite;
    }
    .agent-dot {
      width: 16px;
      height: 16px;
      border-radius: 9999px;
      background: #2563eb;
      border: 3px solid #ffffff;
      box-shadow: 0 2px 8px rgba(0, 0, 0, 0.45);
      position: relative;
      z-index: 2;
    }
    @keyframes pulse {
      0% { transform: scale(0.7); opacity: 0.9; }
      100% { transform: scale(1.8); opacity: 0; }
    }
    .leaflet-control-attribution { font-size: 9px !important; opacity: 0.75; }
  </style>
</head>
<body>
  <div id="map"></div>
  <script src="${cleanBase}/leaflet/leaflet.js"></script>
  <script>
    (function() {
      function postMsg(obj) {
        if (window.ReactNativeWebView && window.ReactNativeWebView.postMessage) {
          window.ReactNativeWebView.postMessage(JSON.stringify(obj));
        }
      }
      window.__initJgmMap = function() {
      if (typeof L === 'undefined') {
        postMsg({ type: 'MAP_ERROR', reason: 'Leaflet library failed to load' });
        return;
      }
      if (window.__jgmMapInitialized) return;
      window.__jgmMapInitialized = true;
      var map = L.map('map', { zoomControl: false }).setView([28.6139, 77.2090], 13);

      var tileLayers = {
        osm: L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', {
          maxZoom: 19,
          attribution: '&copy; OpenStreetMap'
        }),
        streets: L.tileLayer('https://server.arcgisonline.com/ArcGIS/rest/services/World_Street_Map/MapServer/tile/{z}/{y}/{x}', {
          maxZoom: 19,
          attribution: '&copy; Esri Street Map'
        }),
        satellite: L.tileLayer('https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}', {
          maxZoom: 19,
          attribution: '&copy; Esri Satellite'
        })
      };

      var currentLayerKey = 'osm';
      tileLayers[currentLayerKey].addTo(map);

      var geofenceGroup = L.layerGroup().addTo(map);
      var pinGroup = L.layerGroup().addTo(map);
      var agentMarker = null;
      var agentAccCircle = null;
      var hasCenteredOnce = false;
      var lastPins = [];
      var lastAgent = null;

      map.on('click', function() {
        postMsg({ type: 'CLEAR_SELECTION' });
      });

      function makePinIcon(status, selected) {
        var colors = {
          assigned: '#2563eb',
          arrived: '#9333ea',
          completed: '#10b981',
          cancelled: '#64748b'
        };
        var color = colors[status] || '#2563eb';
        var scale = selected ? 'transform:rotate(-45deg) scale(1.22);' : 'transform:rotate(-45deg);';
        return L.divIcon({
          className: '',
          html: '<div style="width:26px;height:26px;border-radius:10px 10px 10px 0;' + scale + 'background:' + color + ';border:2.5px solid #fff;box-shadow:0 3px 10px rgba(0,0,0,0.45);display:flex;align-items:center;justify-content:center;"><div style="width:7px;height:7px;border-radius:9999px;background:#fff;transform:rotate(45deg);"></div></div>',
          iconSize: [26, 26],
          iconAnchor: [13, 26]
        });
      }

      var agentIcon = L.divIcon({
        className: '',
        html: '<div class="agent-pulse"><div class="agent-dot"></div></div>',
        iconSize: [22, 22],
        iconAnchor: [11, 11]
      });

      window.__setTileLayer = function(key) {
        if (!tileLayers[key] || key === currentLayerKey) return;
        map.removeLayer(tileLayers[currentLayerKey]);
        currentLayerKey = key;
        tileLayers[currentLayerKey].addTo(map);
      };

      window.__focusPin = function(lat, lng) {
        if (isFinite(lat) && isFinite(lng)) {
          map.flyTo([lat, lng], 16, { duration: 0.55 });
        }
      };

      window.__centerOnAgent = function() {
        if (lastAgent && isFinite(lastAgent.lat) && isFinite(lastAgent.lng)) {
          map.flyTo([lastAgent.lat, lastAgent.lng], 16, { duration: 0.6 });
        }
      };

      window.__fitAll = function() {
        var pts = [];
        if (lastAgent && isFinite(lastAgent.lat) && isFinite(lastAgent.lng)) {
          pts.push([lastAgent.lat, lastAgent.lng]);
        }
        for (var i = 0; i < lastPins.length; i++) {
          var p = lastPins[i];
          if (isFinite(p.lat) && isFinite(p.lng)) pts.push([p.lat, p.lng]);
        }
        if (pts.length > 1) {
          map.fitBounds(pts, { padding: [55, 55], maxZoom: 16 });
        } else if (pts.length === 1) {
          map.flyTo(pts[0], 15, { duration: 0.6 });
        }
      };

      function escHtml(s) {
        return String(s || '').replace(/[&<>"']/g, function(ch) {
          return ({ '&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;' })[ch] || ch;
        });
      }

      window.__updateAgent = function(agent) {
        if (!agent || !isFinite(agent.lat) || !isFinite(agent.lng)) return;
        lastAgent = agent;
        var pos = [agent.lat, agent.lng];
        if (!agentMarker) {
          agentMarker = L.marker(pos, { icon: agentIcon, zIndexOffset: 1000 }).addTo(map);
        } else {
          agentMarker.setLatLng(pos);
        }
        var acc = isFinite(agent.accuracy) ? Math.min(200, Math.max(8, agent.accuracy)) : 20;
        if (!agentAccCircle) {
          agentAccCircle = L.circle(pos, {
            radius: acc,
            color: '#3b82f6',
            weight: 1,
            fillColor: '#3b82f6',
            fillOpacity: 0.12
          }).addTo(map);
        } else {
          agentAccCircle.setLatLng(pos);
          agentAccCircle.setRadius(acc);
        }
        if (!hasCenteredOnce) {
          hasCenteredOnce = true;
          map.setView(pos, 15);
        }
      };

      window.__updateOverlays = function(payload) {
        if (!payload) return;

        // 1. Render Assigned Geofences (isolated try/catch so one malformed fence never blocks pins)
        geofenceGroup.clearLayers();
        var fences = Array.isArray(payload.geofences) ? payload.geofences : [];
        for (var fIdx = 0; fIdx < fences.length; fIdx++) {
          try {
            var f = fences[fIdx];
            var ring = f && f.geometry && f.geometry.coordinates && f.geometry.coordinates[0];
            if (Array.isArray(ring) && ring.length >= 3) {
              var latlngs = [];
              for (var rIdx = 0; rIdx < ring.length; rIdx++) {
                var pt = ring[rIdx];
                if (Array.isArray(pt) && isFinite(pt[1]) && isFinite(pt[0])) {
                  latlngs.push([pt[1], pt[0]]);
                }
              }
              if (latlngs.length >= 3) {
                L.polygon(latlngs, {
                  color: f.color || '#2563eb',
                  weight: 2,
                  dashArray: '6 5',
                  fillColor: f.color || '#2563eb',
                  fillOpacity: 0.08
                }).bindTooltip(escHtml(f.name || 'Assigned Territory')).addTo(geofenceGroup);
              }
            }
          } catch (fenceErr) {
            // Skip malformed geofence
          }
        }

        // 2. Render Dispatched Pins & 100m Check-In Circles
        pinGroup.clearLayers();
        var pins = Array.isArray(payload.pins) ? payload.pins : [];
        lastPins = pins;
        var selectedId = payload.selectedPinId || null;

        for (var pIdx = 0; pIdx < pins.length; pIdx++) {
          (function(pin) {
            if (!isFinite(pin.lat) || !isFinite(pin.lng)) return;
            var isSelected = pin._id === selectedId;

            if (pin.status === 'assigned' || pin.status === 'arrived') {
              L.circle([pin.lat, pin.lng], {
                radius: 100,
                color: pin.status === 'arrived' ? '#9333ea' : '#2563eb',
                weight: 1.5,
                dashArray: '4 4',
                fillColor: pin.status === 'arrived' ? '#9333ea' : '#2563eb',
                fillOpacity: 0.1
              }).addTo(pinGroup);
            }

            var marker = L.marker([pin.lat, pin.lng], {
              icon: makePinIcon(pin.status, isSelected),
              zIndexOffset: isSelected ? 900 : 500
            }).addTo(pinGroup);

            marker.on('click', function(e) {
              L.DomEvent.stopPropagation(e);
              postMsg({ type: 'SELECT_PIN', pinId: pin._id });
            });
          })(pins[pIdx]);
        }
      };

      postMsg({ type: 'MAP_READY' });
      };
      if (typeof L !== 'undefined') {
        window.__initJgmMap();
      } else {
        var fallbackScript = document.createElement('script');
        fallbackScript.src = 'https://unpkg.com/leaflet@1.9.4/dist/leaflet.js';
        fallbackScript.onload = window.__initJgmMap;
        fallbackScript.onerror = function() {
          postMsg({ type: 'MAP_ERROR', reason: 'Leaflet library failed to load' });
        };
        document.head.appendChild(fallbackScript);
      }
    })();
  </script>
</body>
</html>`;
}

function formatDist(meters) {
  if (!Number.isFinite(meters)) return '—';
  if (meters < 1000) return `${Math.round(meters)} m`;
  return `${(meters / 1000).toFixed(2)} km`;
}

export default function MapScreen({ navigation }) {
  const { subscribePinEvents } = useAuth();
  const { voiceState } = useLiveVoice();
  const insets = useSafeAreaInsets();
  const topInset = Math.max(insets.top, 24);
  const bottomDockOffset = Math.max(insets.bottom, 10) + 78;
  const inLiveVoice = voiceState?.status === 'connected' || voiceState?.status === 'connecting';
  const topControlsOffset = topInset + (inLiveVoice ? 56 : 10);
  const webViewRef = useRef(null);
  const [apiBaseUrl, setApiBaseUrl] = useState('https://track.jgmindustries.in');

  useEffect(() => {
    getApiBaseUrl()
      .then((u) => {
        if (u) setApiBaseUrl(u);
      })
      .catch(() => {});
  }, []);

  const leafletHtml = useMemo(() => buildLeafletHtml(apiBaseUrl), [apiBaseUrl]);

  const [mapReady, setMapReady] = useState(false);
  const [webViewKey, setWebViewKey] = useState(0);
  const [webViewError, setWebViewError] = useState(false);
  const [tileLayer, setTileLayer] = useState('osm');
  const [pins, setPins] = useState([]);
  const [geofences, setGeofences] = useState([]);
  const [agentLoc, setAgentLoc] = useState(null);
  const [gpsError, setGpsError] = useState('');
  const [gpsRetryNonce, setGpsRetryNonce] = useState(0);
  const [selectedPinId, setSelectedPinId] = useState(null);
  const [loading, setLoading] = useState(true);
  const renderCrashCountRef = useRef(0);
  const agentLocRef = useRef(null);
  const gpsErrorRef = useRef('');
  agentLocRef.current = agentLoc;
  gpsErrorRef.current = gpsError;

  const safeInject = useCallback((script) => {
    try {
      webViewRef.current?.injectJavaScript(script);
    } catch {
      // ignore if WebView is recreating or unmounting
    }
  }, []);

  // Fail gracefully if external Leaflet CDN hangs instead of spinning forever
  useEffect(() => {
    if (mapReady || webViewError) return undefined;
    const t = setTimeout(() => {
      setWebViewError(true);
    }, 15000);
    return () => clearTimeout(t);
  }, [mapReady, webViewError, webViewKey]);

  // Recover GPS watcher ONLY when GPS wasn't locked or errored (avoids tearing down live watchers on resume)
  useEffect(() => {
    const sub = AppState.addEventListener('change', (next) => {
      if (next === 'active' && (!agentLocRef.current || gpsErrorRef.current)) {
        setGpsRetryNonce((n) => n + 1);
      }
    });
    return () => sub.remove();
  }, []);

  const loadMapData = useCallback(async () => {
    try {
      const today = getTodayIST();
      const [pinsRes, fencesRes] = await Promise.all([
        apiRequest(`/api/pins?mine=true&date=${today}`),
        apiRequest('/api/geofences?mine=true').catch(() => ({ geofences: [] })),
      ]);
      // Map shows only today's pins (IST) so older dispatches never clutter it
      setPins((pinsRes.pins || []).filter((p) => !p.date || p.date === today));
      setGeofences(fencesRes.geofences || []);
    } catch (err) {
      console.warn('[Map] Failed to load map data:', err.message);
    } finally {
      setLoading(false);
    }
  }, []);

  useFocusEffect(
    useCallback(() => {
      loadMapData();
    }, [loadMapData])
  );

  // Live pin updates from Socket.io (subscriber prevents dropping rapid consecutive dispatches)
  useEffect(() => {
    return subscribePinEvents((evt) => {
      if (!evt?.pin) return;
      if (evt.pin.date && evt.pin.date !== getTodayIST()) return;
      setPins((prev) => {
        const idx = prev.findIndex((p) => p._id === evt.pin._id);
        if (idx === -1) return [evt.pin, ...prev];
        const next = [...prev];
        next[idx] = evt.pin;
        return next;
      });
    });
  }, [subscribePinEvents]);

  // Live GPS watcher ONLY while MapScreen tab is focused (fast indoor Balanced + outdoor High lock)
  useFocusEffect(
    useCallback(() => {
      setGpsError('');
      return startReliableForegroundWatch({
        timeInterval: 4000,
        allowStaleSeed: true,
        promptIfNeeded: true,
        onLocation: (coords) => {
          setGpsError('');
          setAgentLoc({
            lat: coords.latitude,
            lng: coords.longitude,
            accuracy: coords.accuracy,
          });
        },
        onError: (msg) => {
          setGpsError(msg || 'Unable to acquire GPS fix.');
        },
      });
    }, [gpsRetryNonce])
  );

  // Split agent GPS marker updates from pins/geofences so 4s GPS ticks never flicker markers
  useEffect(() => {
    if (!mapReady || !agentLoc) return;
    safeInject(`window.__updateAgent && window.__updateAgent(${JSON.stringify(agentLoc)}); true;`);
  }, [mapReady, agentLoc, safeInject]);

  useEffect(() => {
    if (!mapReady) return;
    const payload = JSON.stringify({ pins, geofences, selectedPinId });
    safeInject(`window.__updateOverlays && window.__updateOverlays(${payload}); true;`);
  }, [mapReady, pins, geofences, selectedPinId, safeInject]);

  // Switch tile layer in WebView
  useEffect(() => {
    if (!mapReady) return;
    safeInject(`window.__setTileLayer && window.__setTileLayer(${JSON.stringify(tileLayer)}); true;`);
  }, [mapReady, tileLayer, safeInject]);

  const selectedPin = useMemo(
    () => pins.find((p) => p._id === selectedPinId) || null,
    [pins, selectedPinId]
  );

  const selectedDistanceM = useMemo(() => {
    if (!selectedPin || !agentLoc) return null;
    return haversineMeters(agentLoc.lat, agentLoc.lng, selectedPin.lat, selectedPin.lng);
  }, [selectedPin, agentLoc]);

  const activePinsCount = useMemo(
    () => pins.filter((p) => p.status === 'assigned' || p.status === 'arrived').length,
    [pins]
  );

  const nextActivePin = useMemo(
    () => pins.find((p) => p.status === 'assigned' || p.status === 'arrived') || null,
    [pins]
  );

  const nextPinDistanceM = useMemo(() => {
    if (!nextActivePin || !agentLoc) return null;
    return haversineMeters(agentLoc.lat, agentLoc.lng, nextActivePin.lat, nextActivePin.lng);
  }, [nextActivePin, agentLoc]);

  function openPinInGoogleMaps(pin) {
    if (!pin) return;
    const url = buildGoogleMapsNavUrl(pin.lat, pin.lng);
    Linking.openURL(url).catch(() => {
      Alert.alert('Google Maps Error', 'Could not open Google Maps on this device.');
    });
  }

  function openCurrentAreaInGoogleMaps() {
    const activePin = pins.find((p) => p.status === 'assigned' || p.status === 'arrived');
    if (activePin) {
      openPinInGoogleMaps(activePin);
      return;
    }
    if (agentLoc) {
      const url = `https://www.google.com/maps/search/?api=1&query=${agentLoc.lat},${agentLoc.lng}`;
      Linking.openURL(url).catch(() => {});
    } else {
      Alert.alert('Waiting for GPS', 'No GPS fix or active pin available yet.');
    }
  }

  function handleWebViewMessage(event) {
    try {
      const msg = JSON.parse(event.nativeEvent.data);
      if (msg.type === 'MAP_READY') {
        setMapReady(true);
        setWebViewError(false);
      } else if (msg.type === 'MAP_ERROR') {
        setMapReady(false);
        setWebViewError(true);
      } else if (msg.type === 'SELECT_PIN' && msg.pinId) {
        setSelectedPinId(msg.pinId);
      } else if (msg.type === 'CLEAR_SELECTION') {
        setSelectedPinId(null);
      }
    } catch {
      // ignore non-JSON message
    }
  }

  return (
    <View style={styles.container}>
      <StatusBar
        style={tileLayer === 'satellite' ? 'light' : 'dark'}
        translucent
        backgroundColor="transparent"
      />
      <WebView
        key={webViewKey}
        ref={webViewRef}
        originWhitelist={['https://*', 'http://*', 'about:blank']}
        source={{ html: leafletHtml, baseUrl: apiBaseUrl }}
        applicationNameForUserAgent="JGMONE/1.0"
        onShouldStartLoadWithRequest={(req) => {
          const url = String(req?.url || '');
          return url === 'about:blank' || url.startsWith(apiBaseUrl) || url.startsWith('https://track.jgmindustries.in');
        }}
        onMessage={handleWebViewMessage}
        onError={() => {
          setMapReady(false);
          setWebViewError(true);
        }}
        onRenderProcessGone={() => {
          setMapReady(false);
          if (renderCrashCountRef.current < 2) {
            renderCrashCountRef.current += 1;
            setWebViewKey((k) => k + 1);
          } else {
            setWebViewError(true);
          }
        }}
        javaScriptEnabled
        domStorageEnabled
        cacheEnabled
        setSupportMultipleWindows={false}
        mixedContentMode="never"
        style={styles.webview}
      />

      {webViewError ? (
        <View style={styles.loaderOverlay}>
          <Ionicons name="cloud-offline-outline" size={32} color="#F59E0B" />
          <Text style={styles.loaderText}>Map failed to load. Check internet connection.</Text>
          <TouchableOpacity
            style={styles.checkInBtn}
            onPress={() => {
              renderCrashCountRef.current = 0;
              setWebViewError(false);
              setMapReady(false);
              setWebViewKey((k) => k + 1);
            }}
          >
            <Text style={styles.checkInBtnText}>Reload Map</Text>
          </TouchableOpacity>
        </View>
      ) : (!mapReady || loading) && (
        <View style={styles.loaderOverlay} pointerEvents="none">
          <ActivityIndicator size="large" color="#F59E0B" />
          <Text style={styles.loaderText}>Loading live map...</Text>
        </View>
      )}

      {/* Top Floating Controls: Tile Style Switcher & Status */}
      <View style={[styles.topControls, { top: topControlsOffset }]}>
        <View style={styles.layerBar}>
          {[
            { key: 'osm', label: 'OSM' },
            { key: 'streets', label: 'Clean' },
            { key: 'satellite', label: 'Satellite' },
          ].map((item) => {
            const active = tileLayer === item.key;
            return (
              <TouchableOpacity
                key={item.key}
                style={[styles.layerBtn, active && styles.layerBtnActive]}
                onPress={() => setTileLayer(item.key)}
              >
                <Text style={[styles.layerBtnText, active && styles.layerBtnTextActive]}>
                  {item.label}
                </Text>
              </TouchableOpacity>
            );
          })}
        </View>

        <TouchableOpacity
          style={styles.statusPill}
          activeOpacity={0.8}
          onPress={() => {
            if (!agentLoc || gpsError) {
              setGpsError('');
              setGpsRetryNonce((n) => n + 1);
            } else {
              safeInject('window.__centerOnAgent && window.__centerOnAgent(); true;');
            }
          }}
        >
          <View
            style={[
              styles.statusDot,
              {
                backgroundColor: gpsError
                  ? COLORS.danger
                  : agentLoc
                    ? '#10B981'
                    : '#F59E0B',
              },
            ]}
          />
          <Text style={styles.statusPillText}>
            {gpsError
              ? 'GPS Off · Tap'
              : agentLoc
                ? `±${Math.round(agentLoc.accuracy || 10)}m · ${activePinsCount} Pin${activePinsCount === 1 ? '' : 's'}`
                : 'Locating...'}
          </Text>
        </TouchableOpacity>
      </View>

      {gpsError ? (
        <View style={[styles.gpsErrorBanner, { top: topControlsOffset + 46 }]}>
          <Ionicons name="warning" size={14} color="#FEF2F2" />
          <Text style={styles.gpsErrorText}>{gpsError}</Text>
        </View>
      ) : null}

      {/* Right Floating Map Action Buttons */}
      <View
        style={[
          styles.fabStack,
          selectedPin
            ? { bottom: bottomDockOffset + 214 }
            : nextActivePin
              ? { bottom: bottomDockOffset + 76 }
              : { bottom: bottomDockOffset },
        ]}
      >
        <TouchableOpacity
          style={styles.fab}
          onPress={() => {
            if (!agentLoc) {
              setGpsRetryNonce((n) => n + 1);
            } else {
              safeInject('window.__centerOnAgent && window.__centerOnAgent(); true;');
            }
          }}
          activeOpacity={0.8}
        >
          <Ionicons name="locate" size={20} color={COLORS.ink} />
        </TouchableOpacity>
        <TouchableOpacity
          style={styles.fab}
          onPress={() => safeInject('window.__fitAll && window.__fitAll(); true;')}
          activeOpacity={0.8}
        >
          <Ionicons name="scan-outline" size={20} color={COLORS.ink} />
        </TouchableOpacity>
        <TouchableOpacity
          style={[styles.fab, styles.fabGoogle]}
          onPress={openCurrentAreaInGoogleMaps}
          activeOpacity={0.8}
        >
          <Ionicons name="navigate" size={19} color={COLORS.white} />
        </TouchableOpacity>
      </View>

      {/* Compact Next Visit Floating Strip when no pin is selected */}
      {!selectedPin && nextActivePin && (
        <TouchableOpacity
          style={[styles.nextVisitBar, { bottom: bottomDockOffset }]}
          activeOpacity={0.88}
          onPress={() => {
            setSelectedPinId(nextActivePin._id);
            const focusLat = Number(nextActivePin.lat);
            const focusLng = Number(nextActivePin.lng);
            if (Number.isFinite(focusLat) && Number.isFinite(focusLng)) {
              safeInject(
                `window.__focusPin && window.__focusPin(${focusLat}, ${focusLng}); true;`
              );
            }
          }}
        >
          <View style={styles.nextVisitIcon}>
            <Ionicons name="location" size={17} color={COLORS.white} />
          </View>
          <View style={{ flex: 1 }}>
            <Text style={styles.nextVisitEyebrow}>
              NEXT VISIT {nextPinDistanceM !== null ? `· ${formatDist(nextPinDistanceM)} AWAY` : ''}
            </Text>
            <Text style={styles.nextVisitTitle} numberOfLines={1}>
              {nextActivePin.title}
            </Text>
          </View>
          <View style={styles.nextVisitChevron}>
            <Ionicons name="chevron-up" size={16} color={COLORS.white} />
          </View>
        </TouchableOpacity>
      )}

      {/* Bottom Selected Pin Action Card */}
      {selectedPin && (
        <View style={[styles.pinSheet, { bottom: bottomDockOffset }]}>
          <View style={styles.sheetHandle} />
          <View style={styles.pinSheetHeader}>
            <View style={{ flex: 1 }}>
              <Text style={styles.pinTitle} numberOfLines={1}>
                {selectedPin.title}
              </Text>
              {selectedPin.address ? (
                <Text style={styles.pinAddress} numberOfLines={1}>
                  {selectedPin.address}
                </Text>
              ) : null}
            </View>
            <TouchableOpacity onPress={() => setSelectedPinId(null)} style={styles.closeSheetBtn}>
              <Ionicons name="close" size={18} color={COLORS.inkSecondary} />
            </TouchableOpacity>
          </View>

          <View style={styles.pinMetaRow}>
            <View style={styles.pinBadgeWrap}>
              <Text style={styles.pinBadge}>{(selectedPin.status || 'assigned').toUpperCase()}</Text>
            </View>
            <View style={styles.pinDistRow}>
              <Ionicons
                name={selectedDistanceM !== null && selectedDistanceM <= 100 ? 'checkmark-circle' : 'walk-outline'}
                size={14}
                color={
                  selectedDistanceM !== null && selectedDistanceM <= 100
                    ? COLORS.emerald
                    : COLORS.inkSecondary
                }
              />
              <Text
                style={[
                  styles.pinDist,
                  selectedDistanceM !== null &&
                    selectedDistanceM <= 100 && { color: COLORS.emerald, fontWeight: '800' },
                ]}
              >
                {selectedDistanceM !== null
                  ? `${formatDist(selectedDistanceM)} away${selectedDistanceM <= 100 ? ' · Inside 100m' : ''}`
                  : 'Calculating distance...'}
              </Text>
            </View>
          </View>

          {selectedDistanceM !== null && (selectedPin.status === 'assigned' || selectedPin.status === 'arrived') && (
            <View style={styles.proxTrack}>
              <View
                style={[
                  styles.proxFill,
                  {
                    width: `${Math.max(8, Math.min(100, Math.round((100 / Math.max(selectedDistanceM, 100)) * 100)))}%`,
                    backgroundColor:
                      selectedDistanceM <= 100
                        ? COLORS.emerald
                        : selectedDistanceM <= 500
                          ? '#F59E0B'
                          : COLORS.cobalt,
                  },
                ]}
              />
            </View>
          )}

          <View style={styles.sheetActions}>
            <TouchableOpacity
              style={styles.googleNavBtn}
              onPress={() => openPinInGoogleMaps(selectedPin)}
              activeOpacity={0.85}
            >
              <Ionicons name="navigate-outline" size={15} color={COLORS.ink} />
              <Text style={styles.googleNavBtnText}>Google Map</Text>
            </TouchableOpacity>

            {(selectedPin.status === 'assigned' || selectedPin.status === 'arrived') && (
              <TouchableOpacity
                style={[
                  styles.checkInBtn,
                  selectedDistanceM !== null && selectedDistanceM <= 100 && styles.checkInBtnReady,
                ]}
                activeOpacity={0.85}
                onPress={() =>
                  navigation.navigate('Pins', {
                    screen: 'CheckIn',
                    params: { pin: selectedPin },
                    initial: false,
                  })
                }
              >
                <Ionicons name="camera-outline" size={15} color={COLORS.white} />
                <Text style={styles.checkInBtnText}>
                  {selectedPin.status === 'assigned' ? 'Check-In' : 'Complete'}
                </Text>
              </TouchableOpacity>
            )}
          </View>
        </View>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: COLORS.chrome },
  webview: { flex: 1, backgroundColor: COLORS.chrome },
  loaderOverlay: {
    ...StyleSheet.absoluteFillObject,
    backgroundColor: 'rgba(11, 19, 32, 0.72)',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
  },
  loaderText: { color: '#E2E8F0', fontSize: 13, fontWeight: '600' },
  topControls: {
    position: 'absolute',
    top: 12,
    left: 12,
    right: 12,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
  },
  layerBar: {
    flexDirection: 'row',
    backgroundColor: 'rgba(255, 255, 255, 0.95)',
    borderRadius: RADIUS.pill,
    padding: 3,
    borderWidth: 1,
    borderColor: COLORS.border,
    ...SHADOW.floating,
  },
  layerBtn: {
    paddingHorizontal: 11,
    paddingVertical: 6.5,
    borderRadius: RADIUS.pill,
  },
  layerBtnActive: {
    backgroundColor: '#16A34A',
  },
  layerBtnText: {
    color: COLORS.inkSecondary,
    fontSize: 11.5,
    fontWeight: '700',
  },
  layerBtnTextActive: {
    color: COLORS.white,
    fontWeight: '700',
  },
  statusPill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    backgroundColor: 'rgba(255, 255, 255, 0.95)',
    borderRadius: RADIUS.pill,
    paddingHorizontal: 12,
    paddingVertical: 7.5,
    borderWidth: 1,
    borderColor: COLORS.border,
    ...SHADOW.floating,
  },
  statusDot: {
    width: 7,
    height: 7,
    borderRadius: 4,
  },
  statusPillText: {
    color: COLORS.ink,
    fontSize: 11.5,
    fontWeight: '700',
    fontVariant: ['tabular-nums'],
  },
  gpsErrorBanner: {
    position: 'absolute',
    top: 56,
    left: 12,
    right: 12,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    backgroundColor: COLORS.danger,
    borderRadius: RADIUS.md,
    paddingHorizontal: 12,
    paddingVertical: 8,
  },
  gpsErrorText: {
    color: '#FEF2F2',
    fontSize: 12,
    fontWeight: '600',
  },
  fabStack: {
    position: 'absolute',
    right: 12,
    bottom: 20,
    gap: 10,
  },
  fab: {
    width: 44,
    height: 44,
    backgroundColor: COLORS.white,
    borderWidth: 1,
    borderColor: COLORS.border,
    borderRadius: 22,
    alignItems: 'center',
    justifyContent: 'center',
    ...SHADOW.floating,
  },
  fabGoogle: {
    backgroundColor: COLORS.emerald,
    borderColor: COLORS.emerald,
  },
  pinSheet: {
    position: 'absolute',
    left: 14,
    right: 14,
    bottom: 92,
    backgroundColor: COLORS.surface,
    borderRadius: 24,
    padding: 18,
    borderWidth: 1,
    borderColor: COLORS.border,
    ...SHADOW.floating,
  },
  pinSheetHeader: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    justifyContent: 'space-between',
    gap: 10,
  },
  pinTitle: {
    color: COLORS.ink,
    fontSize: 16,
    fontWeight: '800',
  },
  pinAddress: {
    color: COLORS.inkMuted,
    fontSize: 12,
    marginTop: 2,
  },
  closeSheetBtn: {
    width: 30,
    height: 30,
    borderRadius: 15,
    backgroundColor: COLORS.surfaceMuted,
    alignItems: 'center',
    justifyContent: 'center',
  },
  pinMetaRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    marginTop: 10,
  },
  pinBadgeWrap: {
    backgroundColor: COLORS.cobaltSoft,
    borderRadius: RADIUS.sm,
    paddingHorizontal: 8,
    paddingVertical: 3,
  },
  pinBadge: {
    color: COLORS.cobalt,
    fontSize: 10,
    fontWeight: '800',
    letterSpacing: 0.4,
  },
  pinDistRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
  },
  pinDist: {
    color: COLORS.inkSecondary,
    fontSize: 12,
    fontWeight: '600',
  },
  sheetActions: {
    flexDirection: 'row',
    gap: 10,
    marginTop: 14,
  },
  googleNavBtn: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    backgroundColor: COLORS.canvas,
    borderWidth: 1,
    borderColor: COLORS.borderStrong,
    borderRadius: 13,
    paddingVertical: 12,
  },
  googleNavBtnText: {
    color: COLORS.ink,
    fontSize: 13,
    fontWeight: '700',
  },
  checkInBtn: {
    flex: 1.25,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    backgroundColor: COLORS.chrome,
    borderRadius: 13,
    paddingVertical: 12,
  },
  checkInBtnReady: {
    backgroundColor: COLORS.emerald,
  },
  checkInBtnText: {
    color: COLORS.white,
    fontSize: 13,
    fontWeight: '700',
  },
  sheetHandle: {
    alignSelf: 'center',
    width: 38,
    height: 4,
    borderRadius: 2,
    backgroundColor: COLORS.borderStrong,
    marginBottom: 10,
  },
  proxTrack: {
    height: 5,
    borderRadius: 3,
    backgroundColor: COLORS.surfaceMuted,
    overflow: 'hidden',
    marginTop: 10,
  },
  proxFill: {
    height: '100%',
    borderRadius: 3,
  },
  nextVisitBar: {
    position: 'absolute',
    left: 14,
    right: 14,
    bottom: 92,
    backgroundColor: 'rgba(9, 15, 27, 0.96)',
    borderRadius: 20,
    borderWidth: 1,
    borderColor: 'rgba(255, 255, 255, 0.12)',
    paddingHorizontal: 14,
    paddingVertical: 12,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    ...SHADOW.floating,
  },
  nextVisitIcon: {
    width: 38,
    height: 38,
    borderRadius: 19,
    backgroundColor: COLORS.cobalt,
    alignItems: 'center',
    justifyContent: 'center',
  },
  nextVisitEyebrow: {
    color: '#93C5FD',
    fontSize: 10,
    fontWeight: '800',
    letterSpacing: 0.8,
  },
  nextVisitTitle: {
    color: COLORS.white,
    fontSize: 14.5,
    fontWeight: '700',
    marginTop: 1,
  },
  nextVisitChevron: {
    width: 30,
    height: 30,
    borderRadius: 15,
    backgroundColor: 'rgba(255,255,255,0.1)',
    alignItems: 'center',
    justifyContent: 'center',
  },
});
