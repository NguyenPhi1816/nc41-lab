import { Platform, type TextStyle } from 'react-native';

/**
 * NC41 Lab Monochrome Darkroom Design Tokens.
 *
 * Faithful 1:1 port of DarkroomColors (DarkroomComponents.kt) and
 * Section 1 of GEMINI.md.
 *
 * Rules:
 * - Pure monochrome surfaces and borders.
 * - Colored 35mm Fujifilm canister PNGs are the sole color accent on screens.
 * - Destructive red (#D93F3F) is reserved strictly for delete confirmation actions.
 */
export const DarkroomColors = {
  // Core DarkroomColors from DarkroomComponents.kt
  pureBlack: '#000000',
  pureWhite: '#FFFFFF',
  surfaceLow: '#121212',
  surfaceSheet: '#141414',
  surfaceHigh: '#1A1A1A',
  outline: '#262626',
  outlineSheet: '#2A2A2A',
  muted: '#7A7A7A',

  // Additional UI tokens observed in HomeScreens / ExportBottomSheet / PhotoLibrary
  destructive: '#D93F3F',
  destructiveText: '#FF6B6B',
  mutedLight: '#B8B8B8',
  scrim: 'rgba(0, 0, 0, 0.65)',

  // Semantic aliases matching GEMINI.md
  background: '#000000',
  canvas: '#000000',
  surface: '#121212',
  surfaceCard: '#121212',
  surfaceControl: '#1A1A1A',
  border: '#262626',
  borderSheet: '#2A2A2A',
  primary: '#FFFFFF',
  onPrimary: '#000000',
  textPrimary: '#FFFFFF',
  textSecondary: '#7A7A7A',
  white70: 'rgba(255, 255, 255, 0.7)',
  white72: 'rgba(255, 255, 255, 0.72)',
  white75: 'rgba(255, 255, 255, 0.75)',
  white80: 'rgba(255, 255, 255, 0.8)',
  black75: 'rgba(0, 0, 0, 0.75)',
} as const;

export const DarkroomFonts = {
  ui: 'Inter_400Regular',
  uiMedium: 'Inter_500Medium',
  uiSemiBold: 'Inter_600SemiBold',
  uiBold: 'Inter_700Bold',
  mono: 'JetBrainsMono_400Regular',
  monoMedium: 'JetBrainsMono_500Medium',
  monoSemiBold: 'JetBrainsMono_600SemiBold',
  monoBold: 'JetBrainsMono_700Bold',
  systemSans: Platform.select({
    ios: 'System',
    android: 'sans-serif',
    default: 'System',
  }),
  systemMono: Platform.select({
    ios: 'Menlo',
    android: 'monospace',
    default: 'monospace',
  }),
} as const;

export const DarkroomTypography = {
  headerTitle: {
    fontFamily: DarkroomFonts.uiSemiBold,
    fontSize: 16,
    letterSpacing: -0.2,
    color: DarkroomColors.pureWhite,
  } satisfies TextStyle,
  sectionTitle: {
    fontFamily: DarkroomFonts.uiSemiBold,
    fontSize: 13,
    color: DarkroomColors.pureWhite,
  } satisfies TextStyle,
  controlLabel: {
    fontFamily: DarkroomFonts.uiMedium,
    fontSize: 12,
    color: DarkroomColors.pureWhite,
  } satisfies TextStyle,
  pillLabel: {
    fontFamily: DarkroomFonts.uiMedium,
    fontSize: 11,
    color: DarkroomColors.pureWhite,
  } satisfies TextStyle,
  monoSpec: {
    fontFamily: DarkroomFonts.monoMedium,
    fontSize: 12,
    fontVariant: ['tabular-nums'],
    color: DarkroomColors.pureWhite,
  } satisfies TextStyle,
  monoTag: {
    fontFamily: DarkroomFonts.monoSemiBold,
    fontSize: 11,
    fontVariant: ['tabular-nums'],
    color: DarkroomColors.pureWhite,
  } satisfies TextStyle,
  monoMeta: {
    fontFamily: DarkroomFonts.monoMedium,
    fontSize: 10,
    fontVariant: ['tabular-nums'],
    color: DarkroomColors.muted,
  } satisfies TextStyle,
} as const;

export const DarkroomSpacing = {
  xs: 4,
  sm: 8,
  md: 12,
  lg: 16,
  xl: 20,
  xxl: 24,
} as const;

export const DarkroomRadii = {
  filmBox: 10,
  card: 12,
  dialog: 16,
  sheetTop: 20,
  pill: 9999,
} as const;

export const DarkroomTheme = {
  colors: DarkroomColors,
  fonts: DarkroomFonts,
  typography: DarkroomTypography,
  spacing: DarkroomSpacing,
  radii: DarkroomRadii,
} as const;

export default DarkroomTheme;
