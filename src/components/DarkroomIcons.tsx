import React, { useEffect } from 'react';
import Animated, {
  Easing,
  useAnimatedProps,
  useSharedValue,
  withTiming,
} from 'react-native-reanimated';
import Svg, { Circle, Line, Path, Rect } from 'react-native-svg';

import { DarkroomColors } from '@/theme/darkroom';

const AnimatedPath = Animated.createAnimatedComponent(Path);

export interface IconProps {
  size?: number;
  tint?: string;
}

export function ApertureLogoIcon({
  size = 20,
  tint = DarkroomColors.pureWhite,
}: IconProps) {
  return (
    <Svg width={size} height={size} viewBox="0 0 24 24" fill="none">
      <Circle
        cx={12}
        cy={12}
        r={9.5}
        stroke={tint}
        strokeWidth={1.5}
        strokeLinecap="round"
        strokeLinejoin="round"
      />
      <Circle
        cx={12}
        cy={12}
        r={3}
        stroke={tint}
        strokeWidth={1.5}
        strokeLinecap="round"
        strokeLinejoin="round"
      />
      <Line
        x1={12}
        y1={2.5}
        x2={14.6}
        y2={10.5}
        stroke={tint}
        strokeWidth={1.5}
        strokeLinecap="round"
      />
      <Line
        x1={20.2}
        y1={7.2}
        x2={14.6}
        y2={13.5}
        stroke={tint}
        strokeWidth={1.5}
        strokeLinecap="round"
      />
      <Line
        x1={20.2}
        y1={16.8}
        x2={12}
        y2={15}
        stroke={tint}
        strokeWidth={1.5}
        strokeLinecap="round"
      />
      <Line
        x1={12}
        y1={21.5}
        x2={9.4}
        y2={13.5}
        stroke={tint}
        strokeWidth={1.5}
        strokeLinecap="round"
      />
      <Line
        x1={3.8}
        y1={16.8}
        x2={9.4}
        y2={10.5}
        stroke={tint}
        strokeWidth={1.5}
        strokeLinecap="round"
      />
      <Line
        x1={3.8}
        y1={7.2}
        x2={12}
        y2={9}
        stroke={tint}
        strokeWidth={1.5}
        strokeLinecap="round"
      />
    </Svg>
  );
}

export function ImportPhotoIcon({
  size = 20,
  tint = DarkroomColors.pureWhite,
}: IconProps) {
  return (
    <Svg width={size} height={size} viewBox="0 0 24 24" fill="none">
      <Rect
        x={3.5}
        y={4.5}
        width={17}
        height={15}
        rx={2}
        stroke={tint}
        strokeWidth={1.4}
        strokeLinecap="round"
        strokeLinejoin="round"
      />
      <Circle cx={9} cy={9.5} r={1.5} stroke={tint} strokeWidth={1.4} />
      <Path
        d="M 20.5 15.5 L 16 11 L 6.5 19.5"
        stroke={tint}
        strokeWidth={1.4}
        strokeLinecap="round"
        strokeLinejoin="round"
      />
      <Line
        x1={12}
        y1={2}
        x2={12}
        y2={8}
        stroke={tint}
        strokeWidth={1.4}
        strokeLinecap="round"
      />
      <Path
        d="M 9.5 4.5 L 12 2 L 14.5 4.5"
        stroke={tint}
        strokeWidth={1.4}
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </Svg>
  );
}

export function UndoIcon({
  size = 20,
  tint = DarkroomColors.pureWhite,
}: IconProps) {
  return (
    <Svg width={size} height={size} viewBox="0 0 24 24" fill="none">
      <Path
        d="M 8.5 4.5 L 4 9 L 8.5 13.5"
        stroke={tint}
        strokeWidth={1.5}
        strokeLinecap="round"
        strokeLinejoin="round"
      />
      <Path
        d="M 4 9 L 14 9 A 5.25 5.25 0 0 1 14 19.5 L 10 19.5"
        stroke={tint}
        strokeWidth={1.5}
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </Svg>
  );
}

