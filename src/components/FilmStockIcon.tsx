import React from 'react';
import { Image, type ImageSourcePropType, type StyleProp, type ImageStyle } from 'react-native';

import { FILM_STOCK_META, FilmStockId } from '@nc41-engine';

const FILM_ASSETS: Record<FilmStockId, ImageSourcePropType> = {
  [FilmStockId.PROVIA]: require('../../assets/films/film_provia.png'),
  [FilmStockId.VELVIA]: require('../../assets/films/film_velvia.png'),
  [FilmStockId.ASTIA]: require('../../assets/films/film_astia.png'),
  [FilmStockId.CLASSIC_CHROME]: require('../../assets/films/film_classic_chrome.png'),
  [FilmStockId.CLASSIC_NEG]: require('../../assets/films/film_classic_neg.png'),
  [FilmStockId.NOSTALGIC_NEG]: require('../../assets/films/film_nostalgic_neg.png'),
  [FilmStockId.REALA_ACE]: require('../../assets/films/film_reala_ace.png'),
  [FilmStockId.ETERNA]: require('../../assets/films/film_eterna.png'),
  [FilmStockId.PRO_NEG_HI]: require('../../assets/films/film_pro_neg_hi.png'),
  [FilmStockId.PRO_NEG_STD]: require('../../assets/films/film_pro_neg_std.png'),
  [FilmStockId.BLEACH_BYPASS]: require('../../assets/films/film_bleach_bypass.png'),
};

export interface FilmStockIconProps {
  stock: FilmStockId;
  width: number;
  height: number;
  style?: StyleProp<ImageStyle>;
}

/**
 * Shared Fujifilm Box + 35mm Canister PNG icon used across Darkroom screens.
 */
export function FilmStockIcon({
  stock,
  width,
  height,
  style,
}: FilmStockIconProps) {
  return (
    <Image
      source={FILM_ASSETS[stock] ?? FILM_ASSETS[FilmStockId.CLASSIC_NEG]}
      accessibilityLabel={FILM_STOCK_META[stock].displayName}
      resizeMode="contain"
      style={[{ width, height }, style]}
    />
  );
}
