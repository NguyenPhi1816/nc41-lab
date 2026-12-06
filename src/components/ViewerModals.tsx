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

function parseExifSummaryRows(
  exifSummary: string
): { label: string; value: string }[] {
  const trimmed = exifSummary.trim();
  if (!trimmed || trimmed.toUpperCase() === 'RAW') {
    return [{ label: 'Exposure', value: trimmed || 'RAW' }];
  }

  const cameraParts: string[] = [];
  let focalLength: string | null = null;
  let aperture: string | null = null;
  let shutter: string | null = null;
  let iso: string | null = null;
  let dynamicRange: string | null = null;

  for (const part of trimmed.split(/\s*·\s*/)) {
    if (!part) continue;
    if (/^\d+mm$/i.test(part)) {
      focalLength = part;
    } else if (/^f\/\d+(?:\.\d+)?$/i.test(part)) {
      aperture = part;
    } else if (/^(?:1\/\d+s|\d+(?:\.\d+)?s)$/i.test(part)) {
      shutter = part;
    } else {
      const isoMatch = /^ISO\s+(\d+)$/i.exec(part);
      if (isoMatch) {
        iso = isoMatch[1];
      } else if (/^DR\d+$/i.test(part)) {
        dynamicRange = part.toUpperCase();
      } else {
        cameraParts.push(part);
      }
    }
  }

  const rows: { label: string; value: string }[] = [];
  if (cameraParts.length > 0) {
    rows.push({ label: 'Camera', value: cameraParts.join(' · ') });
  }
  if (focalLength) {
    rows.push({ label: 'Focal Length', value: focalLength });
  }
  if (aperture) {
    rows.push({ label: 'Aperture', value: aperture });
  }
  if (shutter) {
    rows.push({ label: 'Shutter Speed', value: shutter });
  }
  if (iso) {
    rows.push({ label: 'ISO', value: iso });
  }
  if (dynamicRange) {
    rows.push({ label: 'Dynamic Range', value: dynamicRange });
  }

  return rows.length > 0 ? rows : [{ label: 'Exposure', value: trimmed }];
}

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
            {parseExifSummaryRows(displayed.exifSummary).map((row) => (
              <SheetStatRow
                key={row.label}
                label={row.label}
                value={row.value}
              />
            ))}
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
