import {
  BottomSheetBackdrop,
  BottomSheetModal,
  BottomSheetTextInput,
  BottomSheetView,
  type BottomSheetBackdropProps,
} from '@gorhom/bottom-sheet';
import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  BackHandler,
  Pressable,
  StyleSheet,
  Text,
  View,
  type TextInputProps,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { DarkroomColors, DarkroomFonts, DarkroomRadii } from '@/theme/darkroom';

/**
 * Keeps the last non-null value visible while a bottom sheet plays its
 * close animation after the parent clears the target item to `null`.
 */
export function useRetainedValue<T>(value: T | null | undefined): T | null {
  const [retained, setRetained] = useState<T | null>(value ?? null);
  if (value != null && value !== retained) {
    setRetained(value);
  }
  return value ?? retained;
}

export interface DarkroomBottomSheetProps {
  visible: boolean;
  onDismiss: () => void;
  keyboardInteractive?: boolean;
  interceptBackButton?: boolean;
  children: React.ReactNode;
}

/**
 * Shared BottomSheetModal container with darkroom styling, backdrop,
 * safe-area bottom padding, and Android back-button dismissal.
 */
export function DarkroomBottomSheet({
  visible,
  onDismiss,
  keyboardInteractive = false,
  interceptBackButton = true,
  children,
}: DarkroomBottomSheetProps) {
  const modalRef = useRef<BottomSheetModal>(null);
  const insets = useSafeAreaInsets();
  const isPresentedRef = useRef(false);

  useEffect(() => {
    if (visible && !isPresentedRef.current) {
      isPresentedRef.current = true;
      modalRef.current?.present();
    } else if (!visible && isPresentedRef.current) {
      isPresentedRef.current = false;
      modalRef.current?.dismiss();
    }
  }, [visible]);

  useEffect(() => {
    if (!visible || !interceptBackButton) return;
    const sub = BackHandler.addEventListener('hardwareBackPress', () => {
      modalRef.current?.dismiss();
      return true;
    });
    return () => sub.remove();
  }, [visible, interceptBackButton]);

  const handleDismiss = useCallback(() => {
    isPresentedRef.current = false;
    onDismiss();
  }, [onDismiss]);

  const renderBackdrop = useCallback(
    (props: BottomSheetBackdropProps) => (
      <BottomSheetBackdrop
        {...props}
        disappearsOnIndex={-1}
        appearsOnIndex={0}
        opacity={0.65}
        pressBehavior="close"
      />
    ),
    []
  );

  return (
    <BottomSheetModal
      ref={modalRef}
      enableDynamicSizing
      enablePanDownToClose
      keyboardBehavior={keyboardInteractive ? 'interactive' : undefined}
      keyboardBlurBehavior={keyboardInteractive ? 'restore' : undefined}
      onDismiss={handleDismiss}
      backdropComponent={renderBackdrop}
      backgroundStyle={styles.sheetBackground}
      handleIndicatorStyle={styles.dragHandle}
    >
      <BottomSheetView
        style={[
          styles.content,
          { paddingBottom: Math.max(insets.bottom, 16) + 12 },
        ]}
      >
        {children}
      </BottomSheetView>
    </BottomSheetModal>
  );
}

export function SheetDivider() {
  return <View style={styles.divider} />;
}

export function SheetStatRow({
  label,
  value,
}: {
  label: string;
  value: string;
}) {
  return (
    <View style={styles.statRow}>
      <Text style={styles.statLabel}>{label}</Text>
      <Text style={styles.statValue} numberOfLines={1}>
        {value}
      </Text>
    </View>
  );
}

export function SheetMonoBox({
  primaryText,
  secondaryText,
}: {
  primaryText: string;
  secondaryText?: string | null;
}) {
  return (
    <View style={styles.monoBox}>
      <Text
        style={
          secondaryText !== undefined
            ? styles.monoBoxPrimary
            : styles.monoBoxBody
        }
        numberOfLines={secondaryText !== undefined ? 1 : undefined}
      >
        {primaryText}
      </Text>
      {secondaryText ? (
        <Text style={styles.monoBoxSecondary} numberOfLines={1}>
          {secondaryText}
        </Text>
      ) : null}
    </View>
  );
}

export type SheetButtonVariant = 'primary' | 'secondary' | 'destructive';

export function SheetButton({
  label,
  variant = 'primary',
  disabled = false,
  fullWidth = false,
  tall = false,
  onPress,
}: {
  label: string;
  variant?: SheetButtonVariant;
  disabled?: boolean;
  fullWidth?: boolean;
  tall?: boolean;
  onPress: () => void;
}) {
  return (
    <Pressable
      disabled={disabled}
      onPress={onPress}
      style={({ pressed }) => [
        styles.btnBase,
        tall ? styles.btnTall : styles.btnStandard,
        fullWidth ? styles.btnFull : styles.btnFlex,
        variant === 'primary'
          ? styles.btnPrimary
          : variant === 'destructive'
            ? styles.btnDestructive
            : styles.btnSecondary,
        pressed && styles.pressed,
      ]}
    >
      <Text
        style={[
          styles.btnTextBase,
          variant === 'primary'
            ? styles.btnTextPrimary
            : variant === 'destructive'
              ? styles.btnTextDestructive
              : [
                  styles.btnTextSecondary,
                  disabled && { color: DarkroomColors.muted },
                ],
        ]}
      >
        {label}
      </Text>
    </Pressable>
  );
}

export function SheetButtonRow({ children }: { children: React.ReactNode }) {
  return <View style={styles.buttonRow}>{children}</View>;
}

