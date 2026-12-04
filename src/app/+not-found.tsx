import { Link, Stack } from 'expo-router';
import React from 'react';
import { StyleSheet, Text, View } from 'react-native';

import { DarkroomColors, DarkroomFonts, DarkroomRadii } from '@/theme/darkroom';

export default function NotFoundScreen() {
  return (
    <>
      <Stack.Screen options={{ headerShown: false }} />
      <View style={styles.container}>
        <Text style={styles.title}>Screen Not Found</Text>
        <Link href="/" style={styles.link}>
          <Text style={styles.linkText}>Return to Darkroom</Text>
        </Link>
      </View>
    </>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: DarkroomColors.pureBlack,
    alignItems: 'center',
    justifyContent: 'center',
    padding: 20,
    gap: 16,
  },
  title: {
    color: DarkroomColors.pureWhite,
    fontFamily: DarkroomFonts.uiSemiBold,
    fontSize: 16,
  },
  link: {
    backgroundColor: DarkroomColors.pureWhite,
    borderRadius: DarkroomRadii.pill,
    paddingHorizontal: 18,
    paddingVertical: 10,
  },
  linkText: {
    color: DarkroomColors.pureBlack,
    fontFamily: DarkroomFonts.uiSemiBold,
    fontSize: 13,
  },
});
