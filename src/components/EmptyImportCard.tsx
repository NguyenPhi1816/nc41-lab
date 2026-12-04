import React from 'react';
import {
  Pressable,
  StyleSheet,
  Text,
  View,
  type StyleProp,
  type ViewStyle,
} from 'react-native';

import { DarkroomColors, DarkroomFonts, DarkroomRadii } from '@/theme/darkroom';
import { ImportPhotoIcon } from './DarkroomIcons';
import { MonoBadge } from './MonoBadge';

export interface EmptyImportCardProps {
  onPress: () => void;
  disabled?: boolean;
  badgeLabel?: string | null;
  style?: StyleProp<ViewStyle>;
}

/**
 * Shared empty-state card prompting the user to import a RAW/JPEG file.
 */
export function EmptyImportCard({
  onPress,
  disabled = false,
  badgeLabel = null,
  style,
}: EmptyImportCardProps) {
  return (
    <Pressable
      disabled={disabled}
      onPress={onPress}
      style={({ pressed }) => [
        styles.card,
        pressed && styles.pressed,
        style,
      ]}
    >
      <View style={styles.iconWrap}>
        <ImportPhotoIcon size={24} tint={DarkroomColors.pureWhite} />
      </View>
      <Text style={styles.title}>Import RAW</Text>
      <Text style={styles.mono}>RAF · DNG · JPEG</Text>
      {badgeLabel ? (
        <MonoBadge label={badgeLabel} style={styles.badge} />
      ) : null}
    </Pressable>
  );
}

const styles = StyleSheet.create({
  card: {
    borderRadius: DarkroomRadii.card,
    backgroundColor: DarkroomColors.surfaceLow,
    borderWidth: 1,
    borderColor: DarkroomColors.outline,
    paddingHorizontal: 24,
    paddingVertical: 26,
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
  },
  iconWrap: {
    width: 48,
    height: 48,
    borderRadius: 24,
    backgroundColor: DarkroomColors.surfaceHigh,
    borderWidth: 1,
    borderColor: DarkroomColors.outline,
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: 4,
  },
  title: {
    color: DarkroomColors.pureWhite,
    fontFamily: DarkroomFonts.uiSemiBold,
    fontSize: 14,
  },
  mono: {
    color: DarkroomColors.muted,
    fontFamily: DarkroomFonts.mono,
    fontSize: 11,
  },
  badge: {
    marginTop: 6,
    paddingHorizontal: 10,
    paddingVertical: 4,
    maxWidth: '100%',
  },
  pressed: {
    opacity: 0.85,
  },
});
