import { useEffect, useRef } from 'react';
import * as Notifications from 'expo-notifications';
import { useQueryClient } from '@tanstack/react-query';
import { createNavigationContainerRef } from '@react-navigation/native';
import { useAuthSession } from '@/hooks/useAuthSession';
import { notificationKeys } from '@/lib/queryKeys';
import {
  configureForegroundNotifications,
  syncPushToken,
  targetFromNotification,
  type PushTarget,
} from '@/lib/pushNotifications';

export const navigationRef = createNavigationContainerRef<Record<string, object | undefined>>();

configureForegroundNotifications();

function open(target: PushTarget) {
  const screen = target.entityType === 'order' ? 'OrderDetail' : 'BookingDetail';
  const params =
    target.entityType === 'order' ? { orderId: target.entityId } : { bookingId: target.entityId };
  navigationRef.navigate('MainTabs', {
    screen: 'Account',
    params: { screen, params },
  });
}

/**
 * Mount inside the NavigationContainer. It registers the device after login, refreshes the unread
 * badge when a push arrives, and opens the right order or booking when a notification is tapped
 * (also when the tap launched the app).
 */
export function PushController() {
  const queryClient = useQueryClient();
  const { isAuthenticated } = useAuthSession();
  const lastResponse = Notifications.useLastNotificationResponse();
  const handled = useRef<string | null>(null);

  useEffect(() => {
    if (isAuthenticated) void syncPushToken();
  }, [isAuthenticated]);

  useEffect(() => {
    const subscription = Notifications.addNotificationReceivedListener(() => {
      void queryClient.invalidateQueries({ queryKey: notificationKeys.list });
    });
    return () => subscription.remove();
  }, [queryClient]);

  useEffect(() => {
    if (!lastResponse || !isAuthenticated) return;
    const id = lastResponse.notification.request.identifier;
    if (handled.current === id) return;
    const target = targetFromNotification(lastResponse);
    if (!target) return;

    // A cold start can deliver the tap before the navigator is ready: retry briefly.
    let tries = 0;
    const attempt = () => {
      if (navigationRef.isReady()) {
        handled.current = id;
        open(target);
        void queryClient.invalidateQueries({ queryKey: notificationKeys.list });
        return;
      }
      if (tries++ < 20) timer = setTimeout(attempt, 250);
    };
    let timer = setTimeout(attempt, 0);
    return () => clearTimeout(timer);
  }, [lastResponse, isAuthenticated, queryClient]);

  return null;
}
