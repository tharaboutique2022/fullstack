import { useCallback, useEffect, useState } from 'react';
import { AppState, Linking, Pressable, StyleSheet, Switch, Text, View } from 'react-native';
import { useNavigation } from '@react-navigation/native';
import type { NativeStackNavigationProp } from '@react-navigation/native-stack';
import { Ionicons } from '@expo/vector-icons';
import type { NotificationPreferences } from '@ecomm/shared/api.types';
import { Screen } from '@/components/layout/Screen';
import { Button } from '@/components/ui/Button';
import { QueryState } from '@/components/QueryState';
import { useNotificationPreferences, useUpdateNotificationPreferences } from '@/hooks/useNotifications';
import { useAuthSession } from '@/hooks/useAuthSession';
import {
  getPushPermission,
  isPushSupported,
  requestPushPermission,
  type PushPermission,
} from '@/lib/pushNotifications';
import type { AccountStackParamList } from '@/navigation/types';
import { colors, type } from '@/theme/styles';

type Nav = NativeStackNavigationProp<AccountStackParamList, 'NotificationSettings'>;

const OPTIONS: { key: keyof NotificationPreferences; title: string; hint: string }[] = [
  { key: 'orders', title: 'Orders', hint: 'Order updates: confirmed, shipped, delivered, cancelled, refunds.' },
  { key: 'bookings', title: 'Bookings', hint: 'Booking updates and appointment reminders.' },
  { key: 'offers', title: 'Offers', hint: 'Sales, discounts and new arrivals. Off until you turn it on.' },
];

export function NotificationSettingsScreen() {
  const navigation = useNavigation<Nav>();
  const { isAuthenticated, isLoading: authLoading } = useAuthSession();
  const preferencesQuery = useNotificationPreferences(isAuthenticated);
  const update = useUpdateNotificationPreferences();
  const [permission, setPermission] = useState<PushPermission | null>(null);
  const supported = isPushSupported();

  const refreshPermission = useCallback(() => {
    void getPushPermission().then(setPermission).catch(() => setPermission(null));
  }, []);

  useEffect(() => {
    refreshPermission();
    // The customer may change the permission in the phone's settings and come back.
    const subscription = AppState.addEventListener('change', (state) => {
      if (state === 'active') refreshPermission();
    });
    return () => subscription.remove();
  }, [refreshPermission]);

  async function allowNotifications() {
    if (permission === 'denied') {
      void Linking.openSettings();
      return;
    }
    setPermission(await requestPushPermission());
  }

  const preferences = preferencesQuery.data;

  return (
    <Screen edges={['top', 'left', 'right']} style={styles.screen}>
      <View style={styles.header}>
        <Pressable onPress={() => navigation.goBack()} style={styles.backBtn} hitSlop={8} accessibilityLabel="Go back">
          <Ionicons name="arrow-back" size={22} color={colors.secondary} />
        </Pressable>
        <Text style={styles.headerTitle}>Notification settings</Text>
      </View>

      {!authLoading && !isAuthenticated ? (
        <View style={styles.center}>
          <Text style={type.body}>Sign in to manage notifications.</Text>
          <Button label="Sign in" onPress={() => navigation.navigate('Login')} />
        </View>
      ) : (
        <QueryState
          isLoading={authLoading || preferencesQuery.isLoading}
          isError={preferencesQuery.isError}
          error={preferencesQuery.error}
          isEmpty={false}
        >
          <View style={styles.body}>
            {supported && permission !== 'granted' ? (
              <View style={styles.banner}>
                <Text style={styles.bannerText}>
                  {permission === 'denied'
                    ? 'Notifications are blocked for this app on your phone.'
                    : 'Allow notifications to get order and booking updates on this phone.'}
                </Text>
                <Button
                  label={permission === 'denied' ? 'Open phone settings' : 'Allow notifications'}
                  onPress={allowNotifications}
                />
              </View>
            ) : null}

            {!supported ? (
              <Text style={styles.note}>
                Push notifications work in the installed app on a real phone. You will still see every update in
                Notifications.
              </Text>
            ) : null}

            {OPTIONS.map((option) => (
              <View key={option.key} style={styles.row}>
                <View style={styles.rowText}>
                  <Text style={styles.rowTitle}>{option.title}</Text>
                  <Text style={styles.rowHint}>{option.hint}</Text>
                </View>
                <Switch
                  value={preferences?.[option.key] ?? false}
                  onValueChange={(value) => update.mutate({ [option.key]: value })}
                  trackColor={{ true: colors.primary, false: colors.border }}
                  accessibilityLabel={`${option.title} notifications`}
                />
              </View>
            ))}
            {update.isError ? <Text style={styles.error}>Could not save. Please try again.</Text> : null}
          </View>
        </QueryState>
      )}
    </Screen>
  );
}

const styles = StyleSheet.create({
  screen: { backgroundColor: colors.surface },
  header: { flexDirection: 'row', alignItems: 'center', paddingHorizontal: 16, paddingTop: 8, paddingBottom: 16, gap: 4 },
  backBtn: { width: 40, height: 40, alignItems: 'center', justifyContent: 'center', marginLeft: -8 },
  headerTitle: { fontSize: 22, fontWeight: '700', color: colors.secondary, flex: 1 },
  center: { flex: 1, alignItems: 'center', justifyContent: 'center', gap: 12, padding: 24 },
  body: { paddingHorizontal: 16, gap: 4 },
  banner: { backgroundColor: colors.primarySoft, borderRadius: 12, padding: 14, gap: 10, marginBottom: 12 },
  bannerText: { fontSize: 14, color: colors.secondary },
  note: { fontSize: 13, color: colors.muted, marginBottom: 12 },
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    paddingVertical: 14,
    borderBottomWidth: 1,
    borderBottomColor: colors.border,
  },
  rowText: { flex: 1, gap: 2 },
  rowTitle: { fontSize: 16, fontWeight: '600', color: colors.secondary },
  rowHint: { fontSize: 13, color: colors.muted },
  error: { color: colors.danger, fontSize: 13, marginTop: 8 },
});
