import React from 'react';
import {
  Image,
  Pressable,
  StyleSheet,
  Text,
  View,
  type DimensionValue,
} from 'react-native';

import {
  getRecentSourceBadgeLabel,
  type RecentEdit,
} from '@/storage/darkroomStorage';
import { DarkroomColors, DarkroomFonts, DarkroomRadii } from '@/theme/darkroom';
import { toImageUri } from '@/utils/formatters';
import { FilmStockIcon } from './FilmStockIcon';
import { MonoBadge } from './MonoBadge';

export interface PhotoTileProps {
  photo: RecentEdit;
  width?: DimensionValue;
  compact?: boolean;
  selected?: boolean;
  bottomVariant?: 'badge' | 'bar' | 'none';
  topRight?: React.ReactNode;
  onPress: () => void;
  onLongPress?: () => void;
}

/**
 * Unified 3:4 photo grid tile shared between Home Recent edits and Photo Library.
 */
export function PhotoTile({
  photo,
  width = '48.4%',
  compact = false,
  selected = false,
  bottomVariant = 'badge',
  topRight,
  onPress,
  onLongPress,
}: PhotoTileProps) {
  const thumbUri = toImageUri(photo.thumbnailPath);
  const sourceBadge = getRecentSourceBadgeLabel(photo);

  return (
    <Pressable
      onPress={onPress}
      onLongPress={onLongPress}
      style={({ pressed }) => [
        styles.tile,
        {
          width,
          borderColor: selected
            ? DarkroomColors.pureWhite
            : DarkroomColors.outline,
          borderWidth: selected ? 1.5 : 1,
        },
        pressed && styles.pressed,
      ]}
    >
      {thumbUri ? (
        <Image
          source={{ uri: `${thumbUri}?t=${photo.updatedAt}` }}
          style={styles.image}
          resizeMode="cover"
        />
      ) : (
        <View style={styles.fallback}>
          <FilmStockIcon
            stock={photo.filmStock}
            width={compact ? 30 : 42}
            height={compact ? 22 : 32}
          />
        </View>
      )}

      <View style={styles.topOverlay}>
        {!compact ? (
          <MonoBadge label={sourceBadge} variant="overlay" />
        ) : (
          <View />
        )}
        {topRight}
      </View>

      {!compact && bottomVariant === 'badge' ? (
        <View style={styles.bottomIconBadge}>
          <FilmStockIcon stock={photo.filmStock} width={28} height={21} />
        </View>
      ) : null}

      {!compact && bottomVariant === 'bar' ? (
        <View style={styles.bottomBar}>
          <FilmStockIcon stock={photo.filmStock} width={24} height={18} />
          <Text style={styles.bottomName} numberOfLines={1}>
            {photo.displayName}
          </Text>
        </View>
      ) : null}
    </Pressable>
  );
}

const styles = StyleSheet.create({
  tile: {
    aspectRatio: 3 / 4,
    borderRadius: DarkroomRadii.card,
    backgroundColor: DarkroomColors.surfaceLow,
    overflow: 'hidden',
    position: 'relative',
  },
  image: {
    width: '100%',
    height: '100%',
  },
  fallback: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
  topOverlay: {
    position: 'absolute',
    top: 8,
    left: 8,
    right: 8,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  bottomIconBadge: {
    position: 'absolute',
    left: 8,
    bottom: 8,
    backgroundColor: 'rgba(0, 0, 0, 0.6)',
    borderRadius: 8,
    paddingHorizontal: 6,
    paddingVertical: 6,
    minWidth: 40,
    minHeight: 40,
    alignItems: 'center',
    justifyContent: 'center',
  },
  bottomBar: {
    position: 'absolute',
    left: 0,
    right: 0,
    bottom: 0,
    backgroundColor: 'rgba(0, 0, 0, 0.75)',
    paddingHorizontal: 8,
    paddingVertical: 6,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  bottomName: {
    flex: 1,
    color: DarkroomColors.pureWhite,
    fontFamily: DarkroomFonts.uiMedium,
    fontSize: 11,
  },
  pressed: {
    opacity: 0.82,
  },
});
