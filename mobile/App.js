import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Animated, Easing, StyleSheet, Text, TouchableOpacity, View } from 'react-native';
import { StatusBar } from 'expo-status-bar';
import * as Font from 'expo-font';
import * as Notifications from 'expo-notifications';
import { SafeAreaProvider, useSafeAreaInsets } from 'react-native-safe-area-context';
import { createNavigationContainerRef, NavigationContainer } from '@react-navigation/native';
import { createBottomTabNavigator } from '@react-navigation/bottom-tabs';
import { createNativeStackNavigator } from '@react-navigation/native-stack';
import { Ionicons } from '@expo/vector-icons';

// Must be imported at top-level so TaskManager.defineTask registers on headless boot
import './src/services/locationTask';

import { AuthProvider, useAuth } from './src/context/AuthContext';
import { LiveVoiceProvider, useLiveVoice } from './src/context/LiveVoiceContext';
import LiveVoiceHud from './src/components/LiveVoiceHud';
import AnimatedSplash from './src/components/AnimatedSplash';
import AppUpdateModal from './src/components/AppUpdateModal';
import FloatingTabBar from './src/components/FloatingTabBar';
import LoginScreen from './src/screens/LoginScreen';
import HomeScreen from './src/screens/HomeScreen';
import MapScreen from './src/screens/MapScreen';
import PinsScreen from './src/screens/PinsScreen';
import CheckInScreen from './src/screens/CheckInScreen';
import ChatScreen from './src/screens/ChatScreen';
import ProfileScreen from './src/screens/ProfileScreen';
import { COLORS } from './src/theme/tokens';

const Tab = createBottomTabNavigator();
const Stack = createNativeStackNavigator();
const navigationRef = createNavigationContainerRef();

function PinsStack() {
  return (
    <Stack.Navigator>
      <Stack.Screen
        name="PinsList"
        component={PinsScreen}
        options={{ headerShown: false }}
      />
      <Stack.Screen
        name="CheckIn"
        component={CheckInScreen}
        options={{
          title: 'Site Check-In',
          headerStyle: { backgroundColor: COLORS.surface },
          headerTintColor: COLORS.ink,
          headerTitleStyle: { fontWeight: '700', fontSize: 16.5 },
          headerShadowVisible: false,
        }}
      />
    </Stack.Navigator>
  );
}

function MainTabs() {
  const { activeSpeaker, nowPlayingVoice, clearNowPlayingVoice } = useAuth();
  const { voiceState } = useLiveVoice();
  const insets = useSafeAreaInsets();
  const topInset = Math.max(insets.top, 24);
  const inLiveVoice = voiceState.status === 'connected' || voiceState.status === 'connecting';

  return (
    <View style={{ flex: 1, backgroundColor: COLORS.canvas }}>
      <LiveVoiceHud
        topInset={topInset}
        onPressOpen={() => {
          if (navigationRef.isReady()) {
            navigationRef.navigate('Chat', { tab: 'voice', ts: Date.now() });
          }
        }}
      />
      {!inLiveVoice && activeSpeaker && (
        <View style={[styles.liveRadioBanner, { paddingTop: topInset + 6 }]}>
          <Ionicons name="radio" size={15} color={COLORS.white} />
          <Text style={styles.liveRadioText} numberOfLines={1}>
            {activeSpeaker.isBroadcast
              ? `TEAM BROADCAST · ${activeSpeaker.fromName} speaking`
              : `LIVE VOICE · ${activeSpeaker.fromName} speaking`}
          </Text>
        </View>
      )}
      {!inLiveVoice && !activeSpeaker && nowPlayingVoice && (
        <View style={[styles.playingBanner, { paddingTop: topInset + 6 }]}>
          <View style={styles.playingLeft}>
            <Ionicons name="volume-high" size={15} color={COLORS.white} />
            <Text style={styles.playingText} numberOfLines={1}>
              {nowPlayingVoice.isBroadcast
                ? `Broadcast · ${nowPlayingVoice.senderName || 'Operations'}`
                : `Voice · ${nowPlayingVoice.senderName || 'Operations'}`}
            </Text>
          </View>
          <TouchableOpacity onPress={clearNowPlayingVoice} style={styles.stopPlayBtn}>
            <Ionicons name="stop" size={12} color={COLORS.white} />
            <Text style={styles.stopPlayText}>Stop</Text>
          </TouchableOpacity>
        </View>
      )}
      <Tab.Navigator
        tabBar={(props) => <FloatingTabBar {...props} />}
        screenOptions={{
          headerShown: false,
          animation: 'none',
        }}
      >
        <Tab.Screen name="Shift" component={HomeScreen} options={{ title: 'Home' }} />
        <Tab.Screen name="Map" component={MapScreen} options={{ title: 'Map' }} />
        <Tab.Screen name="Pins" component={PinsStack} options={{ title: 'Pins' }} />
        <Tab.Screen name="Chat" component={ChatScreen} options={{ title: 'Radio' }} />
        <Tab.Screen name="Profile" component={ProfileScreen} options={{ title: 'Profile' }} />
      </Tab.Navigator>
    </View>
  );
}

