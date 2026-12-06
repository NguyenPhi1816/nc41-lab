import React from "react";
import {
  Image,
  Pressable,
  StyleSheet,
  View,
  type DimensionValue,
} from "react-native";

import { type RecentEdit } from "@/storage/darkroomStorage";
import { DarkroomColors, DarkroomRadii } from "@/theme/darkroom";
import { toImageUri } from "@/utils/formatters";
import { FilmStockIcon } from "./FilmStockIcon";

export interface PhotoTileProps {
  photo: RecentEdit;
  width?: DimensionValue;
  compact?: boolean;
  selected?: boolean;
  topRight?: React.ReactNode;
  onPress: () => void;
  onLongPress?: () => void;
}

/**
 * Unified 3:4 photo grid tile shared between Home Recent edits and Photo Library.
 */
export function PhotoTile({
  photo,
  width = "48.4%",
  compact = false,
  selected = false,
  topRight,
  onPress,
  onLongPress,
}: PhotoTileProps) {
  const thumbUri = toImageUri(photo.thumbnailPath);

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

      {!compact ? (
        <View style={styles.bottomIconBadge}>
          <FilmStockIcon stock={photo.filmStock} width={28} height={21} />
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
    overflow: "hidden",
    position: "relative",
  },
  image: {
    width: "100%",
    height: "100%",
  },
  fallback: {
    flex: 1,
    alignItems: "center",
    justifyContent: "center",
  },
  topOverlay: {
    position: "absolute",
    top: 8,
    left: 8,
    right: 8,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
  },
  bottomIconBadge: {
    position: "absolute",
    left: 8,
    bottom: 8,
    alignItems: "center",
    justifyContent: "center",
  },
  pressed: {
    opacity: 0.82,
  },
});
