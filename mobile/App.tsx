import { NavigationContainer } from '@react-navigation/native';
import { StatusBar } from 'expo-status-bar';
import { QueryClientProvider } from '@tanstack/react-query';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import { AuthBootstrap } from '@/components/auth/AuthBootstrap';
import { navigationRef, PushController } from '@/components/notifications/PushController';
import { queryClient } from '@/lib/queryClient';
import { OfflineBanner } from '@/components/layout/OfflineBanner';
import { RootNavigator } from '@/navigation/RootNavigator';
import { linking } from '@/lib/deepLinks';
import { initSentry, Sentry } from '@/lib/sentry';

initSentry();

function App() {
  return (
    <SafeAreaProvider>
      <QueryClientProvider client={queryClient}>
        <AuthBootstrap>
          <NavigationContainer ref={navigationRef} linking={linking}>
            <StatusBar style="dark" />
            <PushController />
            <RootNavigator />
            <OfflineBanner />
          </NavigationContainer>
        </AuthBootstrap>
      </QueryClientProvider>
    </SafeAreaProvider>
  );
}

// Reports JavaScript crashes of the whole app tree to Sentry (no-op when no DSN is configured).
export default Sentry.wrap(App);
