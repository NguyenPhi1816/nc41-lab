import React, { useCallback, useMemo, useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';

import {
  FILM_STOCK_META,
  type FilmParams,
  type FilmStockId,
} from '@nc41-engine';
import {
  buildSaveSheetSummary,
  type CustomRecipe,
} from '@/storage/darkroomStorage';
import { DarkroomColors, DarkroomFonts } from '@/theme/darkroom';
import {
  DarkroomBottomSheet,
  SheetActionRow,
  SheetButton,
  SheetDivider,
  SheetMonoBox,
  SheetTextInputBox,
  useRetainedValue,
} from './DarkroomBottomSheet';
import {
  BookmarkIcon,
  ChevronLeftIcon,
  ChevronRightIcon,
  ExportAndSaveIcon,
  ExportIcon,
} from './DarkroomIcons';
import { FilmStockIcon } from './FilmStockIcon';
import { MonochromeSwitch } from './MonochromeSwitch';
import { SegmentedCapsule } from './SegmentedCapsule';

export type ExportSheetStep = 'MENU' | 'SAVE_ONLY' | 'EXPORT_AND_SAVE';

export interface ExportBottomSheetProps {
  step: ExportSheetStep | null;
  filmStock: FilmStockId;
  megapixelsText: string;
  params: FilmParams;
  nextSlotNumber: number;
  activeRecipe?: CustomRecipe | null;
  activeRecipeSlotNumber?: number | null;
  onStepChange: (step: ExportSheetStep) => void;
  onDismiss: () => void;
  onExportPhotoOnly: () => void;
  onSaveRecipe: (options: {
    name: string;
    includeExposure: boolean;
    alsoExport: boolean;
    updateRecipeId: string | null;
  }) => void;
}

export function ExportBottomSheet({
  step,
  filmStock,
  megapixelsText,
  params,
  nextSlotNumber,
  activeRecipe = null,
  activeRecipeSlotNumber = null,
  onStepChange,
  onDismiss,
  onExportPhotoOnly,
  onSaveRecipe,
}: ExportBottomSheetProps) {
  const [openCycle, setOpenCycle] = useState(0);
  const [wasOpen, setWasOpen] = useState(false);

  const isOpen = step !== null;
  if (isOpen !== wasOpen) {
    setWasOpen(isOpen);
    if (isOpen) {
      setOpenCycle((c) => c + 1);
    }
  }

  const displayedStep = useRetainedValue(step) ?? 'MENU';

  return (
    <DarkroomBottomSheet
      visible={isOpen}
      onDismiss={onDismiss}
      keyboardInteractive
      interceptBackButton={false}
    >
      <ExportBottomSheetBody
        key={openCycle}
        displayedStep={displayedStep}
        filmStock={filmStock}
        megapixelsText={megapixelsText}
        params={params}
        nextSlotNumber={nextSlotNumber}
        activeRecipe={activeRecipe}
        activeRecipeSlotNumber={activeRecipeSlotNumber}
        onStepChange={onStepChange}
        onExportPhotoOnly={onExportPhotoOnly}
        onSaveRecipe={onSaveRecipe}
      />
    </DarkroomBottomSheet>
  );
}

function ExportBottomSheetBody({
  displayedStep,
  filmStock,
  megapixelsText,
  params,
  nextSlotNumber,
  activeRecipe,
  activeRecipeSlotNumber,
  onStepChange,
  onExportPhotoOnly,
  onSaveRecipe,
}: {
  displayedStep: ExportSheetStep;
  filmStock: FilmStockId;
  megapixelsText: string;
  params: FilmParams;
  nextSlotNumber: number;
  activeRecipe: CustomRecipe | null;
  activeRecipeSlotNumber: number | null;
  onStepChange: (step: ExportSheetStep) => void;
  onExportPhotoOnly: () => void;
  onSaveRecipe: (options: {
    name: string;
    includeExposure: boolean;
    alsoExport: boolean;
    updateRecipeId: string | null;
  }) => void;
}) {
  const [isUpdateMode, setIsUpdateMode] = useState(activeRecipe != null);
  const [recipeName, setRecipeName] = useState(activeRecipe?.name ?? '');
  const [includeExposure, setIncludeExposure] = useState(
    activeRecipe != null ? activeRecipe.includeExposure : false
  );

  const effectiveUpdate =
    isUpdateMode && activeRecipe != null && activeRecipeSlotNumber != null;
  const displayedSlotNumber =
    effectiveUpdate && activeRecipeSlotNumber != null
      ? activeRecipeSlotNumber
      : nextSlotNumber;
  const alsoExport = displayedStep === 'EXPORT_AND_SAVE';

  const summaryText = useMemo(
    () => buildSaveSheetSummary(filmStock, params, includeExposure),
    [filmStock, params, includeExposure]
  );

  const filmDisplayName = FILM_STOCK_META[filmStock].displayName;

  const handleConfirm = useCallback(() => {
    const fallbackName =
      effectiveUpdate && activeRecipe
        ? activeRecipe.name
        : `${filmDisplayName} C${nextSlotNumber}`;
    const finalName = recipeName.trim() || fallbackName;
    const updateRecipeId =
      effectiveUpdate && activeRecipe ? activeRecipe.id : null;
    onSaveRecipe({
      name: finalName,
      includeExposure,
      alsoExport,
      updateRecipeId,
    });
  }, [
    activeRecipe,
    alsoExport,
    effectiveUpdate,
    filmDisplayName,
    includeExposure,
    nextSlotNumber,
    onSaveRecipe,
    recipeName,
  ]);

  if (displayedStep === 'MENU') {
    return (
      <View style={styles.menuContainer}>
        <View style={styles.menuHeader}>
          <View style={styles.menuTitleRow}>
            <FilmStockIcon stock={filmStock} width={36} height={27} />
            <Text style={styles.headerTitle}>Export</Text>
          </View>
          <Text style={styles.menuSubtitle}>
            {filmDisplayName} · {megapixelsText}
          </Text>
        </View>

        <SheetDivider />

        <View style={styles.actionsColumn}>
          <SheetActionRow
            icon={<ExportIcon size={20} tint={DarkroomColors.pureWhite} />}
            label="Export Photo"
            trailing={<Text style={styles.monoBadge}>JPEG</Text>}
            onPress={onExportPhotoOnly}
          />

          <SheetActionRow
            icon={<BookmarkIcon size={20} tint={DarkroomColors.pureWhite} />}
            label="Save Recipe"
            trailing={
              <ChevronRightIcon size={16} tint={DarkroomColors.white70} />
            }
            onPress={() => onStepChange('SAVE_ONLY')}
          />

          <SheetActionRow
            variant="primary"
            icon={
              <ExportAndSaveIcon size={20} tint={DarkroomColors.pureBlack} />
            }
            label="Export & Save Recipe"
            trailing={
              <ChevronRightIcon size={16} tint={DarkroomColors.pureBlack} />
            }
            onPress={() => onStepChange('EXPORT_AND_SAVE')}
          />
        </View>
      </View>
    );
  }

  return (
    <View style={styles.saveContainer}>
      <View style={styles.saveHeaderRow}>
        <View style={styles.saveHeaderLeft}>
          <Pressable
            onPress={() => onStepChange('MENU')}
            hitSlop={8}
            style={styles.backBtn}
          >
            <ChevronLeftIcon size={18} tint={DarkroomColors.pureWhite} />
          </Pressable>
          <Text style={styles.headerTitle}>Save Recipe</Text>
        </View>
        <View style={styles.saveHeaderRight}>
          <FilmStockIcon stock={filmStock} width={34} height={25} />
          <Text style={styles.slotLabel}>C{displayedSlotNumber}</Text>
        </View>
      </View>

      {activeRecipeSlotNumber != null ? (
        <SegmentedCapsule
          variant="dark"
          equalWidth
          options={['UPDATE', 'NEW'] as const}
          selected={isUpdateMode ? 'UPDATE' : 'NEW'}
          optionLabel={(mode) =>
            mode === 'UPDATE'
              ? `Update C${activeRecipeSlotNumber}`
              : 'Save as New'
          }
          onSelect={(mode) => {
            if (mode === 'UPDATE') {
              setIsUpdateMode(true);
              if (activeRecipe) {
                setRecipeName(activeRecipe.name);
                setIncludeExposure(activeRecipe.includeExposure);
              }
            } else {
              setIsUpdateMode(false);
              if (activeRecipe && recipeName === activeRecipe.name) {
                setRecipeName('');
              }
            }
          }}
        />
      ) : null}

      <SheetTextInputBox
        value={recipeName}
        onChangeText={(text) => setRecipeName(text.slice(0, 32))}
        placeholder={`${filmDisplayName} C${displayedSlotNumber}`}
        maxLength={32}
        returnKeyType="done"
      />

      <SheetMonoBox primaryText={summaryText} />

      <View style={styles.switchRow}>
        <Text style={styles.switchLabel}>Include Exposure</Text>
        <MonochromeSwitch
          checked={includeExposure}
          onCheckedChange={setIncludeExposure}
        />
      </View>

      <SheetButton
        label={
          alsoExport
            ? 'Export & Save'
            : effectiveUpdate
              ? 'Update Recipe'
              : 'Save Recipe'
        }
        variant="primary"
        fullWidth
        tall
        onPress={handleConfirm}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  menuContainer: {
    gap: 12,
  },
  menuHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  menuTitleRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
  },
  headerTitle: {
    color: DarkroomColors.pureWhite,
    fontFamily: DarkroomFonts.uiSemiBold,
    fontSize: 16,
    letterSpacing: -0.2,
  },
  menuSubtitle: {
    color: DarkroomColors.white70,
    fontFamily: DarkroomFonts.mono,
    fontVariant: ['tabular-nums'],
    fontSize: 11,
  },
  actionsColumn: {
    gap: 10,
  },
  monoBadge: {
    color: DarkroomColors.white70,
    fontFamily: DarkroomFonts.mono,
    fontSize: 11,
  },
  saveContainer: {
    gap: 14,
  },
  saveHeaderRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  saveHeaderLeft: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  backBtn: {
    width: 28,
    height: 28,
    borderRadius: 14,
    alignItems: 'center',
    justifyContent: 'center',
  },
  saveHeaderRight: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  slotLabel: {
    color: DarkroomColors.white70,
    fontFamily: DarkroomFonts.mono,
    fontVariant: ['tabular-nums'],
    fontSize: 11,
  },
  switchRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingVertical: 2,
  },
  switchLabel: {
    color: DarkroomColors.pureWhite,
    fontFamily: DarkroomFonts.uiMedium,
    fontSize: 13,
  },
});
