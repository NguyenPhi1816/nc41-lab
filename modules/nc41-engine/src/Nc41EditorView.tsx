import { requireNativeView } from 'expo';
import React from 'react';
import { Platform, View } from 'react-native';

import Nc41EngineModule from './Nc41EngineModule';
import type { Nc41EditorViewProps } from './Nc41Engine.types';

function loadNativeEditorView(): React.ComponentType<Nc41EditorViewProps> | null {
  if (Platform.OS === 'web' || !Nc41EngineModule) {
    return null;
  }
  try {
    return requireNativeView<Nc41EditorViewProps>('Nc41Engine', 'Nc41EditorView');
  } catch {
    return null;
  }
}

const NativeNc41EditorView = loadNativeEditorView();

export function Nc41EditorView(props: Nc41EditorViewProps) {
  if (!NativeNc41EditorView) {
    return <View {...props} />;
  }
  return <NativeNc41EditorView {...props} />;
}
