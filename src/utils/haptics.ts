import * as Haptics from 'expo-haptics';
import { Platform } from 'react-native';

/**
 * Triggers a subtle Fujifilm control dial / stepped slider detent tick.
 */
export function triggerDetentTick(): void {
  if (Platform.OS === 'web') return;
  if (Platform.OS === 'android') {
    Haptics.performAndroidHapticsAsync(Haptics.AndroidHaptics.Clock_Tick).catch(
      () => {}
    );
    return;
  }
  Haptics.selectionAsync().catch(() => {});
}

/**
 * Triggers a firmer tactile click (double-tap reset, shutter release).
 */
export function triggerConfirmHaptic(): void {
  if (Platform.OS === 'web') return;
  if (Platform.OS === 'android') {
    Haptics.performAndroidHapticsAsync(Haptics.AndroidHaptics.Long_Press).catch(
      () => {}
    );
    return;
  }
  Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium).catch(() => {});
}
