import React, { useEffect, useRef, useState } from 'react';
import {
  ActivityIndicator,
  Animated,
  Easing,
  Image,
  KeyboardAvoidingView,
  Linking,
  Modal,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  TouchableOpacity,
  View,
} from 'react-native';
import { StatusBar } from 'expo-status-bar';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Ionicons } from '@expo/vector-icons';
import { useAuth } from '../context/AuthContext';
import {
  ALLOW_SERVER_URL_OVERRIDE,
  API_BASE_URL,
  getApiBaseUrl,
  setServerUrlOverride,
} from '../config/env';
import { FadeSlideView, PulsingDot, ScalePressable, triggerSmoothLayout } from '../components/SmoothUI';

const BRAND_GREEN = '#16A34A';
const BRAND_GREEN_DARK = '#15803D';
const BRAND_GREEN_SOFT = '#F0FDF4';
const BRAND_GREEN_BORDER = '#BBF7D0';
const TERRACOTTA = '#C2571A';
const TERRACOTTA_SOFT = '#FFF7ED';

function formatPhoneSpaced(digits) {
  const clean = String(digits || '').replace(/\D/g, '').slice(0, 10);
  if (clean.length <= 5) return clean;
  return `${clean.slice(0, 5)} ${clean.slice(5)}`;
}

function BlinkingCaret() {
  const op = useRef(new Animated.Value(1)).current;
  useEffect(() => {
    const loop = Animated.loop(
      Animated.sequence([
        Animated.timing(op, { toValue: 0, duration: 480, useNativeDriver: true }),
        Animated.timing(op, { toValue: 1, duration: 480, useNativeDriver: true }),
      ])
    );
    loop.start();
    return () => loop.stop();
  }, [op]);
  return <Animated.View style={[styles.otpCaret, { opacity: op }]} />;
}

/**
 * Tiny animated equalizer bars for the floating "Live Voice" chip on the hero canvas.
 */
function MiniVoiceBars() {
  const b1 = useRef(new Animated.Value(0.4)).current;
  const b2 = useRef(new Animated.Value(0.9)).current;
  const b3 = useRef(new Animated.Value(0.5)).current;

  useEffect(() => {
    const wave = (val, dur, lo, hi) =>
      Animated.loop(
        Animated.sequence([
          Animated.timing(val, { toValue: hi, duration: dur, easing: Easing.inOut(Easing.ease), useNativeDriver: true }),
          Animated.timing(val, { toValue: lo, duration: dur, easing: Easing.inOut(Easing.ease), useNativeDriver: true }),
        ])
      );
    const anims = [
      wave(b1, 420, 0.3, 1),
      wave(b2, 340, 0.35, 1),
      wave(b3, 480, 0.25, 0.95),
    ];
    anims.forEach((a) => a.start());
    return () => anims.forEach((a) => a.stop());
  }, [b1, b2, b3]);

  return (
    <View style={styles.miniEqRow}>
      {[b1, b2, b3].map((v, i) => (
        <Animated.View key={i} style={[styles.miniEqBar, { transform: [{ scaleY: v }] }]} />
      ))}
    </View>
  );
}

/**
 * Creative bright interactive "Live Field Canvas" hero illustration (100% native driver).
 * Visually tells JGM FieldForce's story — live GPS telemetry, geo check-ins & team voice —
 * floating softly over a crisp sunlit botanical-sage map grid.
 */