export function RedoIcon({
  size = 20,
  tint = DarkroomColors.pureWhite,
}: IconProps) {
  return (
    <Svg width={size} height={size} viewBox="0 0 24 24" fill="none">
      <Path
        d="M 15.5 4.5 L 20 9 L 15.5 13.5"
        stroke={tint}
        strokeWidth={1.5}
        strokeLinecap="round"
        strokeLinejoin="round"
      />
      <Path
        d="M 20 9 L 10 9 A 5.25 5.25 0 0 0 10 19.5 L 14 19.5"
        stroke={tint}
        strokeWidth={1.5}
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </Svg>
  );
}

export function ResetIcon({
  size = 20,
  tint = DarkroomColors.pureWhite,
}: IconProps) {
  return (
    <Svg width={size} height={size} viewBox="0 0 24 24" fill="none">
      <Path
        d="M 6.343 6.343 A 8 8 0 1 1 4 12"
        stroke={tint}
        strokeWidth={1.4}
        strokeLinecap="round"
        strokeLinejoin="round"
      />
      <Path
        d="M 4 4 L 4 8.5 L 8.5 8.5"
        stroke={tint}
        strokeWidth={1.4}
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </Svg>
  );
}

export function ExportIcon({
  size = 20,
  tint = DarkroomColors.pureWhite,
}: IconProps) {
  return (
    <Svg width={size} height={size} viewBox="0 0 24 24" fill="none">
      <Line
        x1={12}
        y1={15}
        x2={12}
        y2={4}
        stroke={tint}
        strokeWidth={1.4}
        strokeLinecap="round"
      />
      <Path
        d="M 7.5 8.5 L 12 4 L 16.5 8.5"
        stroke={tint}
        strokeWidth={1.4}
        strokeLinecap="round"
        strokeLinejoin="round"
      />
      <Path
        d="M 4.5 15 L 4.5 18.5 Q 4.5 20.5 6.5 20.5 L 17.5 20.5 Q 19.5 20.5 19.5 18.5 L 19.5 15"
        stroke={tint}
        strokeWidth={1.4}
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </Svg>
  );
}

export function CompareSplitIcon({
  size = 16,
  tint = DarkroomColors.pureWhite,
}: IconProps) {
  return (
    <Svg width={size} height={size} viewBox="0 0 24 24" fill="none">
      <Rect
        x={12}
        y={4}
        width={8}
        height={16}
        rx={2}
        fill={tint}
        fillOpacity={0.25}
      />
      <Rect
        x={4}
        y={4}
        width={16}
        height={16}
        rx={2}
        stroke={tint}
        strokeWidth={1.5}
        strokeLinecap="round"
        strokeLinejoin="round"
      />
      <Line x1={12} y1={4} x2={12} y2={20} stroke={tint} strokeWidth={1.5} />
    </Svg>
  );
}

export function SlidersHeaderIcon({
  size = 16,
  tint = DarkroomColors.pureWhite,
}: IconProps) {
  return (
    <Svg width={size} height={size} viewBox="0 0 24 24" fill="none">
      <Line
        x1={4}
        y1={7}
        x2={20}
        y2={7}
        stroke={tint}
        strokeWidth={1.5}
        strokeLinecap="round"
      />
      <Circle cx={9} cy={7} r={2} fill={tint} />
      <Line
        x1={4}
        y1={12}
        x2={20}
        y2={12}
        stroke={tint}
        strokeWidth={1.5}
        strokeLinecap="round"
      />
      <Circle cx={15} cy={12} r={2} fill={tint} />
      <Line
        x1={4}
        y1={17}
        x2={20}
        y2={17}
        stroke={tint}
        strokeWidth={1.5}
        strokeLinecap="round"
      />
      <Circle cx={11} cy={17} r={2} fill={tint} />
    </Svg>
  );
}

export function ChevronToggleIcon({
  expanded,
  size = 16,
  tint = DarkroomColors.pureWhite,
}: IconProps & { expanded: boolean }) {
  const progress = useSharedValue(expanded ? 1 : 0);

  useEffect(() => {
    progress.value = withTiming(expanded ? 1 : 0, {
      duration: 180,
      easing: Easing.out(Easing.cubic),
    });
  }, [expanded, progress]);

  const animatedProps = useAnimatedProps(() => {
    const topY = 9 + 6 * (1 - progress.value);
    const tipY = 15 - 6 * (1 - progress.value);
    return {
      d: `M 6 ${topY} L 12 ${tipY} L 18 ${topY}`,
    };
  });

  return (
    <Svg width={size} height={size} viewBox="0 0 24 24" fill="none">
      <AnimatedPath
        animatedProps={animatedProps}
        stroke={tint}
        strokeWidth={1.5}
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </Svg>
  );
}

