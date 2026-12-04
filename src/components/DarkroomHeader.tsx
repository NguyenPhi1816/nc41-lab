import React from 'react';
import {
  Pressable,
  StyleSheet,
  Text,
  View,
  type StyleProp,
  type TextStyle,
  type ViewStyle,
} from 'react-native';

import { DarkroomColors, DarkroomFonts, DarkroomRadii } from '@/theme/darkroom';

export interface DarkroomHeaderProps {
  left?: React.ReactNode;
  center?: React.ReactNode;
  right?: React.ReactNode;
  subtitle?: string | null;
  showDivider?: boolean;
  style?: StyleProp<ViewStyle>;
}

/**
 * Unified top header bar shared across all Darkroom screens.
 */
export function DarkroomHeader({
  left,
  center,
  right,
  subtitle,
  showDivider = true,
  style,
}: DarkroomHeaderProps) {
  return (
    <>
      <View style={[styles.wrapper, style]}>
        <View style={styles.row}>
          <View style={[styles.left, center != null && styles.sideFlex]}>
            {left}
          </View>
          {center != null ? <View style={styles.center}>{center}</View> : null}
          <View
            style={[
              styles.right,
              center != null && [styles.sideFlex, styles.rightEnd],
            ]}
          >
            {right}
          </View>
        </View>
        {subtitle ? (
          <Text style={styles.subtitle} numberOfLines={1}>
            {subtitle}
          </Text>
        ) : null}
      </View>
      {showDivider ? <HeaderDivider /> : null}
    </>
  );
}

export function HeaderDivider() {
  return <View style={styles.divider} />;
}

export function HeaderTitle({
  children,
  style,
}: {
  children: string;
  style?: StyleProp<TextStyle>;
}) {
  return (
    <Text style={[styles.title, style]} numberOfLines={1}>
      {children}
    </Text>
  );
}

export function HeaderIconButton({
  onPress,
  disabled = false,
  active = false,
  size = 'md',
  hitSlop = 8,
  children,
}: {
  onPress: () => void;
  disabled?: boolean;
  active?: boolean;
  size?: 'md' | 'lg';
  hitSlop?: number;
  children: React.ReactNode;
}) {
  return (
    <Pressable
      disabled={disabled}
      onPress={onPress}
      hitSlop={hitSlop}
      style={({ pressed }) => [
        styles.iconBtn,
        size === 'lg' ? styles.iconBtnLg : styles.iconBtnMd,
        active && styles.iconBtnActive,
        pressed && styles.pressed,
      ]}
    >
      {children}
    </Pressable>
  );
}

export function HeaderPillButton({
  label,
  variant = 'secondary',
  disabled = false,
  onPress,
}: {
  label: string;
  variant?: 'primary' | 'secondary';
  disabled?: boolean;
  onPress: () => void;
}) {
  const isPrimary = variant === 'primary';
  return (
    <Pressable
      disabled={disabled}
      onPress={onPress}
      style={({ pressed }) => [
        styles.pillBtn,
        isPrimary ? styles.pillPrimary : styles.pillSecondary,
        disabled && styles.disabled,
        pressed && styles.pressed,
      ]}
    >
      <Text
        style={[
          styles.pillText,
          isPrimary ? styles.pillTextPrimary : styles.pillTextSecondary,
        ]}
      >
        {label}
      </Text>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  wrapper: {
    paddingHorizontal: 14,
    paddingVertical: 10,
    gap: 4,
  },
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
    minHeight: 36,
  },
  sideFlex: {
    flex: 1,
  },
  left: {
    flexShrink: 1,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  center: {
    alignItems: 'center',
    justifyContent: 'center',
  },
  right: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  rightEnd: {
    justifyContent: 'flex-end',
  },
  title: {
    flexShrink: 1,
    color: DarkroomColors.pureWhite,
    fontFamily: DarkroomFonts.uiSemiBold,
    fontSize: 16,
    letterSpacing: -0.2,
  },
  subtitle: {
    color: DarkroomColors.muted,
    fontFamily: DarkroomFonts.mono,
    fontVariant: ['tabular-nums'],
    fontSize: 11,
    letterSpacing: 0.2,
    textAlign: 'center',
  },
  divider: {
    height: 1,
    backgroundColor: 'rgba(38, 38, 38, 0.7)',
  },
  iconBtn: {
    alignItems: 'center',
    justifyContent: 'center',
  },
  iconBtnMd: {
    width: 34,
    height: 34,
    borderRadius: 17,
  },
  iconBtnLg: {
    width: 40,
    height: 40,
    borderRadius: 20,
  },
  iconBtnActive: {
    backgroundColor: DarkroomColors.pureWhite,
  },
  pillBtn: {
    borderRadius: DarkroomRadii.pill,
    paddingHorizontal: 14,
    paddingVertical: 6,
    alignItems: 'center',
    justifyContent: 'center',
  },
  pillPrimary: {
    backgroundColor: DarkroomColors.pureWhite,
  },
  pillSecondary: {
    backgroundColor: DarkroomColors.surfaceHigh,
    borderWidth: 1,
    borderColor: DarkroomColors.outline,
  },
  pillText: {
    fontSize: 12,
  },
  pillTextPrimary: {
    color: DarkroomColors.pureBlack,
    fontFamily: DarkroomFonts.uiSemiBold,
  },
  pillTextSecondary: {
    color: DarkroomColors.pureWhite,
    fontFamily: DarkroomFonts.uiMedium,
  },
  disabled: {
    opacity: 0.45,
  },
  pressed: {
    opacity: 0.82,
  },
});
