export const COLORS = {
  // Clean Porcelain Editorial Canvas
  canvas: '#F6F7F9',
  surface: '#FFFFFF',
  surfaceMuted: '#EEF2F6',
  border: '#E8EDF3',
  borderStrong: '#D5DCE6',

  // Deep Matte Obsidian Command Surfaces
  chrome: '#0A0F1C',
  chromeElevated: '#141D30',
  chromeSurface: 'rgba(255, 255, 255, 0.07)',
  chromeBorder: 'rgba(255, 255, 255, 0.10)',
  chromeMuted: '#94A3B8',

  // High-Contrast Ink Hierarchy
  ink: '#0A0F1C',
  inkSecondary: '#475569',
  inkMuted: '#64748B',
  inkSubtle: '#94A3B8',

  // Semantic Precision Accents (Restrained)
  amber: '#D97706',
  amberDark: '#B45309',
  amberLight: '#FEF3C7',
  amberSoft: '#FFFBEB',
  amberText: '#92400E',

  cobalt: '#2563EB',
  cobaltLight: '#DBEAFE',
  cobaltSoft: '#EFF6FF',

  info: '#2563EB',
  infoSoft: '#EFF6FF',

  emerald: '#059669',
  emeraldBright: '#10B981',
  emeraldLight: '#D1FAE5',
  emeraldSoft: '#ECFDF5',

  purple: '#7C3AED',
  purpleSoft: '#F3E8FF',

  danger: '#DC2626',
  dangerLight: '#FEE2E2',
  dangerSoft: '#FEF2F2',

  white: '#FFFFFF',
};

export const RADIUS = {
  sm: 10,
  md: 14,
  lg: 18,
  xl: 22,
  xxl: 28,
  pill: 999,
};

export const SHADOW = {
  subtle: {
    shadowColor: '#0A0F1C',
    shadowOffset: { width: 0, height: 1 },
    shadowOpacity: 0.04,
    shadowRadius: 4,
    elevation: 1,
  },
  card: {
    shadowColor: '#0A0F1C',
    shadowOffset: { width: 0, height: 4 },
    shadowOpacity: 0.05,
    shadowRadius: 14,
    elevation: 2,
  },
  floating: {
    shadowColor: '#0A0F1C',
    shadowOffset: { width: 0, height: 10 },
    shadowOpacity: 0.12,
    shadowRadius: 24,
    elevation: 8,
  },
};

export function getInitials(name) {
  const parts = String(name || 'JG')
    .trim()
    .split(/\s+/)
    .filter(Boolean);
  if (parts.length === 0) return 'JG';
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
  return `${parts[0][0]}${parts[parts.length - 1][0]}`.toUpperCase();
}