function CreativeFieldHero({ topInset, onLogoPress }) {
  const floatA = useRef(new Animated.Value(0)).current;
  const floatB = useRef(new Animated.Value(0)).current;
  const floatC = useRef(new Animated.Value(0)).current;
  const hubBob = useRef(new Animated.Value(0)).current;
  const radarRing = useRef(new Animated.Value(0)).current;

  useEffect(() => {
    const makeFloat = (val, dur, delayMs) =>
      Animated.loop(
        Animated.sequence([
          Animated.delay(delayMs),
          Animated.timing(val, { toValue: 1, duration: dur, easing: Easing.inOut(Easing.sin), useNativeDriver: true }),
          Animated.timing(val, { toValue: 0, duration: dur, easing: Easing.inOut(Easing.sin), useNativeDriver: true }),
        ])
      );

    const a1 = makeFloat(floatA, 2200, 0);
    const a2 = makeFloat(floatB, 2600, 350);
    const a3 = makeFloat(floatC, 2400, 600);
    const a4 = makeFloat(hubBob, 2000, 150);
    const a5 = Animated.loop(
      Animated.timing(radarRing, {
        toValue: 1,
        duration: 2400,
        easing: Easing.out(Easing.quad),
        useNativeDriver: true,
      })
    );

    a1.start();
    a2.start();
    a3.start();
    a4.start();
    a5.start();

    return () => {
      a1.stop();
      a2.stop();
      a3.stop();
      a4.stop();
      a5.stop();
    };
  }, [floatA, floatB, floatC, hubBob, radarRing]);

  const chipAY = floatA.interpolate({ inputRange: [0, 1], outputRange: [0, -7] });
  const chipBY = floatB.interpolate({ inputRange: [0, 1], outputRange: [0, 7] });
  const chipCY = floatC.interpolate({ inputRange: [0, 1], outputRange: [0, -6] });
  const hubY = hubBob.interpolate({ inputRange: [0, 1], outputRange: [0, -5] });
  const rScale = radarRing.interpolate({ inputRange: [0, 1], outputRange: [0.85, 2.25] });
  const rOpacity = radarRing.interpolate({ inputRange: [0, 0.35, 1], outputRange: [0.45, 0.2, 0] });

  return (
    <View style={[styles.heroStage, { paddingTop: topInset + 18 }]}>
      {/* Stylized Light Architectural Map Grid */}
      <View pointerEvents="none" style={styles.mapGridLayer}>
        <View style={[styles.gridLineH, { top: '26%' }]} />
        <View style={[styles.gridLineH, { top: '54%' }]} />
        <View style={[styles.gridLineH, { top: '80%' }]} />
        <View style={[styles.gridLineV, { left: '22%' }]} />
        <View style={[styles.gridLineV, { left: '50%' }]} />
        <View style={[styles.gridLineV, { left: '78%' }]} />
        {/* Stylized Diagonal Route Ribbon */}
        <View style={styles.routeRoadA} />
        <View style={styles.routeRoadB} />
        {/* Soft Warm Sunlight Accent Glow */}
        <View style={styles.sunGlow} />
      </View>

      {/* Top Subtle Brand Eyebrow */}
      <View style={styles.topEyebrowPill}>
        <View style={styles.eyebrowDot} />
        <Text style={styles.topEyebrowText}>JGM INDUSTRIES · FIELD PARTNER</Text>
      </View>

      {/* Living Center Visual Stage */}
      <View style={styles.stagePlayground}>
        {/* Floating Chip 1: Live GPS Distance (Top Left) */}
        <Animated.View
          style={[
            styles.floatChip,
            styles.chipTopLeft,
            { transform: [{ translateY: chipAY }] },
          ]}
        >
          <View style={styles.chipIconGreen}>
            <PulsingDot active size={6} color={BRAND_GREEN} />
          </View>
          <View>
            <Text style={styles.chipTitle}>Live GPS</Text>
            <Text style={styles.chipSub}>Auto-mileage</Text>
          </View>
        </Animated.View>

        {/* Floating Chip 2: Geo Check-In Verified (Top Right) */}
        <Animated.View
          style={[
            styles.floatChip,
            styles.chipTopRight,
            { transform: [{ translateY: chipBY }] },
          ]}
        >
          <View style={styles.chipIconWarm}>
            <Ionicons name="location" size={13} color={TERRACOTTA} />
          </View>
          <View>
            <Text style={styles.chipTitle}>100m Check-In</Text>
            <Text style={styles.chipSub}>Photo verified</Text>
          </View>
        </Animated.View>

        {/* Center JGM Beacon Medallion with Expanding Sonar Ring */}
        <View style={styles.centerBeaconArea}>
          <Animated.View
            style={[
              styles.beaconRadar,
              { transform: [{ scale: rScale }], opacity: rOpacity },
            ]}
          />
          <Animated.View style={{ transform: [{ translateY: hubY }] }}>
            <Pressable onPress={onLogoPress} style={styles.centerCard}>
              <Image
                source={require('../../assets/jgm-logo.png')}
                style={styles.centerLogo}
                resizeMode="contain"
              />
            </Pressable>
          </Animated.View>
        </View>

        {/* Floating Chip 3: Live Voice (Bottom Right) */}
        <Animated.View
          style={[
            styles.floatChip,
            styles.chipBottomRight,
            { transform: [{ translateY: chipCY }] },
          ]}
        >
          <View style={styles.chipIconGreen}>
            <MiniVoiceBars />
          </View>
          <View>
            <Text style={styles.chipTitle}>Team Voice</Text>
            <Text style={styles.chipSub}>Instant radio</Text>
          </View>
        </Animated.View>

        {/* Subtle Route Pin Node (Bottom Left) */}
        <Animated.View
          style={[
            styles.miniPinBubble,
            styles.chipBottomLeft,
            { transform: [{ translateY: chipBY }] },
          ]}
        >
          <Ionicons name="checkmark-circle" size={14} color={BRAND_GREEN} />
          <Text style={styles.miniPinText}>Shift Ready</Text>
        </Animated.View>
      </View>
    </View>
  );
}

