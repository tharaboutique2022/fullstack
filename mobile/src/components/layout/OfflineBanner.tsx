import { useEffect, useState } from 'react';
import { StyleSheet, Text } from 'react-native';
import * as Network from 'expo-network';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { colors } from '@/theme/styles';

/** Global "No connection" banner. Polls the network state because expo-network has no web-safe listener on all versions. */
export function OfflineBanner() {
  const [offline, setOffline] = useState(false);
  const insets = useSafeAreaInsets();

  useEffect(() => {
    let alive = true;
    const check = async () => {
      try {
        const state = await Network.getNetworkStateAsync();
        if (alive) setOffline(state.isConnected === false || state.isInternetReachable === false);
      } catch {
        // Unknown state: do not show a false banner.
      }
    };
    void check();
    const timer = setInterval(check, 4000);
    const sub = Network.addNetworkStateListener?.((state) => {
      setOffline(state.isConnected === false || state.isInternetReachable === false);
    });
    return () => {
      alive = false;
      clearInterval(timer);
      sub?.remove();
    };
  }, []);

  if (!offline) return null;
  return (
    <Text
      accessibilityRole="alert"
      accessibilityLiveRegion="polite"
      style={[styles.banner, { paddingTop: insets.top + 6 }]}
    >
      No connection. Showing saved data where possible.
    </Text>
  );
}

const styles = StyleSheet.create({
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
