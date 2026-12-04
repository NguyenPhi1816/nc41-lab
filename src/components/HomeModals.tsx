import React, { useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';

import type { CustomRecipe } from '@/storage/darkroomStorage';
import { DarkroomColors, DarkroomFonts } from '@/theme/darkroom';
import {
  DarkroomBottomSheet,
  SheetActionRow,
  SheetButton,
  SheetButtonRow,
  SheetDivider,
  SheetStatRow,
  SheetTextInputBox,
  useRetainedValue,
} from './DarkroomBottomSheet';
import {
  ApertureLogoIcon,
  CameraOutlineIcon,
  FolderOutlineIcon,
  SlidersHeaderIcon,
} from './DarkroomIcons';
import { FilmStockIcon } from './FilmStockIcon';

export interface DarkroomActionBottomSheetProps {
  visible: boolean;
  onDismiss: () => void;
  onCameraPress: () => void;
  onImportRawPress: () => void;
  onNewRecipePress: () => void;
}

export function DarkroomActionBottomSheet({
  visible,
  onDismiss,
  onCameraPress,
  onImportRawPress,
  onNewRecipePress,
}: DarkroomActionBottomSheetProps) {
  return (
    <DarkroomBottomSheet visible={visible} onDismiss={onDismiss}>
      <View style={styles.sheetActions}>
        <SheetActionRow
          variant="primary"
          tall
          icon={<CameraOutlineIcon size={20} tint={DarkroomColors.pureBlack} />}
          label="Camera"
          trailing={<Text style={styles.primarySheetTag}>RAW</Text>}
          onPress={() => {
            onDismiss();
            onCameraPress();
          }}
        />

        <SheetActionRow
          tall
          icon={<FolderOutlineIcon size={20} tint={DarkroomColors.pureWhite} />}
          label="Import RAW"
          trailing={<Text style={styles.secondarySheetTag}>RAF · DNG</Text>}
          onPress={() => {
            onDismiss();
            onImportRawPress();
          }}
        />

        <SheetActionRow
          tall
          icon={<SlidersHeaderIcon size={20} tint={DarkroomColors.pureWhite} />}
          label="New Recipe"
          trailing={<Text style={styles.secondarySheetTag}>CUSTOM</Text>}
          onPress={() => {
            onDismiss();
            onNewRecipePress();
          }}
        />
      </View>
    </DarkroomBottomSheet>
  );
}

export function SettingsModal({
  visible,
  recipesCount,
  recentsCount,
  cacheSizeMb,
  onClearCache,
  onDismiss,
}: {
  visible: boolean;
  recipesCount: number;
  recentsCount: number;
  cacheSizeMb: number;
  onClearCache: () => void;
  onDismiss: () => void;
}) {
  return (
    <DarkroomBottomSheet visible={visible} onDismiss={onDismiss}>
      <View style={styles.container}>
        <View style={styles.headerRow}>
          <ApertureLogoIcon size={18} tint={DarkroomColors.pureWhite} />
          <Text style={styles.sheetTitle}>NC41 Lab</Text>
        </View>

        <SheetDivider />

        <View style={styles.statsList}>
          <SheetStatRow label="Engine" value="LibRaw · X-Processor 5" />
          <SheetStatRow label="Recipes" value={`${recipesCount}`} />
          <SheetStatRow
            label="Photo Cache"
            value={`${recentsCount} · ${cacheSizeMb.toFixed(1)} MB`}
          />
        </View>

        <SheetDivider />

        <SheetButtonRow>
          <SheetButton
            label="Clear Cache"
            variant="secondary"
            disabled={recentsCount === 0}
            onPress={onClearCache}
          />
          <SheetButton label="Done" variant="primary" onPress={onDismiss} />
        </SheetButtonRow>
      </View>
    </DarkroomBottomSheet>
  );
}

export function RenameRecipeModal({
  recipe,
  onDismiss,
  onConfirm,
}: {
  recipe: CustomRecipe | null;
  onDismiss: () => void;
  onConfirm: (newName: string) => void;
}) {
  const displayed = useRetainedValue(recipe);

  return (
    <DarkroomBottomSheet
      visible={recipe != null}
      onDismiss={onDismiss}
      keyboardInteractive
    >
      {displayed ? (
        <RenameRecipeSheetBody
          key={displayed.id}
          recipe={displayed}
          onDismiss={onDismiss}
          onConfirm={onConfirm}
        />
      ) : null}
    </DarkroomBottomSheet>
  );
}

function RenameRecipeSheetBody({
  recipe,
  onDismiss,
  onConfirm,
}: {
  recipe: CustomRecipe;
  onDismiss: () => void;
  onConfirm: (newName: string) => void;
}) {
  const [name, setName] = useState(recipe.name);

  return (
    <View style={styles.container}>
      <View style={styles.headerRow}>
        <FilmStockIcon stock={recipe.filmStock} width={36} height={27} />
        <Text style={styles.sheetTitle}>Rename Recipe</Text>
      </View>

      <SheetTextInputBox
        value={name}
        onChangeText={(text) => setName(text.slice(0, 32))}
        maxLength={32}
        autoFocus
        placeholder="Recipe Name"
        returnKeyType="done"
      />

      <SheetButtonRow>
        <SheetButton label="Cancel" variant="secondary" onPress={onDismiss} />
        <SheetButton
          label="Save"
          variant="primary"
          onPress={() => {
            const trimmed = name.trim();
            if (trimmed.length > 0) onConfirm(trimmed);
          }}
        />
      </SheetButtonRow>
    </View>
  );
}

export function RecipeOverflowModal({
  recipe,
  slotLabel,
  onDismiss,
  onEdit,
  onApplyToPhoto,
  onRename,
  onDuplicate,
  onCopyText,
  onDelete,
}: {
  recipe: CustomRecipe | null;
  slotLabel: string;
  onDismiss: () => void;
  onEdit: () => void;
  onApplyToPhoto: () => void;
  onRename: () => void;
  onDuplicate: () => void;
  onCopyText: () => void;
  onDelete: () => void;
}) {
  const incomingTarget = recipe ? { recipe, slotLabel } : null;
  const [retainedTarget, setRetainedTarget] = useState<{
    recipe: CustomRecipe;
    slotLabel: string;
  } | null>(incomingTarget);

  if (
    incomingTarget &&
    (retainedTarget?.recipe !== incomingTarget.recipe ||
      retainedTarget?.slotLabel !== incomingTarget.slotLabel)
  ) {
    setRetainedTarget(incomingTarget);
  }

  const displayed = incomingTarget ?? retainedTarget;

  return (
    <DarkroomBottomSheet visible={recipe != null} onDismiss={onDismiss}>
      {displayed ? (
        <View style={styles.menuContainer}>
          <View style={styles.menuHeaderRow}>
            <FilmStockIcon
              stock={displayed.recipe.filmStock}
              width={34}
              height={25}
            />
            <View style={styles.menuTitleCol}>
              <Text style={styles.sheetTitle} numberOfLines={1}>
                {displayed.recipe.name}
              </Text>
              <Text style={styles.menuSlotTag}>{displayed.slotLabel}</Text>
            </View>
          </View>

          <SheetDivider />

          <Pressable
            onPress={onEdit}
            style={({ pressed }) => [styles.menuRow, pressed && styles.pressed]}
          >
            <Text style={styles.menuRowText}>Edit Recipe</Text>
          </Pressable>
          <Pressable
            onPress={onApplyToPhoto}
            style={({ pressed }) => [styles.menuRow, pressed && styles.pressed]}
          >
            <Text style={styles.menuRowText}>Apply to Photo</Text>
          </Pressable>
          <Pressable
            onPress={onRename}
            style={({ pressed }) => [styles.menuRow, pressed && styles.pressed]}
          >
            <Text style={styles.menuRowText}>Rename</Text>
          </Pressable>
          <Pressable
            onPress={onDuplicate}
            style={({ pressed }) => [styles.menuRow, pressed && styles.pressed]}
          >
            <Text style={styles.menuRowText}>Duplicate</Text>
          </Pressable>
          <Pressable
            onPress={onCopyText}
            style={({ pressed }) => [styles.menuRow, pressed && styles.pressed]}
          >
            <Text style={styles.menuRowText}>Copy Recipe</Text>
          </Pressable>

          <SheetDivider />

          <Pressable
            onPress={onDelete}
            style={({ pressed }) => [styles.menuRow, pressed && styles.pressed]}
          >
            <Text style={styles.menuDeleteText}>Delete</Text>
          </Pressable>
        </View>
      ) : null}
    </DarkroomBottomSheet>
  );
}

const styles = StyleSheet.create({
  sheetActions: {
    gap: 10,
  },
  primarySheetTag: {
    color: 'rgba(0, 0, 0, 0.8)',
    fontFamily: DarkroomFonts.monoMedium,
    fontSize: 11,
  },
  secondarySheetTag: {
    color: DarkroomColors.white70,
    fontFamily: DarkroomFonts.mono,
    fontSize: 11,
  },
  container: {
    gap: 14,
  },
  headerRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
  },
  sheetTitle: {
    color: DarkroomColors.pureWhite,
    fontFamily: DarkroomFonts.uiSemiBold,
    fontSize: 16,
    letterSpacing: -0.2,
  },
  statsList: {
    gap: 10,
  },
  menuContainer: {
    gap: 4,
  },
  menuHeaderRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    paddingBottom: 10,
  },
  menuTitleCol: {
    flex: 1,
    gap: 2,
  },
  menuSlotTag: {
    color: DarkroomColors.muted,
    fontFamily: DarkroomFonts.monoSemiBold,
    fontSize: 11,
  },
  menuRow: {
    paddingVertical: 12,
  },
  menuRowText: {
    color: DarkroomColors.pureWhite,
    fontFamily: DarkroomFonts.uiMedium,
    fontSize: 14,
  },
  menuDeleteText: {
    color: DarkroomColors.destructiveText,
    fontFamily: DarkroomFonts.uiMedium,
    fontSize: 14,
  },
  pressed: {
    opacity: 0.72,
  },
});