export default function LoginScreen() {
  const { login, requestOtp, verifyOtp } = useAuth();
  const insets = useSafeAreaInsets();

  const [step, setStep] = useState('phone'); // 'phone' | 'otp' | 'email'
  const [phoneDigits, setPhoneDigits] = useState('');
  const [phoneFocused, setPhoneFocused] = useState(false);
  const [otpDigits, setOtpDigits] = useState('');
  const [otpMeta, setOtpMeta] = useState(null);
  const [resendSec, setResendSec] = useState(0);

  const [email, setEmail] = useState('');
  const [emailFocused, setEmailFocused] = useState(false);
  const [password, setPassword] = useState('');
  const [pwdFocused, setPwdFocused] = useState(false);
  const [showPassword, setShowPassword] = useState(false);

  // Hidden developer endpoint modal (5 taps on JGM logo)
  const [serverUrl, setServerUrl] = useState(API_BASE_URL);
  const [draftServerUrl, setDraftServerUrl] = useState(API_BASE_URL);
  const [devModalOpen, setDevModalOpen] = useState(false);
  const logoTapCountRef = useRef(0);
  const logoTapTimerRef = useRef(null);

  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);

  const otpInputRef = useRef(null);
  const autoVerifyLockRef = useRef(false);

  useEffect(() => {
    getApiBaseUrl().then((active) => {
      setServerUrl(active);
      setDraftServerUrl(active);
    });
    return () => {
      if (logoTapTimerRef.current) clearTimeout(logoTapTimerRef.current);
    };
  }, []);

  useEffect(() => {
    if (resendSec <= 0) return undefined;
    const t = setInterval(() => {
      setResendSec((prev) => (prev <= 1 ? 0 : prev - 1));
    }, 1000);
    return () => clearInterval(t);
  }, [resendSec]);

  useEffect(() => {
    if (step === 'otp') {
      const t = setTimeout(() => otpInputRef.current?.focus(), 220);
      return () => clearTimeout(t);
    }
    return undefined;
  }, [step]);

  function setSmoothError(msg) {
    triggerSmoothLayout();
    setError(msg);
  }

  function handleLogoPress() {
    if (!ALLOW_SERVER_URL_OVERRIDE) return;
    logoTapCountRef.current += 1;
    if (logoTapTimerRef.current) clearTimeout(logoTapTimerRef.current);
    if (logoTapCountRef.current >= 5) {
      logoTapCountRef.current = 0;
      setDraftServerUrl(serverUrl);
      setDevModalOpen(true);
      return;
    }
    logoTapTimerRef.current = setTimeout(() => {
      logoTapCountRef.current = 0;
    }, 1500);
  }

  async function handleSaveServerUrl() {
    const cleaned = draftServerUrl.trim();
    if (cleaned && !/^https?:\/\/.+/i.test(cleaned)) {
      setSmoothError('Server URL must start with http:// or https://');
      return;
    }
    try {
      const saved = await setServerUrlOverride(cleaned);
      setServerUrl(saved);
      setDraftServerUrl(saved);
      setDevModalOpen(false);
      setSmoothError('');
    } catch (err) {
      setSmoothError(err.message || 'Could not save server URL');
    }
  }

  async function handleRequestOtp() {
    const clean = phoneDigits.replace(/\D/g, '');
    if (!/^[6-9]\d{9}$/.test(clean)) {
      setSmoothError('Enter a valid 10-digit mobile number.');
      return;
    }
    setLoading(true);
    setSmoothError('');
    try {
      const res = await requestOtp(clean);
      setOtpMeta(res);
      setOtpDigits('');
      autoVerifyLockRef.current = false;
      setResendSec(res.resendAfterSec || 30);
      setStep('otp');
    } catch (err) {
      const retrySec = err?.payload?.resendAfterSec ?? err?.data?.resendAfterSec;
      if (retrySec) {
        setResendSec(retrySec);
      }
      setSmoothError(err.message || 'Unable to send OTP. Check your connection.');
    } finally {
      setLoading(false);
    }
  }

  async function handleVerifyOtp(codeOverride) {
    const code = String(codeOverride ?? otpDigits).replace(/\D/g, '');
    if (code.length !== 6) {
      setSmoothError('Enter the 6-digit verification code.');
      return;
    }
    if (loading) return;
    setLoading(true);
    setSmoothError('');
    try {
      await verifyOtp(phoneDigits, code);
    } catch (err) {
      autoVerifyLockRef.current = false;
      setSmoothError(err.message || 'Incorrect OTP. Please try again.');
    } finally {
      setLoading(false);
    }
  }

  function handleOtpChange(val) {
    const clean = String(val || '').replace(/\D/g, '').slice(0, 6);
    setOtpDigits(clean);
    if (error) setSmoothError('');
    if (clean.length === 6 && !autoVerifyLockRef.current) {
      autoVerifyLockRef.current = true;
      handleVerifyOtp(clean);
    } else if (clean.length < 6) {
      autoVerifyLockRef.current = false;
    }
  }

  async function handleEmailLogin() {
    if (!email.trim() || !password) {
      setSmoothError('Enter your work email and password.');
      return;
    }
    setLoading(true);
    setSmoothError('');
    try {
      await login(email.trim(), password);
    } catch (err) {
      setSmoothError(err.message || 'Invalid email or password.');
    } finally {
      setLoading(false);
    }
  }

  const isPhoneValid = /^[6-9]\d{9}$/.test(phoneDigits);
  const topInset = Math.max(insets.top, 24);
  const bottomInset = Math.max(insets.bottom, 18);

  return (
    <View style={[styles.root, step !== 'phone' && styles.rootWhite]}>
      <StatusBar
        style="dark"
        backgroundColor={step === 'phone' ? '#F3FAF2' : '#FFFFFF'}
      />

      <KeyboardAvoidingView
        behavior={Platform.OS === 'ios' ? 'padding' : 'height'}
        style={{ flex: 1 }}
      >
        {step === 'phone' ? (
          <ScrollView
            contentContainerStyle={styles.phoneScroll}
            keyboardShouldPersistTaps="handled"
            showsVerticalScrollIndicator={false}
            bounces={false}
          >
            {/* Creative Bright Animated Live Field Canvas */}
            <CreativeFieldHero topInset={topInset} onLogoPress={handleLogoPress} />

            {/* Sculpted Pure-White Sign-In Sheet */}
            <FadeSlideView
              key="phone-sheet"
              offsetY={18}
              duration={320}
              style={[styles.whiteSheet, { paddingBottom: bottomInset + 14 }]}
            >
              <View style={styles.sheetHandle} />

              <Text style={styles.sheetHeading}>Welcome, Partner</Text>
              <Text style={styles.sheetSub}>
                Sign in with your mobile number to start your shift
              </Text>

              <View
                style={[
                  styles.phoneField,
                  phoneFocused && styles.phoneFieldFocused,
                  isPhoneValid && styles.phoneFieldValid,
                ]}
              >
                <View style={styles.prefixPill}>
                  <Text style={styles.prefixFlag}>IN</Text>
                  <Text style={styles.prefixText}>+91</Text>
                </View>

                <TextInput
                  style={styles.phoneInput}
                  value={formatPhoneSpaced(phoneDigits)}
                  onChangeText={(txt) => {
                    let digits = String(txt || '').replace(/\D/g, '');
                    if (digits.length > 10 && digits.startsWith('91')) {
                      digits = digits.slice(2);
                    } else if (digits.length > 10 && digits.startsWith('0')) {
                      digits = digits.slice(1);
                    }
                    setPhoneDigits(digits.slice(0, 10));
                    if (error) setSmoothError('');
                  }}
                  onFocus={() => setPhoneFocused(true)}
                  onBlur={() => setPhoneFocused(false)}
                  placeholder="98765 43210"
                  placeholderTextColor="#9CA3AF"
                  keyboardType="number-pad"
                  maxLength={16}
                  autoComplete="tel"
                  returnKeyType="done"
                  onSubmitEditing={() => {
                    if (isPhoneValid && !loading) handleRequestOtp();
                  }}
                />

                {isPhoneValid ? (
                  <Ionicons name="checkmark-circle" size={22} color={BRAND_GREEN} />
                ) : phoneDigits.length > 0 ? (
                  <View style={styles.digitCountBadge}>
                    <Text style={styles.digitCountText}>{phoneDigits.length}/10</Text>
                  </View>
                ) : null}
              </View>

              {error ? (
                <View style={styles.errorRow}>
                  <Ionicons name="alert-circle" size={16} color="#DC2626" />
                  <Text style={styles.errorText}>{error}</Text>
                </View>
              ) : null}

              <ScalePressable
                style={[
                  styles.ctaBtn,
                  isPhoneValid ? styles.ctaBtnActive : styles.ctaBtnDisabled,
                  loading && { opacity: 0.78 },
                ]}
                onPress={handleRequestOtp}
                disabled={!isPhoneValid || loading}
              >
                {loading ? (
                  <ActivityIndicator color="#FFFFFF" />
                ) : (
                  <View style={styles.ctaInner}>
                    <Text
                      style={[
                        styles.ctaBtnText,
                        !isPhoneValid && styles.ctaBtnTextDisabled,
                      ]}
                    >
                      Continue with OTP
                    </Text>
                    <Ionicons
                      name="arrow-forward"
                      size={17}
                      color={isPhoneValid ? '#FFFFFF' : '#9CA3AF'}
                    />
                  </View>
                )}
              </ScalePressable>

              {/* Clean Subtle Work Email Toggle */}
              <TouchableOpacity
                style={styles.emailToggleBtn}
                onPress={() => {
                  setSmoothError('');
                  setStep('email');
                }}
                activeOpacity={0.7}
              >
                <Ionicons name="mail-outline" size={16} color="#4B5563" />
                <Text style={styles.emailToggleText}>Use Work Email &amp; Password</Text>
              </TouchableOpacity>

              <View style={styles.flexSpacer} />

              <View style={styles.footerRow}>
                <Ionicons name="shield-checkmark-outline" size={13} color="#9CA3AF" />
                <Text style={styles.footerText}>JGM Industries · Authorized Field Personnel</Text>
              </View>
              <TouchableOpacity
                style={styles.architectRow}
                onPress={() => Linking.openURL('https://manindra.in').catch(() => {})}
                activeOpacity={0.7}
              >
                <Text style={styles.architectText}>
                  Architected by <Text style={styles.architectLink}>manindra.in</Text>
                </Text>
              </TouchableOpacity>
            </FadeSlideView>
          </ScrollView>
        ) : step === 'otp' ? (
          <ScrollView
            contentContainerStyle={[
              styles.subPageScroll,
              { paddingTop: topInset + 14, paddingBottom: bottomInset + 16 },
            ]}
            keyboardShouldPersistTaps="handled"
            showsVerticalScrollIndicator={false}
          >
            <FadeSlideView key="otp-step" offsetX={20} offsetY={0} duration={260} style={{ flex: 1 }}>
              <View style={styles.subTopBar}>
                <TouchableOpacity
                  style={styles.backCircleBtn}
                  onPress={() => {
                    setStep('phone');
                    setOtpDigits('');
                    setSmoothError('');
                  }}
                  activeOpacity={0.75}
                >
                  <Ionicons name="arrow-back" size={20} color="#111827" />
                </TouchableOpacity>

                <View style={styles.stepPill}>
                  <Text style={styles.stepPillText}>Step 2 of 2</Text>
                </View>
              </View>

              <View style={styles.subIconBadge}>
                <Ionicons name="shield-checkmark" size={24} color={BRAND_GREEN} />
              </View>

              <Text style={styles.subTitle}>Verify OTP</Text>
              <View style={styles.sentRow}>
                <Text style={styles.subDesc}>
                  {otpMeta?.deliveryMode === 'email' && otpMeta?.maskedEmail
                    ? `Code sent to ${otpMeta.maskedEmail}`
                    : `Code sent to +91 ${formatPhoneSpaced(phoneDigits)}`}
                </Text>
                <TouchableOpacity
                  onPress={() => {
                    setStep('phone');
                    setOtpDigits('');
                    setSmoothError('');
                  }}
                >
                  <Text style={styles.editLink}>Change</Text>
                </TouchableOpacity>
              </View>

              {otpMeta?.userName ? (
                <View style={styles.namePill}>
                  <Ionicons name="person-circle" size={17} color={BRAND_GREEN} />
                  <Text style={styles.namePillText}>Hi, {otpMeta.userName}</Text>
                </View>
              ) : null}

              <Pressable
                style={styles.otpRow}
                onPress={() => otpInputRef.current?.focus()}
              >
                <TextInput
                  ref={otpInputRef}
                  value={otpDigits}
                  onChangeText={handleOtpChange}
                  keyboardType="number-pad"
                  maxLength={6}
                  autoComplete="sms-otp"
                  textContentType="oneTimeCode"
                  caretHidden
                  style={styles.hiddenOtpInput}
                />
                {[0, 1, 2, 3, 4, 5].map((idx) => {
                  const char = otpDigits[idx] || '';
                  const isActive = idx === otpDigits.length;
                  const isComplete = otpDigits.length === 6;
                  return (
                    <View
                      key={idx}
                      style={[
                        styles.otpCell,
                        char ? styles.otpCellFilled : null,
                        isActive ? styles.otpCellActive : null,
                        isComplete ? styles.otpCellComplete : null,
                      ]}
                    >
                      {char ? (
                        <Text style={styles.otpDigit}>{char}</Text>
                      ) : isActive ? (
                        <BlinkingCaret />
                      ) : null}
                    </View>
                  );
                })}
              </Pressable>

              {otpMeta?.devOtp ? (
                <ScalePressable
                  style={styles.testOtpPill}
                  onPress={() => handleOtpChange(otpMeta.devOtp)}
                >
                  <Ionicons name="key-outline" size={14} color={BRAND_GREEN_DARK} />
                  <Text style={styles.testOtpText}>
                    OTP: <Text style={styles.testOtpCode}>{otpMeta.devOtp}</Text> · Tap to fill
                  </Text>
                </ScalePressable>
              ) : null}

              {error ? (
                <View style={styles.errorRow}>
                  <Ionicons name="alert-circle" size={16} color="#DC2626" />
                  <Text style={styles.errorText}>{error}</Text>
                </View>
              ) : null}

              <View style={styles.resendRow}>
                {resendSec > 0 ? (
                  <Text style={styles.resendMuted}>Resend OTP in {resendSec}s</Text>
                ) : (
                  <TouchableOpacity onPress={handleRequestOtp} disabled={loading}>
                    <Text style={styles.resendAction}>Resend OTP</Text>
                  </TouchableOpacity>
                )}
              </View>

              <View style={styles.flexSpacer} />

              <ScalePressable
                style={[
                  styles.ctaBtn,
                  otpDigits.length === 6 ? styles.ctaBtnActive : styles.ctaBtnDisabled,
                  loading && { opacity: 0.78 },
                ]}
                onPress={() => handleVerifyOtp()}
                disabled={otpDigits.length !== 6 || loading}
              >
                {loading ? (
                  <ActivityIndicator color="#FFFFFF" />
                ) : (
                  <Text
                    style={[
                      styles.ctaBtnText,
                      otpDigits.length !== 6 && styles.ctaBtnTextDisabled,
                    ]}
                  >
                    Verify &amp; Start Shift
                  </Text>
                )}
              </ScalePressable>
            </FadeSlideView>
          </ScrollView>
        ) : (
          <ScrollView
            contentContainerStyle={[
              styles.subPageScroll,
              { paddingTop: topInset + 14, paddingBottom: bottomInset + 16 },
            ]}
            keyboardShouldPersistTaps="handled"
            showsVerticalScrollIndicator={false}
          >
            <FadeSlideView key="email-step" offsetX={20} offsetY={0} duration={260} style={{ flex: 1 }}>
              <View style={styles.subTopBar}>
                <TouchableOpacity
                  style={styles.backCircleBtn}
                  onPress={() => {
                    setSmoothError('');
                    setStep('phone');
                  }}
                  activeOpacity={0.75}
                >
                  <Ionicons name="arrow-back" size={20} color="#111827" />
                </TouchableOpacity>
              </View>

              <View style={styles.subIconBadge}>
                <Ionicons name="mail" size={22} color={BRAND_GREEN} />
              </View>

              <Text style={styles.subTitle}>Work Email</Text>
              <Text style={styles.subDesc}>
                Sign in with your JGM Industries credentials
              </Text>

              <Text style={styles.fieldLabel}>Email address</Text>
              <View style={[styles.textField, emailFocused && styles.textFieldFocused]}>
                <Ionicons name="mail-outline" size={18} color={emailFocused ? BRAND_GREEN : '#9CA3AF'} />
                <TextInput
                  style={styles.textInput}
                  value={email}
                  onChangeText={(v) => {
                    setEmail(v);
                    if (error) setSmoothError('');
                  }}
                  onFocus={() => setEmailFocused(true)}
                  onBlur={() => setEmailFocused(false)}
                  placeholder="name@jgmindustries.in"
                  placeholderTextColor="#9CA3AF"
                  autoCapitalize="none"
                  autoCorrect={false}
                  keyboardType="email-address"
                />
              </View>

              <Text style={styles.fieldLabel}>Password</Text>
              <View style={[styles.textField, pwdFocused && styles.textFieldFocused]}>
                <Ionicons name="lock-closed-outline" size={18} color={pwdFocused ? BRAND_GREEN : '#9CA3AF'} />
                <TextInput
                  style={styles.textInput}
                  value={password}
                  onChangeText={(v) => {
                    setPassword(v);
                    if (error) setSmoothError('');
                  }}
                  onFocus={() => setPwdFocused(true)}
                  onBlur={() => setPwdFocused(false)}
                  placeholder="Enter password"
                  placeholderTextColor="#9CA3AF"
                  secureTextEntry={!showPassword}
                />
                <TouchableOpacity
                  onPress={() => setShowPassword((v) => !v)}
                  hitSlop={{ top: 10, bottom: 10, left: 10, right: 10 }}
                >
                  <Ionicons
                    name={showPassword ? 'eye-off-outline' : 'eye-outline'}
                    size={19}
                    color="#6B7280"
                  />
                </TouchableOpacity>
              </View>

              {error ? (
                <View style={styles.errorRow}>
                  <Ionicons name="alert-circle" size={16} color="#DC2626" />
                  <Text style={styles.errorText}>{error}</Text>
                </View>
              ) : null}

              <View style={styles.flexSpacer} />

              <ScalePressable
                style={[
                  styles.ctaBtn,
                  email.trim() && password ? styles.ctaBtnActive : styles.ctaBtnDisabled,
                  loading && { opacity: 0.78 },
                ]}
                onPress={handleEmailLogin}
                disabled={!email.trim() || !password || loading}
              >
                {loading ? (
                  <ActivityIndicator color="#FFFFFF" />
                ) : (
                  <Text
                    style={[
                      styles.ctaBtnText,
                      (!email.trim() || !password) && styles.ctaBtnTextDisabled,
                    ]}
                  >
                    Sign In
                  </Text>
                )}
              </ScalePressable>
            </FadeSlideView>
          </ScrollView>
        )}
      </KeyboardAvoidingView>

      {/* Hidden Developer Server URL Modal (5 taps on JGM logo) */}
      <Modal
        visible={devModalOpen}
        transparent
        animationType="fade"
        onRequestClose={() => setDevModalOpen(false)}
      >
        <View style={styles.modalBackdrop}>
          <View style={styles.modalCard}>
            <Text style={styles.modalTitle}>Server Endpoint</Text>
            <Text style={styles.modalSub}>Developer setting for API server URL.</Text>
            <TextInput
              style={styles.modalInput}
              value={draftServerUrl}
              onChangeText={setDraftServerUrl}
              placeholder="https://track.jgmindustries.in"
              placeholderTextColor="#9CA3AF"
              autoCapitalize="none"
              autoCorrect={false}
            />
            <View style={styles.modalActions}>
              <TouchableOpacity
                style={styles.modalCancelBtn}
                onPress={() => setDevModalOpen(false)}
              >
                <Text style={styles.modalCancelText}>Cancel</Text>
              </TouchableOpacity>
              <TouchableOpacity style={styles.modalSaveBtn} onPress={handleSaveServerUrl}>
                <Text style={styles.modalSaveText}>Save</Text>
              </TouchableOpacity>
            </View>
          </View>
        </View>
      </Modal>
    </View>
  );
}