export function SettingsIcon({
  size = 20,
  tint = DarkroomColors.pureWhite,
}: IconProps) {
  const rays = [0, 45, 90, 135, 180, 225, 270, 315];
  return (
    <Svg width={size} height={size} viewBox="0 0 24 24" fill="none">
      <Circle cx={12} cy={12} r={3.1} stroke={tint} strokeWidth={1.4} />
      <Circle cx={12} cy={12} r={6.6} stroke={tint} strokeWidth={1.4} />
      {rays.map((deg) => {
        const rad = (deg * Math.PI) / 180;
        const cosA = Math.cos(rad);
        const sinA = Math.sin(rad);
        return (
          <Line
            key={deg}
            x1={12 + cosA * 6.8}
            y1={12 + sinA * 6.8}
            x2={12 + cosA * 9.5}
            y2={12 + sinA * 9.5}
            stroke={tint}
            strokeWidth={2}
            strokeLinecap="round"
          />
        );
      })}
    </Svg>
  );
}

export function DarkroomGridIcon({
  size = 20,
  tint = DarkroomColors.pureWhite,
}: IconProps) {
  return (
    <Svg width={size} height={size} viewBox="0 0 24 24" fill="none">
      <Rect
        x={3.5}
        y={3.5}
        width={7}
        height={7}
        rx={1.6}
        stroke={tint}
        strokeWidth={1.6}
      />
      <Rect
        x={13.5}
        y={3.5}
        width={7}
        height={7}
        rx={1.6}
        stroke={tint}
        strokeWidth={1.6}
      />
      <Rect
        x={3.5}
        y={13.5}
        width={7}
        height={7}
        rx={1.6}
        stroke={tint}
        strokeWidth={1.6}
      />
      <Rect
        x={13.5}
        y={13.5}
        width={7}
        height={7}
        rx={1.6}
        stroke={tint}
        strokeWidth={1.6}
      />
    </Svg>
  );
}

export function PlusIcon({
  size = 20,
  tint = DarkroomColors.pureBlack,
}: IconProps) {
  return (
    <Svg width={size} height={size} viewBox="0 0 24 24" fill="none">
      <Line
        x1={12}
        y1={5}
        x2={12}
        y2={19}
        stroke={tint}
        strokeWidth={2}
        strokeLinecap="round"
      />
      <Line
        x1={5}
        y1={12}
        x2={19}
        y2={12}
        stroke={tint}
        strokeWidth={2}
        strokeLinecap="round"
      />
    </Svg>
  );
}

export function ChevronRightIcon({
  size = 16,
  tint = DarkroomColors.muted,
}: IconProps) {
  return (
    <Svg width={size} height={size} viewBox="0 0 24 24" fill="none">
      <Path
        d="M 9 6 L 15 12 L 9 18"
        stroke={tint}
        strokeWidth={1.6}
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </Svg>
  );
}

export function ChevronLeftIcon({
  size = 18,
  tint = DarkroomColors.pureWhite,
}: IconProps) {
  return (
    <Svg width={size} height={size} viewBox="0 0 24 24" fill="none">
      <Path
        d="M 15 6 L 9 12 L 15 18"
        stroke={tint}
        strokeWidth={1.6}
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </Svg>
  );
}

export function BookmarkIcon({
  size = 20,
  tint = DarkroomColors.pureWhite,
}: IconProps) {
  return (
    <Svg width={size} height={size} viewBox="0 0 24 24" fill="none">
      <Path
        d="M 18.5 21 L 12 16 L 5.5 21 L 5.5 5.2 Q 5.5 3.2 7.5 3.2 L 16.5 3.2 Q 18.5 3.2 18.5 5.2 Z"
        stroke={tint}
        strokeWidth={1.5}
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </Svg>
  );
}