export function SheetActionRow({
  icon,
  label,
  trailing,
  variant = 'secondary',
  tall = false,
  onPress,
}: {
  icon: React.ReactNode;
  label: string;
  trailing?: React.ReactNode;
  variant?: 'primary' | 'secondary';
  tall?: boolean;
  onPress: () => void;
}) {
  const isPrimary = variant === 'primary';
  return (
    <Pressable
      onPress={onPress}
      style={({ pressed }) => [
        styles.actionRow,
        tall ? styles.actionRowTall : styles.actionRowStandard,
        isPrimary ? styles.actionRowPrimary : styles.actionRowSecondary,
        pressed && styles.pressed,
      ]}
    >
      <View style={styles.actionLeft}>
        {icon}
        <Text
          style={
            isPrimary ? styles.actionLabelPrimary : styles.actionLabelSecondary
          }
        >
          {label}
        </Text>
      </View>
      {trailing}
    </Pressable>
  );
}

export function SheetTextInputBox(props: TextInputProps) {
  return (
    <View style={styles.inputBox}>
      <BottomSheetTextInput
        placeholderTextColor={DarkroomColors.muted}
        selectionColor={DarkroomColors.pureWhite}
        {...props}
        style={[styles.textInput, props.style]}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  sheetBackground: {
    backgroundColor: DarkroomColors.surfaceSheet,
    borderTopWidth: 1,
    borderLeftWidth: 1,
    borderRightWidth: 1,
    borderColor: DarkroomColors.outlineSheet,
    borderTopLeftRadius: DarkroomRadii.sheetTop,
    borderTopRightRadius: DarkroomRadii.sheetTop,
  },
  dragHandle: {
    width: 32,
    height: 2,
    backgroundColor: DarkroomColors.white80,
  },
  content: {
    paddingHorizontal: 16,
    paddingTop: 6,
  },
  divider: {
    height: 1,
    backgroundColor: DarkroomColors.outline,
  },
  statRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 12,
  },
  statLabel: {
    color: DarkroomColors.muted,
    fontFamily: DarkroomFonts.ui,
    fontSize: 12,
  },
  statValue: {
    flexShrink: 1,
    color: DarkroomColors.pureWhite,
    fontFamily: DarkroomFonts.mono,
    fontVariant: ['tabular-nums'],
    fontSize: 12,
    textAlign: 'right',
  },
  monoBox: {
    borderRadius: DarkroomRadii.card,
    backgroundColor: DarkroomColors.pureBlack,
    borderWidth: 1,
    borderColor: DarkroomColors.outline,
    paddingHorizontal: 12,
    paddingVertical: 11,
    gap: 4,
  },
  monoBoxPrimary: {
    color: DarkroomColors.pureWhite,
    fontFamily: DarkroomFonts.uiSemiBold,
    fontSize: 13,
  },
  monoBoxSecondary: {
    color: DarkroomColors.muted,
    fontFamily: DarkroomFonts.mono,
    fontVariant: ['tabular-nums'],
    fontSize: 11,
  },
  monoBoxBody: {
    color: 'rgba(255, 255, 255, 0.82)',
    fontFamily: DarkroomFonts.mono,
    fontVariant: ['tabular-nums'],
    fontSize: 11,
    lineHeight: 16,
  },
  buttonRow: {
    flexDirection: 'row',
    gap: 10,
  },
  btnBase: {
    borderRadius: DarkroomRadii.pill,
    alignItems: 'center',
    justifyContent: 'center',
  },
  btnStandard: {
    height: 44,
  },
  btnTall: {
    height: 48,
  },
  btnFlex: {
    flex: 1,
  },
  btnFull: {
    width: '100%',
  },
  btnPrimary: {
    backgroundColor: DarkroomColors.pureWhite,
  },
  btnSecondary: {
    backgroundColor: DarkroomColors.surfaceHigh,
    borderWidth: 1,
    borderColor: DarkroomColors.outlineSheet,
  },
  btnDestructive: {
    backgroundColor: DarkroomColors.destructive,
  },
  btnTextBase: {
    fontSize: 13,
  },
  btnTextPrimary: {
    color: DarkroomColors.pureBlack,
    fontFamily: DarkroomFonts.uiSemiBold,
  },
  btnTextSecondary: {
    color: DarkroomColors.pureWhite,
    fontFamily: DarkroomFonts.uiMedium,
  },
  btnTextDestructive: {
    color: DarkroomColors.pureWhite,
    fontFamily: DarkroomFonts.uiSemiBold,
  },
  actionRow: {
    borderRadius: DarkroomRadii.card,
    paddingHorizontal: 16,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  actionRowStandard: {
    height: 52,
  },
  actionRowTall: {
    height: 56,
  },
  actionRowPrimary: {
    backgroundColor: DarkroomColors.pureWhite,
  },
  actionRowSecondary: {
    backgroundColor: DarkroomColors.surfaceHigh,
    borderWidth: 1,
    borderColor: DarkroomColors.outline,
  },
  actionLeft: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
  },
  actionLabelPrimary: {
    color: DarkroomColors.pureBlack,
    fontFamily: DarkroomFonts.uiSemiBold,
    fontSize: 14,
  },
  actionLabelSecondary: {
    color: DarkroomColors.pureWhite,
    fontFamily: DarkroomFonts.uiMedium,
    fontSize: 14,
  },
  inputBox: {
    height: 48,
    borderRadius: DarkroomRadii.card,
    backgroundColor: DarkroomColors.surfaceHigh,
    borderWidth: 1,
    borderColor: 'rgba(255, 255, 255, 0.35)',
    paddingHorizontal: 14,
    justifyContent: 'center',
  },
  textInput: {
    color: DarkroomColors.pureWhite,
    fontFamily: DarkroomFonts.uiMedium,
    fontSize: 14,
    paddingVertical: 0,
  },
  pressed: {
    opacity: 0.85,
  },
});
