import { requireNativeView } from 'expo';
import React from 'react';
import { Platform, View } from 'react-native';

import Nc41EngineModule from './Nc41EngineModule';
import type { Nc41CameraViewProps } from './Nc41Engine.types';

function loadNativeCameraView(): React.ComponentType<Nc41CameraViewProps> | null {
  if (Platform.OS === 'web' || !Nc41EngineModule) {
    return null;
  }
  try {
    return requireNativeView<Nc41CameraViewProps>('Nc41Engine', 'Nc41CameraView');
  } catch {
    return null;
  }
}

const NativeNc41CameraView = loadNativeCameraView();

export function Nc41CameraView(props: Nc41CameraViewProps) {
  if (!NativeNc41CameraView) {
    return <View {...props} />;
  }
  return <NativeNc41CameraView {...props} />;
}