export function ExportAndSaveIcon({
  size = 20,
  tint = DarkroomColors.pureBlack,
}: IconProps) {
  return (
    <Svg width={size} height={size} viewBox="0 0 24 24" fill="none">
      <Line
        x1={12}
        y1={13}
        x2={12}
        y2={3}
        stroke={tint}
        strokeWidth={1.6}
        strokeLinecap="round"
      />
      <Path
        d="M 8 7 L 12 3 L 16 7"
        stroke={tint}
        strokeWidth={1.6}
        strokeLinecap="round"
        strokeLinejoin="round"
      />
      <Path
        d="M 5 13 L 5 19.5 L 12 15.5 L 19 19.5 L 19 13"
        stroke={tint}
        strokeWidth={1.6}
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </Svg>
  );
}

export function MoreVertIcon({
  size = 18,
  tint = DarkroomColors.white70,
}: IconProps) {
  return (
    <Svg width={size} height={size} viewBox="0 0 24 24" fill="none">
      <Circle cx={12} cy={5} r={1.4} fill={tint} />
      <Circle cx={12} cy={12} r={1.4} fill={tint} />
      <Circle cx={12} cy={19} r={1.4} fill={tint} />
    </Svg>
  );
}

export function TrashIcon({
  size = 16,
  tint = DarkroomColors.pureWhite,
}: IconProps) {
  return (
    <Svg width={size} height={size} viewBox="0 0 24 24" fill="none">
      <Line
        x1={4}
        y1={6.5}
        x2={20}
        y2={6.5}
        stroke={tint}
        strokeWidth={1.5}
        strokeLinecap="round"
      />
      <Path
        d="M 9 6.5 L 9 4.5 Q 9 3.2 10.3 3.2 L 13.7 3.2 Q 15 3.2 15 4.5 L 15 6.5"
        stroke={tint}
        strokeWidth={1.5}
        strokeLinecap="round"
        strokeLinejoin="round"
      />
      <Path
        d="M 6.2 6.5 L 7.2 19.2 Q 7.3 20.6 8.7 20.6 L 15.3 20.6 Q 16.7 20.6 16.8 19.2 L 17.8 6.5"
        stroke={tint}
        strokeWidth={1.5}
        strokeLinecap="round"
        strokeLinejoin="round"
      />
      <Line
        x1={10.2}
        y1={10.2}
        x2={10.5}
        y2={17}
        stroke={tint}
        strokeWidth={1.4}
        strokeLinecap="round"
      />
      <Line
        x1={13.8}
        y1={10.2}
        x2={13.5}
        y2={17}
        stroke={tint}
        strokeWidth={1.4}
        strokeLinecap="round"
      />
    </Svg>
  );
}

export function CloseIcon({
  size = 20,
  tint = DarkroomColors.pureWhite,
}: IconProps) {
  return (
    <Svg width={size} height={size} viewBox="0 0 24 24" fill="none">
      <Line
        x1={18}
        y1={6}
        x2={6}
        y2={18}
        stroke={tint}
        strokeWidth={1.5}
        strokeLinecap="round"
      />
      <Line
        x1={6}
        y1={6}
        x2={18}
        y2={18}
        stroke={tint}
        strokeWidth={1.5}
        strokeLinecap="round"
      />
    </Svg>
  );
}

export function CameraOutlineIcon({
  size = 20,
  tint = DarkroomColors.pureBlack,
}: IconProps) {
  return (
    <Svg width={size} height={size} viewBox="0 0 24 24" fill="none">
      <Path
        d="M 22.5 18.8 Q 22.5 20.8 20.5 20.8 L 3.5 20.8 Q 1.5 20.8 1.5 18.8 L 1.5 8.2 Q 1.5 6.2 3.5 6.2 L 7.2 6.2 L 9.1 3.3 L 14.9 3.3 L 16.8 6.2 L 20.5 6.2 Q 22.5 6.2 22.5 8.2 Z"
        stroke={tint}
        strokeWidth={1.6}
        strokeLinecap="round"
        strokeLinejoin="round"
      />
      <Circle cx={12} cy={13.2} r={3.9} stroke={tint} strokeWidth={1.6} />
    </Svg>
  );
}

