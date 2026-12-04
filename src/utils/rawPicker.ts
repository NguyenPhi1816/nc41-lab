import * as DocumentPicker from 'expo-document-picker';
import { router } from 'expo-router';

import type { CustomRecipe } from '@/storage/darkroomStorage';
import { useDarkroomStore } from '@/store/useDarkroomStore';

/**
 * Opens the system document picker for RAW (.RAF, .DNG) or standard images,
 * decodes into the Darkroom Editor native engine, and navigates to /editor.
 */
export async function pickAndOpenRawInEditor(options?: {
  recipeToApply?: CustomRecipe | null;
  navigateToEditor?: boolean;
}): Promise<boolean> {
  const result = await DocumentPicker.getDocumentAsync({
    type: '*/*',
    copyToCacheDirectory: true,
    multiple: false,
  });

  if (result.canceled || !result.assets || result.assets.length === 0) {
    return false;
  }

  const asset = result.assets[0];
  const store = useDarkroomStore.getState();
  const recipe = options?.recipeToApply ?? store.pendingRecipeToApply ?? null;
  store.setPendingRecipeToApply(null);

  if (options?.navigateToEditor !== false) {
    router.push('/editor');
  }

  const ok = await store.openRawUriInEditor(asset.uri, asset.name, recipe);
  if (!ok && options?.navigateToEditor !== false && !store.activeEditorSession.hasImage) {
    if (router.canGoBack()) {
      router.back();
    }
  }
  return ok;
}
