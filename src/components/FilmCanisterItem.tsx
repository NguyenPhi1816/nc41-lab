import React, { useEffect } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import Animated, {
  Easing,
  useAnimatedStyle,
  useSharedValue,
  withTiming,
} from 'react-native-reanimated';

import { FILM_STOCK_META, FilmStockId } from '@nc41-engine';
import { DarkroomColors, DarkroomFonts, DarkroomRadii } from '@/theme/darkroom';
import { FilmStockIcon } from './FilmStockIcon';

export interface FilmCanisterItemProps {
  stock: FilmStockId;
  selected: boolean;
  onPress: () => void;
}

export function FilmCanisterItem({
  stock,
  selected,
  onPress,
}: FilmCanisterItemProps) {
  const anim = useSharedValue(selected ? 1 : 0);

  useEffect(() => {
    anim.value = withTiming(selected ? 1 : 0, {
      duration: 100,
      easing: Easing.out(Easing.quad),
    });
  }, [selected, anim]);

  const containerStyle = useAnimatedStyle(() => ({
    opacity: 0.58 + 0.42 * anim.value,
    transform: [{ translateY: -2 * anim.value }],
  }));

  const label = FILM_STOCK_META[stock].displayName;

  return (
    <Pressable onPress={onPress}>
      <Animated.View style={[styles.container, containerStyle]}>
        <View
          style={[
            styles.imageBox,
            selected ? styles.imageBoxSelected : styles.imageBoxIdle,
          ]}
        >
          <FilmStockIcon stock={stock} width={58} height={44} />
        </View>

        <View style={styles.labelGroup}>
          <Text
            style={[
              styles.label,
              {
                fontFamily: selected
                  ? DarkroomFonts.uiSemiBold
                  : DarkroomFonts.uiMedium,
              },
            ]}
            numberOfLines={1}
          >
            {label}
          </Text>
          <View
            style={[
              styles.underline,
              { width: selected ? 36 : 0, opacity: selected ? 1 : 0 },
            ]}
          />
        </View>
      </Animated.View>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  container: {
    minWidth: 74,
    alignItems: 'center',
  },
  imageBox: {
    width: 68,
    height: 52,
    borderRadius: DarkroomRadii.filmBox,
    paddingHorizontal: 5,
    paddingVertical: 4,
    alignItems: 'center',
    justifyContent: 'center',
  },
  imageBoxSelected: {
    backgroundColor: DarkroomColors.surfaceLow,
    borderWidth: 1,
    borderColor: DarkroomColors.pureWhite,
  },
  imageBoxIdle: {
    backgroundColor: 'transparent',
  },
  labelGroup: {
    marginTop: 5,
    alignItems: 'center',
  },
  label: {
    color: DarkroomColors.pureWhite,
    fontSize: 11,
    lineHeight: 14,
  },
  underline: {
    marginTop: 2,
    height: 1,
    backgroundColor: DarkroomColors.pureWhite,
  },
});
