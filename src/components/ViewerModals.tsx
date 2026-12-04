import React, { useMemo } from 'react';
import { StyleSheet, Text, View } from 'react-native';

import { FILM_STOCK_META } from '@nc41-engine';
import {
  buildSaveSheetSummary,
  getRecentFileExtensionUpper,
  PhotoSource,
  type CustomRecipe,
  type RecentEdit,
} from '@/storage/darkroomStorage';
import { DarkroomColors, DarkroomFonts } from '@/theme/darkroom';
import {
  DarkroomBottomSheet,
  SheetButton,
  SheetButtonRow,
  SheetDivider,
  SheetMonoBox,
  SheetStatRow,
  useRetainedValue,
} from './DarkroomBottomSheet';
import { FilmStockIcon } from './FilmStockIcon';

export function PhotoInfoModal({
  visible,
  photo,
  onDismiss,
}: {
  visible: boolean;
  photo: RecentEdit | null;
  onDismiss: () => void;
}) {
  const displayed = useRetainedValue(photo);

  const createdDate = displayed
    ? new Date(displayed.createdAt).toLocaleString()
    : '';
  const sourceLabel =
    displayed?.source === PhotoSource.CAMERA ? 'NC41 Camera' : 'Imported';

  return (
    <DarkroomBottomSheet
      visible={visible && photo != null}
      onDismiss={onDismiss}
    >
      {displayed ? (
        <View style={styles.container}>
          <View style={styles.headerRow}>
            <FilmStockIcon
              stock={displayed.filmStock}
              width={36}
              height={27}
            />
            <View style={styles.headerCol}>
              <Text style={styles.title} numberOfLines={1}>
                {displayed.displayName}
              </Text>
              <Text style={styles.subtitle}>
                {FILM_STOCK_META[displayed.filmStock].displayName}
              </Text>
            </View>
          </View>

          <SheetDivider />

          <View style={styles.rows}>
            <SheetStatRow label="Source" value={sourceLabel} />
            <SheetStatRow
              label="Format"
              value={getRecentFileExtensionUpper(displayed)}
            />
            <SheetStatRow label="Exposure" value={displayed.exifSummary} />
            <SheetStatRow
              label="Resolution"
              value={displayed.megapixelsText}
            />
            <SheetStatRow label="Captured" value={createdDate} />
          </View>

          <SheetButton
            label="Done"
            variant="primary"
            fullWidth
            onPress={onDismiss}
          />
        </View>
      ) : null}
    </DarkroomBottomSheet>
  );
}

export function PhotoRecipeModal({
  visible,
  photo,
  recipes,
  onDismiss,
  onCopy,
  onSaveRecipe,
}: {
  visible: boolean;
  photo: RecentEdit | null;
  recipes: CustomRecipe[];
  onDismiss: () => void;
  onCopy: () => void;
  onSaveRecipe: (defaultName: string) => void;
}) {
  const displayed = useRetainedValue(photo);

  const activeRecipe = useMemo(
    () =>
      displayed?.activeRecipeId
        ? recipes.find((r) => r.id === displayed.activeRecipeId) ?? null
        : null,
    [displayed, recipes]
  );

  const summary = useMemo(
    () =>
      displayed
        ? buildSaveSheetSummary(displayed.filmStock, displayed.params, false)
        : '',
    [displayed]
  );

  const filmName = displayed
    ? FILM_STOCK_META[displayed.filmStock].displayName
    : '';

  return (
    <DarkroomBottomSheet
      visible={visible && photo != null}
      onDismiss={onDismiss}
    >
      {displayed ? (
        <View style={styles.container}>
          <View style={styles.headerRow}>
            <FilmStockIcon
              stock={displayed.filmStock}
              width={36}
              height={27}
            />
            <View style={styles.headerCol}>
              <Text style={styles.title} numberOfLines={1}>
                {activeRecipe?.name ?? filmName}
              </Text>
              <Text style={styles.subtitle}>{filmName}</Text>
            </View>
          </View>

          <SheetMonoBox primaryText={summary} />

          <SheetButtonRow>
            <SheetButton label="Copy" variant="secondary" onPress={onCopy} />
            <SheetButton
              label="Save Recipe"
              variant="primary"
              onPress={() => {
                const defaultName = activeRecipe
                  ? `${activeRecipe.name} Copy`.slice(0, 32)
                  : `${filmName} Look`;
                onSaveRecipe(defaultName);
              }}
            />
          </SheetButtonRow>
        </View>
      ) : null}
    </DarkroomBottomSheet>
  );
}

const styles = StyleSheet.create({
  container: {
    gap: 14,
  },
  headerRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
  },
  headerCol: {
    flex: 1,
    gap: 2,
  },
  title: {
    color: DarkroomColors.pureWhite,
    fontFamily: DarkroomFonts.uiSemiBold,
    fontSize: 16,
    letterSpacing: -0.2,
  },
  subtitle: {
    color: DarkroomColors.muted,
    fontFamily: DarkroomFonts.ui,
    fontSize: 11,
  },
  rows: {
    gap: 10,
  },
});
