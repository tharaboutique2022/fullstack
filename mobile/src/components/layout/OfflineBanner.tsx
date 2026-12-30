import { useCallback, useEffect, useRef, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import * as Network from 'expo-network';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { navigationRef } from '@/components/notifications/PushController';
import { colors, type } from '@/theme/styles';

/** Full-screen "No internet" page that closes by itself when the connection returns. Polls the network state because expo-network has no web-safe listener on all versions. */
export function OfflineBanner() {
  const [offline, setOffline] = useState(false);
  const insets = useSafeAreaInsets();

  const check = useCallback(async () => {
    try {
      const state = await Network.getNetworkStateAsync();
      setOffline(state.isConnected === false || state.isInternetReachable === false);
    } catch {
      // Unknown state: do not show a false screen.
    }
  }, []);

  useEffect(() => {
    void check();
    const timer = setInterval(check, 4000);
    const sub = Network.addNetworkStateListener?.((state) => {
      setOffline(state.isConnected === false || state.isInternetReachable === false);
    });
    return () => {
      clearInterval(timer);
      sub?.remove();
    };
  }, [check]);

  const queryClient = useQueryClient();
  const wasOffline = useRef(false);
  useEffect(() => {
    // Back online: load again whatever failed meanwhile, the signed-in profile included.
    if (!offline && wasOffline.current) void queryClient.invalidateQueries();
    wasOffline.current = offline;
  }, [offline, queryClient]);

  const retry = () => void check();

  if (!offline) return null;
  // A payment in progress is never covered: only the small banner is shown over it.
  if (navigationRef.isReady() && navigationRef.getCurrentRoute()?.name === 'Payment') {
    return (
      <Text accessibilityRole="alert" style={[styles.banner, { paddingTop: insets.top + 6 }]}>
        No internet connection
      </Text>
    );
  }
  // Drawn over the app, which stays mounted, so anything typed is still there afterwards.
  return (
    <View style={styles.cover} accessibilityRole="alert" accessibilityViewIsModal>
      <Ionicons name="cloud-offline-outline" size={56} color={colors.primary} />
      <Text style={type.h2}>No internet connection</Text>
      <Text style={styles.message}>Check your mobile data or Wi-Fi.</Text>
      <Pressable style={styles.button} onPress={retry} accessibilityRole="button">
        <Text style={styles.buttonText}>Try again</Text>
      </Pressable>
    </View>
  );
}

const styles = StyleSheet.create({
  cover: {
    ...StyleSheet.absoluteFill,
    zIndex: 1000,
    elevation: 1000,
    alignItems: 'center',
    justifyContent: 'center',
    gap: 12,
    padding: 32,
    backgroundColor: colors.background,
  },
  message: { ...type.body, textAlign: 'center' },
  button: {
    marginTop: 8,
    minWidth: 180,
    height: 48,
    borderRadius: 12,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: colors.primary,
  },
  buttonText: { color: '#fff', fontWeight: '600' },
  banner: {
    position: 'absolute',
    top: 0,
    left: 0,
    right: 0,
    zIndex: 1000,
    backgroundColor: colors.danger,
    color: '#fff',
    fontSize: 13,
    fontWeight: '600',
    textAlign: 'center',
    paddingBottom: 6,
  },
});