const styles = StyleSheet.create({
  root: {
    flex: 1,
    backgroundColor: '#F3FAF2',
  },
  rootWhite: {
    backgroundColor: '#FFFFFF',
  },
  phoneScroll: {
    flexGrow: 1,
  },

  // Creative Bright Live Field Canvas
  heroStage: {
    backgroundColor: '#F3FAF2',
    paddingHorizontal: 20,
    paddingBottom: 24,
    position: 'relative',
    overflow: 'hidden',
  },
  mapGridLayer: {
    ...StyleSheet.absoluteFillObject,
  },
  gridLineH: {
    position: 'absolute',
    left: 0,
    right: 0,
    height: 1,
    backgroundColor: 'rgba(22, 163, 74, 0.08)',
  },
  gridLineV: {
    position: 'absolute',
    top: 0,
    bottom: 0,
    width: 1,
    backgroundColor: 'rgba(22, 163, 74, 0.08)',
  },
  routeRoadA: {
    position: 'absolute',
    top: 86,
    left: -30,
    width: 240,
    height: 14,
    borderRadius: 7,
    backgroundColor: 'rgba(255, 255, 255, 0.72)',
    transform: [{ rotate: '18deg' }],
  },
  routeRoadB: {
    position: 'absolute',
    bottom: 42,
    right: -30,
    width: 220,
    height: 12,
    borderRadius: 6,
    backgroundColor: 'rgba(255, 255, 255, 0.68)',
    transform: [{ rotate: '-22deg' }],
  },
  sunGlow: {
    position: 'absolute',
    top: -40,
    right: -40,
    width: 180,
    height: 180,
    borderRadius: 90,
    backgroundColor: 'rgba(254, 243, 199, 0.55)',
  },

  topEyebrowPill: {
    alignSelf: 'center',
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    backgroundColor: 'rgba(255, 255, 255, 0.88)',
    borderWidth: 1,
    borderColor: 'rgba(22, 163, 74, 0.16)',
    paddingHorizontal: 13,
    paddingVertical: 5.5,
    borderRadius: 999,
  },
  eyebrowDot: {
    width: 6,
    height: 6,
    borderRadius: 3,
    backgroundColor: BRAND_GREEN,
  },
  topEyebrowText: {
    fontSize: 10.5,
    fontWeight: '800',
    color: BRAND_GREEN_DARK,
    letterSpacing: 1.2,
  },

  stagePlayground: {
    height: 222,
    marginTop: 10,
    alignItems: 'center',
    justifyContent: 'center',
    position: 'relative',
  },
  centerBeaconArea: {
    alignItems: 'center',
    justifyContent: 'center',
  },
  beaconRadar: {
    position: 'absolute',
    width: 104,
    height: 104,
    borderRadius: 52,
    borderWidth: 2,
    borderColor: BRAND_GREEN,
    backgroundColor: 'rgba(22, 163, 74, 0.08)',
  },
  centerCard: {
    width: 96,
    height: 96,
    borderRadius: 30,
    backgroundColor: '#FFFFFF',
    padding: 12,
    alignItems: 'center',
    justifyContent: 'center',
    borderWidth: 1,
    borderColor: 'rgba(22, 163, 74, 0.14)',
    shadowColor: '#15803D',
    shadowOffset: { width: 0, height: 12 },
    shadowOpacity: 0.16,
    shadowRadius: 22,
    elevation: 10,
  },
  centerLogo: {
    width: '100%',
    height: '100%',
  },

  // Floating Activity Chips
  floatChip: {
    position: 'absolute',
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    backgroundColor: '#FFFFFF',
    borderRadius: 16,
    paddingHorizontal: 11,
    paddingVertical: 8,
    borderWidth: 1,
    borderColor: 'rgba(15, 23, 42, 0.06)',
    shadowColor: '#0F172A',
    shadowOffset: { width: 0, height: 6 },
    shadowOpacity: 0.08,
    shadowRadius: 14,
    elevation: 5,
  },
  chipTopLeft: {
    top: 10,
    left: 2,
  },
  chipTopRight: {
    top: 14,
    right: 2,
  },
  chipBottomRight: {
    bottom: 8,
    right: 4,
  },
  chipBottomLeft: {
    bottom: 16,
    left: 6,
  },
  chipIconGreen: {
    width: 28,
    height: 28,
    borderRadius: 14,
    backgroundColor: BRAND_GREEN_SOFT,
    alignItems: 'center',
    justifyContent: 'center',
  },
  chipIconWarm: {
    width: 28,
    height: 28,
    borderRadius: 14,
    backgroundColor: TERRACOTTA_SOFT,
    alignItems: 'center',
    justifyContent: 'center',
  },
  chipTitle: {
    fontSize: 11.5,
    fontWeight: '800',
    color: '#111827',
    letterSpacing: -0.1,
  },
  chipSub: {
    fontSize: 10,
    fontWeight: '600',
    color: '#6B7280',
  },
  miniEqRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 2,
    height: 13,
  },
  miniEqBar: {
    width: 2.5,
    height: 12,
    borderRadius: 2,
    backgroundColor: BRAND_GREEN,
  },
  miniPinBubble: {
    position: 'absolute',
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    backgroundColor: '#FFFFFF',
    borderRadius: 999,
    paddingHorizontal: 11,
    paddingVertical: 6.5,
    borderWidth: 1,
    borderColor: BRAND_GREEN_BORDER,
    shadowColor: '#15803D',
    shadowOffset: { width: 0, height: 4 },
    shadowOpacity: 0.08,
    shadowRadius: 10,
    elevation: 4,
  },
  miniPinText: {
    fontSize: 11,
    fontWeight: '700',
    color: BRAND_GREEN_DARK,
  },

  // Sculpted White Sheet
  whiteSheet: {
    flex: 1,
    backgroundColor: '#FFFFFF',
    borderTopLeftRadius: 34,
    borderTopRightRadius: 34,
    paddingHorizontal: 24,
    paddingTop: 12,
    shadowColor: '#0F172A',
    shadowOffset: { width: 0, height: -8 },
    shadowOpacity: 0.06,
    shadowRadius: 18,
    elevation: 12,
  },
  sheetHandle: {
    alignSelf: 'center',
    width: 38,
    height: 4,
    borderRadius: 2,
    backgroundColor: '#E5E7EB',
    marginBottom: 20,
  },
  sheetHeading: {
    fontSize: 25,
    fontWeight: '800',
    color: '#111827',
    letterSpacing: -0.6,
  },
  sheetSub: {
    marginTop: 5,
    fontSize: 14,
    color: '#6B7280',
    lineHeight: 20,
  },

  phoneField: {
    marginTop: 22,
    flexDirection: 'row',
    alignItems: 'center',
    height: 60,
    borderRadius: 17,
    borderWidth: 1.5,
    borderColor: '#E5E7EB',
    backgroundColor: '#F9FAFB',
    paddingHorizontal: 14,
    gap: 12,
  },
  phoneFieldFocused: {
    borderColor: BRAND_GREEN,
    backgroundColor: '#FFFFFF',
  },
  phoneFieldValid: {
    borderColor: BRAND_GREEN,
    backgroundColor: '#FFFFFF',
  },
  prefixPill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    backgroundColor: '#FFFFFF',
    borderWidth: 1,
    borderColor: '#E5E7EB',
    borderRadius: 11,
    paddingHorizontal: 10,
    paddingVertical: 6.5,
  },
  prefixFlag: {
    fontSize: 11,
    fontWeight: '800',
    color: BRAND_GREEN_DARK,
  },
  prefixText: {
    fontSize: 15,
    fontWeight: '800',
    color: '#111827',
  },
  phoneInput: {
    flex: 1,
    fontSize: 18,
    fontWeight: '700',
    color: '#111827',
    letterSpacing: 0.8,
    fontVariant: ['tabular-nums'],
  },
  digitCountBadge: {
    backgroundColor: '#F3F4F6',
    borderRadius: 8,
    paddingHorizontal: 7,
    paddingVertical: 3,
  },
  digitCountText: {
    fontSize: 11,
    fontWeight: '700',
    color: '#6B7280',
    fontVariant: ['tabular-nums'],
  },

  ctaBtn: {
    marginTop: 18,
    height: 56,
    borderRadius: 17,
    alignItems: 'center',
    justifyContent: 'center',
  },
  ctaBtnActive: {
    backgroundColor: BRAND_GREEN,
    shadowColor: BRAND_GREEN,
    shadowOffset: { width: 0, height: 8 },
    shadowOpacity: 0.28,
    shadowRadius: 16,
    elevation: 6,
  },
  ctaBtnDisabled: {
    backgroundColor: '#F3F4F6',
  },
  ctaInner: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  ctaBtnText: {
    color: '#FFFFFF',
    fontSize: 15.5,
    fontWeight: '700',
  },
  ctaBtnTextDisabled: {
    color: '#9CA3AF',
  },

  emailToggleBtn: {
    marginTop: 18,
    paddingVertical: 11,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 7,
  },
  emailToggleText: {
    fontSize: 14,
    fontWeight: '700',
    color: '#4B5563',
  },

  flexSpacer: {
    flex: 1,
    minHeight: 24,
  },
  footerRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    paddingTop: 8,
  },
  footerText: {
    fontSize: 11.5,
    fontWeight: '500',
    color: '#9CA3AF',
  },
  architectRow: {
    alignItems: 'center',
    justifyContent: 'center',
    paddingTop: 4,
    paddingBottom: 2,
  },
  architectText: {
    fontSize: 11,
    fontWeight: '500',
    color: '#9CA3AF',
  },
  architectLink: {
    fontWeight: '700',
    color: '#4B5563',
  },

  // Sub-Pages (OTP & Email)
  subPageScroll: {
    flexGrow: 1,
    paddingHorizontal: 24,
  },
  subTopBar: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginBottom: 22,
  },
  backCircleBtn: {
    width: 42,
    height: 42,
    borderRadius: 21,
    backgroundColor: '#F3F4F6',
    alignItems: 'center',
    justifyContent: 'center',
  },
  stepPill: {
    backgroundColor: BRAND_GREEN_SOFT,
    borderRadius: 999,
    paddingHorizontal: 11,
    paddingVertical: 5,
  },
  stepPillText: {
    fontSize: 12,
    fontWeight: '700',
    color: BRAND_GREEN_DARK,
  },
  subIconBadge: {
    width: 52,
    height: 52,
    borderRadius: 17,
    backgroundColor: BRAND_GREEN_SOFT,
    borderWidth: 1,
    borderColor: BRAND_GREEN_BORDER,
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: 16,
  },
  subTitle: {
    fontSize: 28,
    fontWeight: '800',
    color: '#111827',
    letterSpacing: -0.6,
  },
  sentRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    marginTop: 6,
  },
  subDesc: {
    fontSize: 14.5,
    color: '#6B7280',
    lineHeight: 20,
  },
  editLink: {
    fontSize: 14,
    fontWeight: '700',
    color: BRAND_GREEN_DARK,
  },
  namePill: {
    marginTop: 16,
    alignSelf: 'flex-start',
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    backgroundColor: BRAND_GREEN_SOFT,
    borderWidth: 1,
    borderColor: BRAND_GREEN_BORDER,
    paddingHorizontal: 12,
    paddingVertical: 6,
    borderRadius: 999,
  },
  namePillText: {
    fontSize: 13,
    fontWeight: '700',
    color: BRAND_GREEN_DARK,
  },

  otpRow: {
    marginTop: 28,
    flexDirection: 'row',
    justifyContent: 'space-between',
    gap: 8,
    position: 'relative',
  },
  hiddenOtpInput: {
    position: 'absolute',
    opacity: 0.01,
    width: '100%',
    height: '100%',
    zIndex: 10,
  },
  otpCell: {
    flex: 1,
    height: 58,
    borderRadius: 15,
    borderWidth: 1.5,
    borderColor: '#E5E7EB',
    backgroundColor: '#F9FAFB',
    alignItems: 'center',
    justifyContent: 'center',
  },
  otpCellFilled: {
    borderColor: '#111827',
    backgroundColor: '#FFFFFF',
  },
  otpCellActive: {
    borderColor: BRAND_GREEN,
    borderWidth: 2,
    backgroundColor: '#FFFFFF',
  },
  otpCellComplete: {
    borderColor: BRAND_GREEN,
    backgroundColor: BRAND_GREEN_SOFT,
  },
  otpDigit: {
    fontSize: 22,
    fontWeight: '800',
    color: '#111827',
    fontVariant: ['tabular-nums'],
  },
  otpCaret: {
    width: 2,
    height: 22,
    borderRadius: 1,
    backgroundColor: BRAND_GREEN,
  },

  testOtpPill: {
    marginTop: 18,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    backgroundColor: BRAND_GREEN_SOFT,
    borderWidth: 1,
    borderColor: BRAND_GREEN_BORDER,
    borderRadius: 12,
    paddingVertical: 10,
    paddingHorizontal: 14,
  },
  testOtpText: {
    fontSize: 13,
    fontWeight: '600',
    color: BRAND_GREEN_DARK,
  },
  testOtpCode: {
    fontWeight: '900',
    letterSpacing: 1.4,
  },
  resendRow: {
    marginTop: 22,
    alignItems: 'center',
  },
  resendMuted: {
    fontSize: 13.5,
    color: '#9CA3AF',
    fontWeight: '600',
  },
  resendAction: {
    fontSize: 14,
    fontWeight: '700',
    color: BRAND_GREEN_DARK,
  },

  // Email Fields
  fieldLabel: {
    marginTop: 20,
    marginBottom: 8,
    fontSize: 13,
    fontWeight: '700',
    color: '#374151',
  },
  textField: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    height: 56,
    borderRadius: 15,
    borderWidth: 1.5,
    borderColor: '#E5E7EB',
    backgroundColor: '#F9FAFB',
    paddingHorizontal: 15,
  },
  textFieldFocused: {
    borderColor: BRAND_GREEN,
    backgroundColor: '#FFFFFF',
  },
  textInput: {
    flex: 1,
    fontSize: 15,
    fontWeight: '600',
    color: '#111827',
  },

  errorRow: {
    marginTop: 14,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 7,
    backgroundColor: '#FEF2F2',
    borderRadius: 12,
    paddingHorizontal: 12,
    paddingVertical: 10,
  },
  errorText: {
    flex: 1,
    fontSize: 13,
    fontWeight: '600',
    color: '#DC2626',
  },

  // Developer Server Modal
  modalBackdrop: {
    flex: 1,
    backgroundColor: 'rgba(17, 24, 39, 0.5)',
    alignItems: 'center',
    justifyContent: 'center',
    padding: 24,
  },
  modalCard: {
    width: '100%',
    backgroundColor: '#FFFFFF',
    borderRadius: 20,
    padding: 20,
  },
  modalTitle: {
    fontSize: 17,
    fontWeight: '800',
    color: '#111827',
  },
  modalSub: {
    marginTop: 4,
    fontSize: 13,
    color: '#6B7280',
  },
  modalInput: {
    marginTop: 14,
    height: 48,
    borderRadius: 12,
    borderWidth: 1.5,
    borderColor: '#E5E7EB',
    backgroundColor: '#F9FAFB',
    paddingHorizontal: 14,
    fontSize: 14,
    color: '#111827',
  },
  modalActions: {
    marginTop: 16,
    flexDirection: 'row',
    justifyContent: 'flex-end',
    gap: 10,
  },
  modalCancelBtn: {
    paddingHorizontal: 16,
    paddingVertical: 10,
    borderRadius: 10,
    backgroundColor: '#F3F4F6',
  },
  modalCancelText: {
    fontSize: 13.5,
    fontWeight: '700',
    color: '#4B5563',
  },
  modalSaveBtn: {
    paddingHorizontal: 18,
    paddingVertical: 10,
    borderRadius: 10,
    backgroundColor: BRAND_GREEN,
  },
  modalSaveText: {
    fontSize: 13.5,
    fontWeight: '700',
    color: '#FFFFFF',
  },
});
