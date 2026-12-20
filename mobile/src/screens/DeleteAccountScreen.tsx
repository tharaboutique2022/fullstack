import { useState } from 'react';
import { ActivityIndicator, Alert, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { useNavigation } from '@react-navigation/native';
import type { NativeStackNavigationProp } from '@react-navigation/native-stack';
import { Ionicons } from '@expo/vector-icons';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Screen, ScreenContent } from '@/components/layout/Screen';
import { TextField } from '@/components/ui/TextField';
import { accountApi } from '@/api/account';
import { getErrorMessage } from '@/lib/apiClient';
import { clearToken } from '@/lib/authStorage';
import { useAuthSession } from '@/hooks/useAuthSession';
import type { AccountStackParamList } from '@/navigation/types';
import { colors, type } from '@/theme/styles';

type Nav = NativeStackNavigationProp<AccountStackParamList, 'DeleteAccount'>;

export function DeleteAccountScreen() {
  const navigation = useNavigation<Nav>();
  const queryClient = useQueryClient();
  const { user } = useAuthSession();
  const status = useQuery({ queryKey: ['account', 'deletion-status'], queryFn: accountApi.deletionStatus, staleTime: 0 });
  const [password, setPassword] = useState('');
  const [code, setCode] = useState('');
  const [codeSent, setCodeSent] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function sendCode() {
    setError(null);
    try {
      await accountApi.requestCode();
      setCodeSent(true);
    } catch (err) {
      setError(getErrorMessage(err));
    }
  }

  function confirmDelete() {
    Alert.alert('Delete your account?', 'This erases your personal data and cannot be undone.', [
      { text: 'Cancel', style: 'cancel' },
      { text: 'Delete', style: 'destructive', onPress: () => void doDelete() },
    ]);
  }

  async function doDelete() {
    setError(null);
    setBusy(true);
    try {
      await accountApi.deleteAccount(codeSent && code ? { code } : { password });
      await clearToken();
      queryClient.clear();
      navigation.popToTop();
      Alert.alert('Account deleted', 'Your personal data has been erased.');
    } catch (err) {
      setError(getErrorMessage(err));
    } finally {
      setBusy(false);
    }
  }

  const blocked = status.data && !status.data.canDelete;
  const hasProof = codeSent ? code.length === 6 : password.length > 0;

  return (
    <Screen>
      <ScreenContent>
        <View style={styles.header}>
          <Pressable onPress={() => navigation.goBack()} style={styles.backBtn} accessibilityLabel="Go back">
            <Ionicons name="arrow-back" size={22} color={colors.secondary} />
          </Pressable>
          <Text style={type.h3}>Delete account</Text>
          <View style={styles.backBtn} />
        </View>

        <ScrollView contentContainerStyle={styles.form}>
          <Text style={type.body}>
            Deleting your account erases your name, email, phone number, addresses, cart, wishlist, notifications and review text. Your order and invoice
            records are kept for tax law without your personal details. This cannot be undone.
          </Text>

          {status.isPending ? <ActivityIndicator color={colors.primary} /> : null}
          {status.isError ? <Text style={styles.error}>Could not check your account. Try again later.</Text> : null}

          {blocked ? (
            <View style={styles.blockBox}>
              <Text style={type.title}>You cannot delete your account yet</Text>
              {status.data?.blockers.map((b) => (
                <Text key={b} style={type.body}>
                  • {b}
                </Text>
              ))}
              <Text style={type.caption}>Finish or cancel these, then come back.</Text>
            </View>
          ) : status.data ? (
            <>
              {!codeSent ? (
                <TextField label="Confirm with your password" value={password} onChangeText={setPassword} secureTextEntry />
              ) : (
                <TextField label="6-digit code sent to your phone" value={code} onChangeText={setCode} keyboardType="number-pad" maxLength={6} />
              )}
              {user?.phone ? (
                <Pressable onPress={sendCode}>
                  <Text style={type.link}>{codeSent ? 'Send a new code' : 'Use a code sent to my phone instead'}</Text>
                </Pressable>
              ) : null}
              {error ? <Text style={styles.error}>{error}</Text> : null}
              <Pressable
                onPress={confirmDelete}
                disabled={busy || !hasProof}
                style={[styles.deleteBtn, (busy || !hasProof) && styles.disabled]}
                accessibilityRole="button"
              >
                {busy ? <ActivityIndicator color={colors.white} /> : <Text style={styles.deleteText}>Delete my account</Text>}
              </Pressable>
            </>
          ) : null}
        </ScrollView>
      </ScreenContent>
    </Screen>
  );
}

const styles = StyleSheet.create({
  header: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', marginBottom: 16 },
  backBtn: { width: 40, height: 40, alignItems: 'center', justifyContent: 'center' },
  form: { gap: 14, paddingBottom: 32 },
  error: { color: colors.danger },
  blockBox: { borderRadius: 14, borderWidth: 1, borderColor: colors.border, backgroundColor: colors.surface, padding: 14, gap: 6 },
  deleteBtn: { height: 48, borderRadius: 12, backgroundColor: colors.danger, alignItems: 'center', justifyContent: 'center' },
  disabled: { opacity: 0.6 },
  deleteText: { color: colors.white, fontWeight: '600' },
});
