import '@/lib/polyfills'; // first: secure random numbers for the encryption
import 'react-native-reanimated';
import { useEffect } from 'react';
import { DarkTheme, DefaultTheme, ThemeProvider as NavThemeProvider } from '@react-navigation/native';
import { Lato_400Regular, Lato_400Regular_Italic, Lato_700Bold, Lato_900Black } from '@expo-google-fonts/lato';
import { useFonts } from 'expo-font';
import { Stack, router } from 'expo-router';
import * as SplashScreen from 'expo-splash-screen';
import { StatusBar } from 'expo-status-bar';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import { CallOverlay } from '@/components/call-overlay';
import { ToolsProvider } from '@/components/ui';
import { AppProvider, useMaybeApp } from '@/lib/app';
import { BlockedProvider } from '@/lib/blocked';
import { onNotificationTap } from '@/lib/push';
import { ThemeProvider, useThemeContext } from '@/providers/ThemeProvider';

void SplashScreen.preventAutoHideAsync().catch(() => undefined);

/** Screens before login and screens after login. The other half does not exist for the router (also not for links). */
function Screens() {
  const app = useMaybeApp();
  const { colors } = useThemeContext();
  useEffect(() => {
    if (!app) return;
    return onNotificationTap((id) => {
      if (app.client.store.chat(id)) router.push({ pathname: '/chat/[chatId]', params: { chatId: id } });
    });
  }, [app]);
  return (
    <>
      <Stack screenOptions={{ headerShown: false, contentStyle: { backgroundColor: colors.bg } }}>
        <Stack.Screen name="index" options={{ animation: 'none' }} />
        <Stack.Protected guard={!app}>
          <Stack.Screen name="legal-acceptance" />
          <Stack.Screen name="phone-entry" />
          <Stack.Screen name="verify-number" />
        </Stack.Protected>
        <Stack.Protected guard={!!app}>
          <Stack.Screen name="chats" options={{ animation: 'fade' }} />
          <Stack.Screen name="profile-setup" options={{ gestureEnabled: false }} />
          <Stack.Screen name="permissions" options={{ gestureEnabled: false }} />
          <Stack.Screen name="chat/[chatId]" />
          <Stack.Screen name="contact/[userId]" />
          <Stack.Screen name="security-code/[userId]" />
          <Stack.Screen name="group/[groupId]" />
          <Stack.Screen name="report/[chatId]" />
          <Stack.Screen name="new-chat" />
          <Stack.Screen name="new-group" />
          <Stack.Screen name="settings" />
          <Stack.Screen name="edit-profile" />
          <Stack.Screen name="change-number" />
          <Stack.Screen name="devices" />
          <Stack.Screen name="scan" options={{ animation: 'slide_from_bottom' }} />
          <Stack.Screen name="blocked" />
          <Stack.Screen name="backup" />
        </Stack.Protected>
      </Stack>
      {app ? <CallOverlay /> : null}
    </>
  );
}

function Root() {
  const { colorScheme, colors } = useThemeContext();
  const [loaded, failed] = useFonts({ 'Lato-Black': Lato_900Black, 'Lato-Italic': Lato_400Regular_Italic, 'Lato-Regular': Lato_400Regular, 'Lato-Bold': Lato_700Bold });
  useEffect(() => {
    if (loaded || failed) void SplashScreen.hideAsync().catch(() => undefined);
  }, [loaded, failed]);
  if (!loaded && !failed) return null;
  const base = colorScheme === 'dark' ? DarkTheme : DefaultTheme;
  return (
    <NavThemeProvider value={{ ...base, colors: { ...base.colors, background: colors.bg, card: colors.bg, text: colors.text, border: colors.border, primary: colors.accent } }}>
      <AppProvider>
        <BlockedProvider>
          <ToolsProvider>
            <Screens />
          </ToolsProvider>
        </BlockedProvider>
      </AppProvider>
      <StatusBar style={colors.statusBar} />
    </NavThemeProvider>
  );
}

export default function RootLayout() {
  return (
    <SafeAreaProvider>
      <ThemeProvider>
        <Root />
      </ThemeProvider>
    </SafeAreaProvider>
  );
}