function RootNavigator({ fontsReady }) {
  const { user, loading } = useAuth();
  const [splashVisible, setSplashVisible] = useState(true);
  const [navReady, setNavReady] = useState(false);
  const appTranslateY = useRef(new Animated.Value(12)).current;
  const authOpacity = useRef(new Animated.Value(1)).current;
  const prevAuthStateRef = useRef(Boolean(user));
  const handledNotifIdRef = useRef(null);
  const pendingNotifRef = useRef(null);
  const userId = user?.id || null;

  const dispatchNotificationRoute = useCallback((response) => {
    const id = response?.notification?.request?.identifier || null;
    if (id && handledNotifIdRef.current === id) return;
    if (!navigationRef.isReady()) {
      pendingNotifRef.current = response;
      return;
    }
    if (id) handledNotifIdRef.current = id;
    pendingNotifRef.current = null;
    const remoteData = response?.notification?.request?.trigger?.remoteMessage?.data || {};
    const contentData = response?.notification?.request?.content?.data || {};
    const data = { ...remoteData, ...contentData };
    if (data.type === 'PIN_DISPATCHED' || data.type === 'PIN_CANCELLED' || data.pinId) {
      navigationRef.navigate('Pins');
    } else if (
      data.type === 'CHAT_MESSAGE' ||
      data.type === 'VOICE_MESSAGE' ||
      data.type === 'VOICE_BROADCAST'
    ) {
      const peerId =
        typeof data.senderId === 'string' && data.senderId.trim() ? data.senderId.trim() : null;
      const peerName =
        typeof data.senderName === 'string' && data.senderName.trim() ? data.senderName.trim() : null;
      const peerRole =
        typeof data.senderRole === 'string' && data.senderRole.trim() ? data.senderRole.trim() : null;
      navigationRef.navigate('Chat', {
        tab: 'chat',
        peerId,
        peerName,
        peerRole,
        ts: Date.now(),
      });
    }
  }, []);

  useEffect(() => {
    if (!userId) {
      pendingNotifRef.current = null;
      return undefined;
    }

    const sub = Notifications.addNotificationResponseReceivedListener(dispatchNotificationRoute);
    Notifications.getLastNotificationResponseAsync()
      .then((last) => {
        if (last) dispatchNotificationRoute(last);
      })
      .catch(() => {});

    return () => sub.remove();
  }, [userId, dispatchNotificationRoute]);

  useEffect(() => {
    if (userId && navReady && pendingNotifRef.current) {
      dispatchNotificationRoute(pendingNotifRef.current);
    }
  }, [userId, navReady, dispatchNotificationRoute]);

  useEffect(() => {
    const isSignedIn = Boolean(user);
    if (!splashVisible && prevAuthStateRef.current !== isSignedIn) {
      authOpacity.setValue(0.35);
      Animated.timing(authOpacity, {
        toValue: 1,
        duration: 240,
        easing: Easing.out(Easing.cubic),
        useNativeDriver: true,
      }).start();
    }
    prevAuthStateRef.current = isSignedIn;
  }, [user, splashVisible, authOpacity]);

  const handleSplashExitStart = useCallback(() => {
    Animated.timing(appTranslateY, {
      toValue: 0,
      duration: 360,
      easing: Easing.bezier(0.16, 1, 0.3, 1),
      useNativeDriver: true,
    }).start();
  }, [appTranslateY]);

  const handleSplashFinish = useCallback(() => {
    setSplashVisible(false);
  }, []);

  const appReady = !loading && fontsReady;

  return (
    <View style={styles.rootShell}>
      {!loading ? (
        <Animated.View
          style={[
            styles.rootContent,
            { opacity: authOpacity, transform: [{ translateY: appTranslateY }] },
          ]}
        >
          <NavigationContainer ref={navigationRef} onReady={() => setNavReady(true)}>
            {user ? <MainTabs /> : <LoginScreen />}
          </NavigationContainer>
        </Animated.View>
      ) : null}

      {splashVisible ? (
        <AnimatedSplash
          ready={appReady}
          onExitStart={handleSplashExitStart}
          onFinish={handleSplashFinish}
        />
      ) : null}

      {!loading && !splashVisible ? <AppUpdateModal /> : null}
    </View>
  );
}

