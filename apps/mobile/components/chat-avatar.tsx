// components/chat-avatar.tsx
//
// S4-C3 — Round avatar with initials on the Sealine teal gradient (prototype `.avatar`).

import React from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { LinearGradient } from 'expo-linear-gradient';
import { Ionicons } from '@expo/vector-icons';
import { initialsOf } from '@/lib/chat-list';

const GRADIENT = ['#0F9C90', '#3FC6B8'] as const;

export function ChatAvatar({
  name,
  size = 50,
  icon,
}: {
  /** Initials are made from this name. */
  name?: string;
  size?: number;
  /** Show an icon in place of initials (for example "person" for your own avatar). */
  icon?: keyof typeof Ionicons.glyphMap;
}) {
  return (
    <View style={{ width: size, height: size }}>
      <LinearGradient
        colors={GRADIENT}
        start={{ x: 0, y: 0 }}
        end={{ x: 1, y: 1 }}
        style={[styles.circle, { width: size, height: size, borderRadius: size / 2 }]}
      >
        {icon ? (
          <Ionicons name={icon} size={size * 0.5} color="#FFFFFF" />
        ) : (
          <Text style={[styles.initials, { fontSize: size * 0.32 }]} allowFontScaling={false}>
            {initialsOf(name ?? '')}
          </Text>
        )}
      </LinearGradient>
    </View>
  );
}

const styles = StyleSheet.create({
  circle: { alignItems: 'center', justifyContent: 'center' },
  initials: { color: '#FFFFFF', fontFamily: 'Lato-Bold' },
});
