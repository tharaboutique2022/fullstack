import { useEffect, useState, type ReactNode } from 'react';
import { AppState, Linking, Platform, Pressable, StyleSheet, Text, View } from 'react-native';
import Constants from 'expo-constants';
import { useQuery } from '@tanstack/react-query';
import { SafeAreaView } from 'react-native-safe-area-context';
import { evaluateAppVersion } from '@ecomm/shared';
import { appConfigApi } from '@/api/appConfig';
import { colors, type } from '@/theme/styles';

const CURRENT_VERSION = Constants.expoConfig?.version ?? '0.0.0';
const PLATFORM = Platform.OS === 'ios' ? 'ios' : 'android';

function Blocking({ title, message, action }: { title: string; message: string; action?: { label: string; onPress: () => void } }) {
  return (
    <SafeAreaView style={styles.full}>
      <View style={styles.center}>
        <Text style={type.h2}>{title}</Text>
        <Text style={[type.body, styles.centerText]}>{message}</Text>
        {action ? (
          <Pressable style={styles.btn} onPress={action.onPress} accessibilityRole="button">
            <Text style={styles.btnText}>{action.label}</Text>
          </Pressable>
        ) : null}
      </View>
    </SafeAreaView>
  );
}

/**
 * Checks /api/app-config at start and each time the app returns to the foreground.
 * Below the minimum version: blocking Update screen. Maintenance flag: blocking message.
 * Below the latest version: dismissible banner. If the call fails the app simply opens (fail open).
 */
export function AppGate({ children }: { children: ReactNode }) {
  const [dismissed, setDismissed] = useState(false);
  const { data, refetch } = useQuery({ queryKey: ['app-config'], queryFn: appConfigApi.get, staleTime: 0, retry: 0 });

  useEffect(() => {
    const sub = AppState.addEventListener('change', (state) => {
      if (state === 'active') void refetch();
    });
    return () => sub.remove();
  }, [refetch]);

  if (!data) return <>{children}</>;

  if (data.maintenance.enabled) {
    return <Blocking title="Back soon" message={data.maintenance.message} action={{ label: 'Try again', onPress: () => void refetch() }} />;
  }

  const platformConfig = data[PLATFORM];
  const verdict = evaluateAppVersion(CURRENT_VERSION, platformConfig);
  const openStore = platformConfig.storeUrl ? () => void Linking.openURL(platformConfig.storeUrl) : undefined;

  if (verdict.updateRequired) {
    return (
      <Blocking
        title="Update required"
        message="This version of the app is no longer supported. Please update to keep shopping and booking."
        action={openStore ? { label: 'Update now', onPress: openStore } : undefined}
      />
    );
  }

  return (
    <>
      {verdict.updateAvailable && !dismissed ? (
        <SafeAreaView edges={['top']} style={styles.bannerWrap}>
          <View style={styles.banner}>
            <Text style={styles.bannerText}>A new version is available.</Text>
            {openStore ? (
              <Pressable onPress={openStore} accessibilityRole="link">
                <Text style={styles.bannerLink}>Update</Text>
              </Pressable>
            ) : null}
            <Pressable onPress={() => setDismissed(true)} accessibilityLabel="Dismiss">
              <Text style={styles.bannerLink}>✕</Text>
            </Pressable>
          </View>
        </SafeAreaView>
      ) : null}
      {children}
    </>
  );
}

const styles = StyleSheet.create({
  full: { flex: 1, backgroundColor: colors.background },
  center: { flex: 1, alignItems: 'center', justifyContent: 'center', padding: 32, gap: 16 },
  centerText: { textAlign: 'center' },
  btn: { backgroundColor: colors.primary, paddingHorizontal: 28, height: 48, borderRadius: 12, alignItems: 'center', justifyContent: 'center' },
  btnText: { color: colors.white, fontWeight: '600' },
  bannerWrap: { backgroundColor: colors.primarySoft },
  banner: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 16, paddingVertical: 8, paddingHorizontal: 12 },
  bannerText: { color: colors.secondary, fontSize: 13 },
  bannerLink: { color: colors.primary, fontWeight: '700', fontSize: 13 },
});
