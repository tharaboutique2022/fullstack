import { useState } from 'react';
import { ActivityIndicator, Pressable, StyleSheet, Text, View } from 'react-native';
import { TextField } from '@/components/ui/TextField';
import { authApi } from '@/api/auth';
import { getErrorMessage } from '@/lib/apiClient';
import { getPhoneValidationError, normalizeIndianMobile } from '@/lib/phone';
import { useVerifyPhoneLink } from '@/hooks/useAuth';
import { useCountdown } from './useCountdown';
import { colors, type } from '@/theme/styles';

/** Profile: add and verify a phone number with an SMS code. Hidden once the saved number is verified. */
export function VerifyPhoneCard({ phone, verified }: { phone: string; verified: boolean }) {
  const verify = useVerifyPhoneLink();
  const countdown = useCountdown();
  const [sent, setSent] = useState(false);
  const [code, setCode] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState(false);

  const number = phone.trim() ? normalizeIndianMobile(phone) : '';

  if (verified || done) {
    return <Text style={styles.ok}>Phone number verified</Text>;
  }

  async function send() {
    setError(null);
    const problem = getPhoneValidationError(phone);
    if (problem) {
      setError(`Save a valid phone number first. ${problem}`);
      return;
    }
    setBusy(true);
    try {
      const res = await authApi.requestPhoneLink(number);
      countdown.start(res.resendAfterSeconds);
      setCode(__DEV__ && res.devOtp ? res.devOtp : '');
      setSent(true);
    } catch (err) {
      setError(getErrorMessage(err));
    } finally {
      setBusy(false);
    }
  }

  async function confirm() {
    setError(null);
    try {
      await verify.mutateAsync({ phone: number, code: code.trim() });
      setDone(true);
    } catch (err) {
      setError(getErrorMessage(err));
    }
  }

  return (
    <View style={styles.card}>
      <Text style={type.caption}>Verify this number to sign in with a text-message code.</Text>
      {sent ? (
        <TextField
          label="6-digit code"
          value={code}
          onChangeText={(v) => setCode(v.replace(/\D/g, '').slice(0, 6))}
          keyboardType="number-pad"
          maxLength={6}
        />
      ) : null}
      {error ? <Text style={styles.error}>{error}</Text> : null}
      <Pressable
        onPress={sent ? confirm : send}
        disabled={busy || verify.isPending || !number}
        style={[styles.btn, (busy || verify.isPending || !number) && styles.disabled]}
      >
        {busy || verify.isPending ? (
          <ActivityIndicator color={colors.white} />
        ) : (
          <Text style={styles.btnText}>{sent ? 'Verify code' : 'Send verification code'}</Text>
        )}
      </Pressable>
      {sent ? (
        <Pressable onPress={send} disabled={countdown.seconds > 0 || busy}>
          <Text style={[styles.link, countdown.seconds > 0 && styles.disabled]}>
            {countdown.seconds > 0 ? `Resend code in ${countdown.seconds}s` : 'Resend code'}
          </Text>
        </Pressable>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  card: { gap: 10 },
  ok: { color: colors.primary, fontWeight: '600', fontSize: 13 },
  error: { color: colors.danger, fontSize: 14 },
  btn: {
    height: 44,
    borderRadius: 12,
    borderWidth: 1,
    borderColor: colors.primary,
    backgroundColor: colors.primary,
    alignItems: 'center',
    justifyContent: 'center',
  },
  btnText: { color: colors.white, fontWeight: '600', fontSize: 14 },
  disabled: { opacity: 0.6 },
  link: { textAlign: 'center', color: colors.primary, fontWeight: '600', fontSize: 14 },
});