class AppErrorBoundary extends React.Component {
  constructor(props) {
    super(props);
    this.state = { hasError: false, message: '' };
  }

  static getDerivedStateFromError(error) {
    return { hasError: true, message: error?.message || 'Unexpected app error' };
  }

  componentDidCatch(error) {
    console.error('[AppErrorBoundary]', error);
  }

  render() {
    if (this.state.hasError) {
      return (
        <View style={styles.errorWrap}>
          <Ionicons name="warning-outline" size={38} color="#F59E0B" />
          <Text style={styles.errorTitle}>Something went wrong</Text>
          <Text style={styles.errorSub}>{this.state.message}</Text>
          <TouchableOpacity
            style={styles.retryBtn}
            onPress={() => this.setState({ hasError: false, message: '' })}
          >
            <Text style={styles.retryBtnText}>Reload Screen</Text>
          </TouchableOpacity>
        </View>
      );
    }
    return this.props.children;
  }
}

export default function App() {
  const [fontsReady, setFontsReady] = useState(false);

  useEffect(() => {
    let active = true;
    Font.loadAsync(Ionicons.font)
      .catch(() => {})
      .finally(() => {
        if (active) setFontsReady(true);
      });
    return () => {
      active = false;
    };
  }, []);

  return (
    <SafeAreaProvider>
      <AppErrorBoundary>
        <AuthProvider>
          <LiveVoiceProvider>
            <RootNavigator fontsReady={fontsReady} />
          </LiveVoiceProvider>
        </AuthProvider>
      </AppErrorBoundary>
    </SafeAreaProvider>
  );
}

const styles = StyleSheet.create({
  rootShell: {
    flex: 1,
    backgroundColor: '#FFFFFF',
  },
  rootContent: {
    flex: 1,
  },
  tabIconWrap: {
    alignItems: 'center',
    justifyContent: 'center',
    width: 40,
    height: 28,
    position: 'relative',
  },
  tabActiveDot: {
    position: 'absolute',
    top: -6,
    width: 18,
    height: 3,
    borderRadius: 2,
    backgroundColor: COLORS.ink,
  },
  liveRadioBanner: {
    backgroundColor: COLORS.emerald,
    paddingTop: 36,
    paddingBottom: 9,
    paddingHorizontal: 14,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
  },
  liveRadioText: {
    color: COLORS.white,
    fontSize: 12,
    fontWeight: '800',
    letterSpacing: 0.3,
  },
  playingBanner: {
    backgroundColor: COLORS.chromeElevated,
    borderBottomWidth: 1,
    borderBottomColor: COLORS.chromeBorder,
    paddingTop: 36,
    paddingBottom: 9,
    paddingHorizontal: 14,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  playingLeft: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    flex: 1,
    marginRight: 10,
  },
  playingText: {
    color: COLORS.white,
    fontSize: 12,
    fontWeight: '700',
    flex: 1,
  },
  stopPlayBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    backgroundColor: 'rgba(255,255,255,0.14)',
    borderRadius: 8,
    paddingHorizontal: 10,
    paddingVertical: 5,
  },
  stopPlayText: {
    color: COLORS.white,
    fontSize: 11,
    fontWeight: '700',
  },
  errorWrap: {
    flex: 1,
    backgroundColor: COLORS.chrome,
    alignItems: 'center',
    justifyContent: 'center',
    padding: 24,
  },
  errorTitle: {
    color: COLORS.white,
    fontSize: 18,
    fontWeight: '800',
    marginTop: 12,
  },
  errorSub: {
    color: COLORS.chromeMuted,
    fontSize: 13,
    textAlign: 'center',
    marginTop: 8,
  },
  retryBtn: {
    marginTop: 20,
    backgroundColor: COLORS.white,
    borderRadius: 12,
    paddingHorizontal: 20,
    paddingVertical: 12,
  },
  retryBtnText: {
    color: COLORS.chrome,
    fontWeight: '800',
    fontSize: 14,
  },
});
