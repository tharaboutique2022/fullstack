import { useState } from 'react';
import { ActivityIndicator, Pressable, StyleSheet, Text, View } from 'react-native';
import { TextField } from '@/components/ui/TextField';
import { getPhoneValidationError, normalizeIndianMobile } from '@/lib/phone';
import { useWidgetLinkPhone } from '@/hooks/useAuth';
import { isOtpConfigured } from '@/lib/otpWidget';
import { isCodeComplete, otpFailureMessage, useWidgetOtp } from './useWidgetOtp';
import { SmsTimer } from './SmsTimer';
import { colors, type } from '@/theme/styles';

/** Profile: add and verify a phone number with an SMS code. Hidden once the saved number is verified. */
export function VerifyPhoneCard({ phone, verified }: { phone: string; verified: boolean }) {
  const link = useWidgetLinkPhone();
  const otp = useWidgetOtp();
  const [code, setCode] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState(false);

  const number = phone.trim() ? normalizeIndianMobile(phone) : '';
  const busy = otp.busy || link.isPending;

  if (verified || done) {
    return <Text style={styles.ok}>Phone number verified</Text>;
  }
  if (!isOtpConfigured) return null;

  async function send() {
    setError(null);
    const problem = getPhoneValidationError(phone);
    if (problem) {
      setError(`Save a valid phone number first. ${problem}`);
      return;
    }
    try {
      if (await otp.send(number)) setCode('');
    } catch (err) {
      setError(otpFailureMessage(err));
    }
  }

  async function confirm() {
    setError(null);
    if (!isCodeComplete(code)) {
      setError('Enter the code from the SMS');
      return;
    }
    try {
      await link.mutateAsync(await otp.getAccessToken(code));
      setDone(true);
    } catch (err) {
      setError(otpFailureMessage(err));
      if (otp.handleServerError(err)) setCode('');
    }
  }

  return (
    <View style={styles.card}>
      <Text style={type.caption}>Verify this number to sign in with a text-message code.</Text>
      {otp.sent ? (
        <TextField
          label="Code from SMS"
          value={code}
          onChangeText={(v) => setCode(v.replace(/\D/g, '').slice(0, 8))}
          keyboardType="number-pad"
          maxLength={8}
        />
      ) : null}
      <SmsTimer seconds={otp.resendIn} />
      {error ? <Text style={styles.error}>{error}</Text> : null}
      <Pressable
        onPress={otp.sent ? confirm : send}
        disabled={busy || !number}
        style={[styles.btn, (busy || !number) && styles.disabled]}
      >
        {busy ? (
          <ActivityIndicator color={colors.white} />
        ) : (
          <Text style={styles.btnText}>{otp.sent ? 'Verify code' : 'Send verification code'}</Text>
        )}
      </Pressable>
      {otp.sent ? (
        <Pressable onPress={send} disabled={otp.resendIn > 0 || busy}>
          <Text style={[styles.link, otp.resendIn > 0 && styles.disabled]}>
            {otp.resendIn > 0 ? `Resend code in ${otp.resendIn}s` : 'Resend code'}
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
