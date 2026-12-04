import { router } from 'expo-router';
import React, { useCallback, useMemo, useState } from 'react';
import {
  KeyboardAvoidingView,
  Platform,
  ScrollView,
  StyleSheet,
  TextInput,
  View,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import {
  createFilmParams,
  FILM_STOCK_META,
  FilmStockId,
  ORDERED_FILM_STOCKS,
} from '@nc41-engine';
import {
  DarkroomHeader,
  HeaderDivider,
  HeaderIconButton,
  HeaderPillButton,
  HeaderTitle,
} from '@/components/DarkroomHeader';
import { CloseIcon } from '@/components/DarkroomIcons';
import { FilmCanisterItem } from '@/components/FilmCanisterItem';
import {
  FilmParamsControls,
  type EditableFilmParams,
} from '@/components/FilmParamsControls';
import { MonoBadge } from '@/components/MonoBadge';
import { generateUuid, type CustomRecipe } from '@/storage/darkroomStorage';
import { useDarkroomStore } from '@/store/useDarkroomStore';
import { DarkroomColors, DarkroomFonts, DarkroomRadii } from '@/theme/darkroom';

export default function RecipeEditorScreen() {
  const insets = useSafeAreaInsets();
  const recipes = useDarkroomStore((s) => s.recipes);
  const editingRecipeId = useDarkroomStore((s) => s.editingRecipeId);
  const setEditingRecipeId = useDarkroomStore((s) => s.setEditingRecipeId);
  const saveFullRecipe = useDarkroomStore((s) => s.saveFullRecipe);

  const existingIdx = useMemo(
    () =>
      editingRecipeId
        ? recipes.findIndex((r) => r.id === editingRecipeId)
        : -1,
    [editingRecipeId, recipes]
  );
  const existingRecipe = existingIdx >= 0 ? recipes[existingIdx] : null;
  const slotNumber = existingIdx >= 0 ? existingIdx + 1 : recipes.length + 1;

  const [name, setName] = useState(existingRecipe?.name ?? '');
  const [filmStock, setFilmStock] = useState(
    existingRecipe?.filmStock ?? FilmStockId.CLASSIC_NEG
  );
  const [includeExposure, setIncludeExposure] = useState(
    existingRecipe?.includeExposure ?? false
  );
  const [params, setParams] = useState<EditableFilmParams>(() =>
    createFilmParams(
      existingRecipe
        ? {
            exposureEv: existingRecipe.exposureEv,
            dynamicRange: existingRecipe.dynamicRange,
            highlightTone: existingRecipe.highlightTone,
            shadowTone: existingRecipe.shadowTone,
            color: existingRecipe.color,
            colorChromeEffect: existingRecipe.colorChromeEffect,
            colorChromeBlue: existingRecipe.colorChromeBlue,
            wbMode: existingRecipe.wbMode,
            wbKelvin: existingRecipe.wbKelvin,
            wbShiftRed: existingRecipe.wbShiftRed,
            wbShiftBlue: existingRecipe.wbShiftBlue,
            clarity: existingRecipe.clarity,
            sharpness: existingRecipe.sharpness,
            noiseReduction: existingRecipe.noiseReduction,
            grain: existingRecipe.grain,
            grainSize: existingRecipe.grainSize,
          }
        : undefined
    )
  );

  const handleParamsChange = useCallback(
    (patch: Partial<EditableFilmParams>) => {
      setParams((prev) => ({ ...prev, ...patch }));
    },
    []
  );

  const handleClose = () => {
    setEditingRecipeId(null);
    router.back();
  };

  const handleSave = async () => {
    const fallbackName = `${FILM_STOCK_META[filmStock].displayName} C${slotNumber}`;
    const saved: CustomRecipe = {
      id: existingRecipe?.id ?? generateUuid(),
      name: name.trim() || fallbackName,
      filmStock,
      includeExposure,
      ...params,
      exposureEv: includeExposure ? params.exposureEv : 0,
      createdAt: existingRecipe?.createdAt ?? Date.now(),
    };
    await saveFullRecipe(saved, existingRecipe?.id ?? null);
    setEditingRecipeId(null);
    router.back();
  };

  return (
    <KeyboardAvoidingView
      style={[styles.root, { paddingTop: insets.top }]}
      behavior={Platform.OS === 'ios' ? 'padding' : undefined}
    >
      {/* Top Bar */}
      <DarkroomHeader
        left={
          <>
            <HeaderIconButton onPress={handleClose}>
              <CloseIcon size={20} tint={DarkroomColors.pureWhite} />
            </HeaderIconButton>
            <HeaderTitle>Recipe</HeaderTitle>
            <MonoBadge label={`C${slotNumber}`} />
          </>
        }
        right={
          <HeaderPillButton
            label="Save"
            variant="primary"
            onPress={handleSave}
          />
        }
      />

      <ScrollView
        style={styles.scroll}
        contentContainerStyle={[
          styles.scrollContent,
          { paddingBottom: Math.max(insets.bottom, 20) + 16 },
        ]}
        showsVerticalScrollIndicator={false}
        keyboardShouldPersistTaps="handled"
      >
        {/* Name Input */}
        <View style={styles.nameBox}>
          <TextInput
            value={name}
            onChangeText={(text) => setName(text.slice(0, 32))}
            maxLength={32}
            placeholder={`${FILM_STOCK_META[filmStock].displayName} C${slotNumber}`}
            placeholderTextColor={DarkroomColors.muted}
            selectionColor={DarkroomColors.pureWhite}
            style={styles.nameInput}
          />
        </View>

        {/* Film Simulation Canister Strip */}
        <ScrollView
          horizontal
          showsHorizontalScrollIndicator={false}
          contentContainerStyle={styles.filmStrip}
        >
          {ORDERED_FILM_STOCKS.map((stock) => (
            <FilmCanisterItem
              key={stock}
              stock={stock}
              selected={filmStock === stock}
              onPress={() => setFilmStock(stock)}
            />
          ))}
        </ScrollView>

        <HeaderDivider />

        <View style={styles.controlsList}>
          <FilmParamsControls
            params={params}
            onChange={handleParamsChange}
            exposureMode="optional-bottom"
            includeExposure={includeExposure}
            onIncludeExposureChange={setIncludeExposure}
          />
        </View>
      </ScrollView>
    </KeyboardAvoidingView>
  );
}

const styles = StyleSheet.create({
  root: {
    flex: 1,
    backgroundColor: DarkroomColors.pureBlack,
  },
  scroll: {
    flex: 1,
  },
  scrollContent: {
    paddingTop: 14,
    gap: 16,
  },
  nameBox: {
    marginHorizontal: 16,
    height: 46,
    borderRadius: DarkroomRadii.card,
    backgroundColor: DarkroomColors.surfaceLow,
    borderWidth: 1,
    borderColor: DarkroomColors.outline,
    paddingHorizontal: 14,
    justifyContent: 'center',
  },
  nameInput: {
    color: DarkroomColors.pureWhite,
    fontFamily: DarkroomFonts.uiMedium,
    fontSize: 14,
    paddingVertical: 0,
  },
  filmStrip: {
    paddingHorizontal: 16,
    gap: 12,
    paddingVertical: 4,
  },
  controlsList: {
    paddingHorizontal: 16,
  },
});
