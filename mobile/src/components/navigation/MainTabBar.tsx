import type { BottomTabBarProps } from '@react-navigation/bottom-tabs';
import { CommonActions } from '@react-navigation/native';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useAuthSession } from '@/hooks/useAuthSession';
import { useUnreadNotificationCount } from '@/hooks/useNotifications';
import { colors } from '@/theme/styles';

type TabIconName = keyof typeof Ionicons.glyphMap;

const tabConfig: Record<string, { label: string; icon: TabIconName; activeIcon: TabIconName }> = {
  Home: { label: 'Home', icon: 'home-outline', activeIcon: 'home' },
  Categories: { label: 'Categories', icon: 'grid-outline', activeIcon: 'grid' },
  Services: { label: 'Services', icon: 'brush-outline', activeIcon: 'brush' },
  Cart: { label: 'Cart', icon: 'cart-outline', activeIcon: 'cart' },
  Account: { label: 'Account', icon: 'person-outline', activeIcon: 'person' },
};

export function MainTabBar({ state, navigation }: BottomTabBarProps) {
  const insets = useSafeAreaInsets();
  const { isAuthenticated } = useAuthSession();
  const unread = useUnreadNotificationCount(isAuthenticated).data?.count ?? 0;

  /**
   * Every tab with its own stack opens on that stack's first screen when it is pressed, so a
   * screen reached from somewhere else (for example Notifications opened from the Home bell)
   * never stays behind as the tab's "home".
   */
  function handleTabPress(route: (typeof state.routes)[number]) {
    const event = navigation.emit({ type: 'tabPress', target: route.key, canPreventDefault: true });
    if (event.defaultPrevented) return;

    const nested = route.state;
    // `key` is missing on a stack that has not been rendered yet; there is nothing to reset then.
    if (nested && nested.key && nested.routeNames?.length) {
      const rootName = nested.routeNames[0];
      const routes = nested.routes ?? [];
      const atRoot = routes.length === 1 && routes[0].name === rootName;
      if (!atRoot) {
        navigation.dispatch({
          ...CommonActions.reset({ index: 0, routes: [{ name: rootName }] }),
          target: nested.key,
        });
      }
    }

    if (state.routes[state.index]?.key !== route.key) navigation.navigate(route.name);
  }

  return (
    <View style={[styles.wrap, { paddingBottom: Math.max(insets.bottom, 8) }]}>
      <View style={styles.row}>
        {state.routes.map((route, index) => {
          const focused = state.index === index;
          const config = tabConfig[route.name] ?? tabConfig.Home;
          const iconColor = focused ? colors.primary : colors.muted;

          return (
            <Pressable
              key={route.key}
              onPress={() => handleTabPress(route)}
              style={styles.tab}
            >
              <View>
                <Ionicons name={focused ? config.activeIcon : config.icon} size={22} color={iconColor} />
                {route.name === 'Account' && unread > 0 ? (
                  <View style={styles.badge} accessibilityLabel={`${unread} unread notifications`}>
                    <Text style={styles.badgeText}>{unread > 9 ? '9+' : String(unread)}</Text>
                  </View>
                ) : null}
              </View>
              <Text style={[styles.label, focused && styles.labelActive]}>{config.label}</Text>
            </Pressable>
          );
        })}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: {
    borderTopWidth: 1,
    borderTopColor: colors.border,
    backgroundColor: colors.surface,
    paddingHorizontal: 8,
    paddingTop: 8,
  },
  row: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-around' },
  tab: { minWidth: 64, alignItems: 'center', gap: 4 },
  badge: {
    position: 'absolute',
    top: -4,
    right: -10,
    minWidth: 16,
    height: 16,
    borderRadius: 8,
    paddingHorizontal: 3,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: colors.primary,
  },
  badgeText: { fontSize: 10, fontWeight: '700', color: '#fff' },
  label: { fontSize: 11, fontWeight: '500', color: colors.muted },
  labelActive: { color: colors.primary },
});