export function FolderOutlineIcon({
  size = 20,
  tint = DarkroomColors.pureWhite,
}: IconProps) {
  return (
    <Svg width={size} height={size} viewBox="0 0 24 24" fill="none">
      <Path
        d="M 21.5 18.6 Q 21.5 20.5 19.6 20.5 L 4.4 20.5 Q 2.5 20.5 2.5 18.6 L 2.5 5.4 Q 2.5 3.5 4.4 3.5 L 9.2 3.5 L 11.2 6.5 L 19.6 6.5 Q 21.5 6.5 21.5 8.4 Z"
        stroke={tint}
        strokeWidth={1.5}
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </Svg>
  );
}

export function GridRuleOfThirdsIcon({
  size = 20,
  tint = DarkroomColors.pureWhite,
}: IconProps) {
  return (
    <Svg width={size} height={size} viewBox="0 0 24 24" fill="none">
      <Rect
        x={3}
        y={3}
        width={18}
        height={18}
        rx={1.5}
        stroke={tint}
        strokeWidth={1.5}
        strokeLinecap="round"
        strokeLinejoin="round"
      />
      <Line x1={9} y1={3} x2={9} y2={21} stroke={tint} strokeWidth={1.5} />
      <Line x1={15} y1={3} x2={15} y2={21} stroke={tint} strokeWidth={1.5} />
      <Line x1={3} y1={9} x2={21} y2={9} stroke={tint} strokeWidth={1.5} />
      <Line x1={3} y1={15} x2={21} y2={15} stroke={tint} strokeWidth={1.5} />
    </Svg>
  );
}

export function FlashIcon({
  enabled,
  size = 20,
  tint = DarkroomColors.pureWhite,
}: IconProps & { enabled: boolean }) {
  if (enabled) {
    return (
      <Svg width={size} height={size} viewBox="0 0 24 24" fill="none">
        <Path
          d="M 13 2 L 3.5 13.5 L 12 13.5 L 11 22 L 20.5 10.5 L 12 10.5 Z"
          stroke={tint}
          strokeWidth={1.5}
          strokeLinecap="round"
          strokeLinejoin="round"
        />
      </Svg>
    );
  }
  return (
    <Svg width={size} height={size} viewBox="0 0 24 24" fill="none">
      <Path
        d="M 12.41 6.75 L 13 2 L 10.57 4.92"
        stroke={tint}
        strokeWidth={1.5}
        strokeLinecap="round"
        strokeLinejoin="round"
      />
      <Path
        d="M 18.57 12.91 L 21 10 L 15.66 10"
        stroke={tint}
        strokeWidth={1.5}
        strokeLinecap="round"
        strokeLinejoin="round"
      />
      <Path
        d="M 8 8 L 3 14 L 12 14 L 11 22 L 16 16"
        stroke={tint}
        strokeWidth={1.5}
        strokeLinecap="round"
        strokeLinejoin="round"
      />
      <Line
        x1={2.5}
        y1={2.5}
        x2={21.5}
        y2={21.5}
        stroke={tint}
        strokeWidth={1.5}
        strokeLinecap="round"
      />
    </Svg>
  );
}

export function ExposurePlusMinusIcon({
  size = 20,
  tint = DarkroomColors.pureWhite,
}: IconProps) {
  return (
    <Svg width={size} height={size} viewBox="0 0 24 24" fill="none">
      <Line
        x1={7}
        y1={6}
        x2={7}
        y2={12}
        stroke={tint}
        strokeWidth={1.55}
        strokeLinecap="round"
      />
      <Line
        x1={4}
        y1={9}
        x2={10}
        y2={9}
        stroke={tint}
        strokeWidth={1.55}
        strokeLinecap="round"
      />
      <Line
        x1={5}
        y1={19}
        x2={19}
        y2={5}
        stroke={tint}
        strokeWidth={1.55}
        strokeLinecap="round"
      />
      <Line
        x1={14}
        y1={16}
        x2={20}
        y2={16}
        stroke={tint}
        strokeWidth={1.55}
        strokeLinecap="round"
      />
    </Svg>
  );
}

