import * as Linking from 'expo-linking';
import type { LinkingOptions } from '@react-navigation/native';

/** Public host that serves share pages and the app-link association files (backend /.well-known). */
export const LINK_HOST = process.env.EXPO_PUBLIC_LINK_HOST?.trim() || 'links.tharaboutique.com';
export const APP_SCHEME = 'tharaboutique';

export type ShareKind = 'product' | 'provider';

/** https share URL for a product or provider (opens the app when installed, otherwise a small web page). */
export function buildShareUrl(kind: ShareKind, id: string): string {
  return `https://${LINK_HOST}/${kind === 'product' ? 'p' : 's'}/${encodeURIComponent(id)}`;
}

/** In-app URL (custom scheme) for an order or booking, used by push taps. */
export function buildAppUrl(kind: 'order' | 'booking', id: string): string {
  return `${APP_SCHEME}://${kind === 'order' ? 'orders' : 'bookings'}/${encodeURIComponent(id)}`;
}

/** Same paths work for https links and the custom scheme. */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export const linking: LinkingOptions<any> = {
  prefixes: [Linking.createURL('/'), `${APP_SCHEME}://`, `https://${LINK_HOST}`],
  config: {
    screens: {
      MainTabs: {
        screens: {
          Categories: { screens: { ProductDetail: { path: 'p/:productId' } } },
          Services: { screens: { ServiceProviderDetail: { path: 's/:providerId' } } },
          Account: {
            initialRouteName: 'AccountHome',
            screens: {
              OrderDetail: { path: 'orders/:orderId' },
              BookingDetail: { path: 'bookings/:bookingId' },
            },
          },
        },
      },
    },
  },
};
