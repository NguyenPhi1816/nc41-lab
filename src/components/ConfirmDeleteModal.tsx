import React from 'react';
import { StyleSheet, Text, View } from 'react-native';

import { FILM_STOCK_META, FilmStockId } from '@nc41-engine';
import {
  shortSummary,
  type CustomRecipe,
  type RecentEdit,
} from '@/storage/darkroomStorage';
import { DarkroomColors, DarkroomFonts } from '@/theme/darkroom';
import {
  DarkroomBottomSheet,
  SheetButton,
  SheetButtonRow,
  SheetMonoBox,
  useRetainedValue,
} from './DarkroomBottomSheet';
import { FilmStockIcon } from './FilmStockIcon';

export interface ConfirmDeleteModalProps {
  visible: boolean;
  title: string;
  primaryText: string;
  secondaryText?: string | null;
  filmStock?: FilmStockId;
  confirmLabel?: string;
  onDismiss: () => void;
  onConfirm: () => void;
}

export function ConfirmDeleteModal({
  visible,
  title,
  primaryText,
  secondaryText = null,
  filmStock,
  confirmLabel = 'Delete',
  onDismiss,
  onConfirm,
}: ConfirmDeleteModalProps) {
  return (
    <DarkroomBottomSheet visible={visible} onDismiss={onDismiss}>
      <View style={styles.container}>
        <View style={styles.headerRow}>
          {filmStock ? (
            <FilmStockIcon stock={filmStock} width={36} height={27} />
          ) : null}
          <Text style={styles.title}>{title}</Text>
        </View>

        <SheetMonoBox primaryText={primaryText} secondaryText={secondaryText} />

        <SheetButtonRow>
          <SheetButton label="Cancel" variant="secondary" onPress={onDismiss} />
          <SheetButton
            label={confirmLabel}
            variant="destructive"
            onPress={onConfirm}
          />
        </SheetButtonRow>
      </View>
    </DarkroomBottomSheet>
  );
}

export function ConfirmDeleteRecipeModal({
  recipe,
  onDismiss,
  onConfirm,
}: {
  recipe: CustomRecipe | null;
  onDismiss: () => void;
  onConfirm: () => void;
}) {
  const displayed = useRetainedValue(recipe);

  return (
    <ConfirmDeleteModal
      visible={recipe != null}
      title="Delete Recipe"
      filmStock={displayed?.filmStock ?? FilmStockId.CLASSIC_NEG}
      primaryText={displayed?.name ?? ''}
      secondaryText={
        displayed
          ? `${FILM_STOCK_META[displayed.filmStock].displayName} · ${shortSummary(displayed)}`
          : null
      }
      onDismiss={onDismiss}
      onConfirm={onConfirm}
    />
  );
}

export function ConfirmDeleteRecentModal({
  recent,
  onDismiss,
  onConfirm,
}: {
  recent: RecentEdit | null;
  onDismiss: () => void;
  onConfirm: () => void;
}) {
  const displayed = useRetainedValue(recent);

  return (
    <ConfirmDeleteModal
      visible={recent != null}
      title="Delete Photo"
      filmStock={displayed?.filmStock ?? FilmStockId.CLASSIC_NEG}
      primaryText={displayed?.displayName ?? ''}
      secondaryText={
        displayed
          ? `${FILM_STOCK_META[displayed.filmStock].displayName} · ${displayed.exifSummary}`
          : null
      }
      onDismiss={onDismiss}
      onConfirm={onConfirm}
    />
  );
}

export function ConfirmDeleteBatchModal({
  count,
  visible,
  onDismiss,
  onConfirm,
}: {
  count: number;
  visible: boolean;
  onDismiss: () => void;
  onConfirm: () => void;
}) {
  return (
    <ConfirmDeleteModal
      visible={visible}
      title="Delete Photos"
      primaryText={`${count} Selected`}
      secondaryText="Cached RAW files will be removed"
      onDismiss={onDismiss}
      onConfirm={onConfirm}
    />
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
  title: {
    color: DarkroomColors.pureWhite,
    fontFamily: DarkroomFonts.uiSemiBold,
    fontSize: 16,
    letterSpacing: -0.2,
  },
});