export function BackArrowIcon({
  size = 20,
  tint = DarkroomColors.pureWhite,
}: IconProps) {
  return (
    <Svg width={size} height={size} viewBox="0 0 24 24" fill="none">
      <Line
        x1={19}
        y1={12}
        x2={5}
        y2={12}
        stroke={tint}
        strokeWidth={1.6}
        strokeLinecap="round"
      />
      <Path
        d="M 12 19 L 5 12 L 12 5"
        stroke={tint}
        strokeWidth={1.6}
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </Svg>
  );
}

export function ShareIcon({
  size = 20,
  tint = DarkroomColors.pureWhite,
}: IconProps) {
  return (
    <Svg width={size} height={size} viewBox="0 0 24 24" fill="none">
      <Path
        d="M 4 12 L 4 19 Q 4 21 6 21 L 18 21 Q 20 21 20 19 L 20 12"
        stroke={tint}
        strokeWidth={1.6}
        strokeLinecap="round"
        strokeLinejoin="round"
      />
      <Line
        x1={12}
        y1={2}
        x2={12}
        y2={15}
        stroke={tint}
        strokeWidth={1.6}
        strokeLinecap="round"
      />
      <Path
        d="M 16 6 L 12 2 L 8 6"
        stroke={tint}
        strokeWidth={1.6}
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </Svg>
  );
}

export function DownloadIcon({
  size = 20,
  tint = DarkroomColors.pureWhite,
}: IconProps) {
  return (
    <Svg width={size} height={size} viewBox="0 0 24 24" fill="none">
      <Path
        d="M 3 15 L 3 19 Q 3 21 5 21 L 19 21 Q 21 21 21 19 L 21 15"
        stroke={tint}
        strokeWidth={1.6}
        strokeLinecap="round"
        strokeLinejoin="round"
      />
      <Line
        x1={12}
        y1={15}
        x2={12}
        y2={3}
        stroke={tint}
        strokeWidth={1.6}
        strokeLinecap="round"
      />
      <Path
        d="M 7 10 L 12 15 L 17 10"
        stroke={tint}
        strokeWidth={1.6}
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </Svg>
  );
}

export function InfoCircleIcon({
  size = 20,
  tint = DarkroomColors.pureWhite,
}: IconProps) {
  return (
    <Svg width={size} height={size} viewBox="0 0 24 24" fill="none">
      <Circle cx={12} cy={12} r={9} stroke={tint} strokeWidth={1.5} />
      <Line
        x1={12}
        y1={16}
        x2={12}
        y2={12}
        stroke={tint}
        strokeWidth={1.5}
        strokeLinecap="round"
      />
      <Circle cx={12} cy={8.5} r={0.9} fill={tint} />
    </Svg>
  );
}

export function CheckmarkIcon({
  size = 12,
  tint = DarkroomColors.pureBlack,
}: IconProps) {
  return (
    <Svg width={size} height={size} viewBox="0 0 24 24" fill="none">
      <Path
        d="M 20 6 L 9 17 L 4 12"
        stroke={tint}
        strokeWidth={2.5}
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </Svg>
  );
}

export function GridColumnsIcon({
  isTwoColumns,
  size = 20,
  tint = DarkroomColors.pureWhite,
}: IconProps & { isTwoColumns: boolean }) {
  if (isTwoColumns) {
    const coords = [3.5, 10, 16.5];
    return (
      <Svg width={size} height={size} viewBox="0 0 24 24" fill="none">
        {coords.map((y) =>
          coords.map((x) => (
            <Rect
              key={`${x}-${y}`}
              x={x}
              y={y}
              width={4}
              height={4}
              rx={0.8}
              stroke={tint}
              strokeWidth={1.5}
            />
          ))
        )}
      </Svg>
    );
  }
  const coords = [3.5, 13.5];
  return (
    <Svg width={size} height={size} viewBox="0 0 24 24" fill="none">
      {coords.map((y) =>
        coords.map((x) => (
          <Rect
            key={`${x}-${y}`}
            x={x}
            y={y}
            width={7}
            height={7}
            rx={1.2}
            stroke={tint}
            strokeWidth={1.5}
          />
        ))
      )}
    </Svg>
  );
}
