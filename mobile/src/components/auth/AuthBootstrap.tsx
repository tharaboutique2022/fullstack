import { useEffect, useState, type ReactNode } from 'react';
import { ActivityIndicator, AppState, StyleSheet, View } from 'react-native';
import { useQueryClient } from '@tanstack/react-query';
import { authApi } from '@/api/auth';
import { authKeys } from '@/lib/queryKeys';
import { ApiClientError } from '@/lib/apiClient';
import { clearToken, getToken } from '@/lib/authStorage';
import { colors } from '@/theme/styles';

const BOOTSTRAP_TIMEOUT_MS = 12000;

export function AuthBootstrap({ children }: { children: ReactNode }) {
  const queryClient = useQueryClient();
  const [ready, setReady] = useState(false);

  useEffect(() => {
    let active = true;

    async function bootstrap() {
      try {
        const token = await getToken();
        if (!token) return;

        const user = await Promise.race([
          authApi.me(),
          new Promise<never>((_, reject) => {
            setTimeout(() => reject(new Error('Auth bootstrap timed out')), BOOTSTRAP_TIMEOUT_MS);
          }),
        ]);

        if (active) {
          queryClient.setQueryData(authKeys.me, user);
        }
      } catch (error) {
        // Offline, slow or a server error: stay signed in. Only a refusal ends the session.
        if (error instanceof ApiClientError && (error.status === 401 || error.status === 403)) {
          await clearToken();
          if (active) {
            queryClient.removeQueries({ queryKey: authKeys.me });
          }
        }
      } finally {
        if (active) {
          setReady(true);
        }
      }
    }

    void bootstrap();
    return () => {
      active = false;
    };
  }, [queryClient]);

  // Signed in but the profile could not be loaded (offline, server down): try again when the app is reopened.
  useEffect(() => {
    const subscription = AppState.addEventListener('change', (state) => {
      if (state !== 'active') return;
      void queryClient.refetchQueries({ queryKey: authKeys.me, predicate: (query) => query.state.status === 'error' });
    });
    return () => subscription.remove();
  }, [queryClient]);

  if (!ready) {
    return (
      <View style={styles.splash}>
        <ActivityIndicator size="large" color={colors.primary} />
      </View>
    );
  }

  return children;
}

const styles = StyleSheet.create({
  splash: { flex: 1, alignItems: 'center', justifyContent: 'center', backgroundColor: colors.background },
});
