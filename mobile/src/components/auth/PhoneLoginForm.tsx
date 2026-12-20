import { useState } from 'react';
import { ActivityIndicator, Pressable, StyleSheet, Text } from 'react-native';
import { useNavigation } from '@react-navigation/native';
import { TextField } from '@/components/ui/TextField';
import { authApi } from '@/api/auth';
import { getErrorMessage } from '@/lib/apiClient';
import { getPhoneValidationError, normalizeIndianMobile } from '@/lib/phone';
import { useVerifyOtpLogin } from '@/hooks/useAuth';
import { useCountdown } from './useCountdown';
import { colors, type } from '@/theme/styles';

type Step = 'phone' | 'code' | 'profile';

/** "Continue with phone": number -> 6-digit code -> (new numbers only) name and email. */
export function PhoneLoginForm() {
  const navigation = useNavigation();
  const verify = useVerifyOtpLogin();
  const countdown = useCountdown();
  const [step, setStep] = useState<Step>('phone');
  const [phone, setPhone] = useState('');
  const [code, setCode] = useState('');
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [sending, setSending] = useState(false);

  async function sendCode() {
    setError(null);
    const problem = getPhoneValidationError(phone);
    if (problem) {
      setError(problem);
      return;
    }
    setSending(true);
    try {
      const res = await authApi.requestOtp(normalizeIndianMobile(phone));
      countdown.start(res.resendAfterSeconds);
      setCode(__DEV__ && res.devOtp ? res.devOtp : '');
      setStep('code');
    } catch (err) {
      setError(getErrorMessage(err));
    } finally {
      setSending(false);
    }
  }

  async function submit() {
    setError(null);
    if (!/^\d{6}$/.test(code.trim())) {
      setError('Enter the 6-digit code');
      return;
    }
    if (step === 'profile' && (name.trim().length < 2 || !email.includes('@'))) {
      setError('Enter your name and a valid email');
      return;
    }
    try {
      const result = await verify.mutateAsync({
        phone: normalizeIndianMobile(phone),
        code: code.trim(),
        ...(step === 'profile' ? { name: name.trim(), email: email.trim() } : {}),
      });
      if (result.status === 'profile_required') setStep('profile');
      else navigation.goBack();
    } catch (err) {
      setError(getErrorMessage(err));
    }
  }

  const busy = sending || verify.isPending;

  return (
    <>
      <Text style={type.caption}>
        {step === 'phone'
          ? 'We will text you a 6-digit code.'
          : step === 'code'
            ? `Enter the code sent to +91 ${normalizeIndianMobile(phone)}`
            : 'New here? Tell us who you are to finish creating your account.'}
      </Text>

      <TextField
        label="Mobile number"
        value={phone}
        onChangeText={setPhone}
        keyboardType="phone-pad"
        autoComplete="tel"
        maxLength={14}
        editable={step === 'phone'}
      />

      {step !== 'phone' ? (
        <TextField
          label="6-digit code"
          value={code}
          onChangeText={(v) => setCode(v.replace(/\D/g, '').slice(0, 6))}
          keyboardType="number-pad"
          autoComplete="sms-otp"
          maxLength={6}
          editable={step === 'code'}
        />
      ) : null}

      {step === 'profile' ? (
        <>
          <TextField label="Name" value={name} onChangeText={setName} autoComplete="name" />
          <TextField label="Email" value={email} onChangeText={setEmail} keyboardType="email-address" autoComplete="email" />
        </>
      ) : null}

      {error ? <Text style={styles.error}>{error}</Text> : null}

      <Pressable
        onPress={step === 'phone' ? sendCode : submit}
        disabled={busy}
        style={[styles.submit, busy && styles.disabled]}
      >
        {busy ? (
          <ActivityIndicator color={colors.white} />
        ) : (
          <Text style={styles.submitText}>
            {step === 'phone' ? 'Send code' : step === 'code' ? 'Verify and continue' : 'Create account'}
          </Text>
        )}
      </Pressable>

      {step === 'code' ? (
        <Pressable onPress={sendCode} disabled={countdown.seconds > 0 || busy}>
          <Text style={[styles.link, countdown.seconds > 0 && styles.disabled]}>
            {countdown.seconds > 0 ? `Resend code in ${countdown.seconds}s` : 'Resend code'}
          </Text>
        </Pressable>
      ) : null}
      {step !== 'phone' ? (
        <Pressable
          onPress={() => {
            setStep('phone');
            setError(null);
          }}
        >
          <Text style={styles.link}>Use a different number</Text>
        </Pressable>
      ) : null}
    </>
  );
}

const styles = StyleSheet.create({
  error: { color: colors.danger, fontSize: 14 },
  submit: {
    marginTop: 8,
    height: 48,
    borderRadius: 12,
    backgroundColor: colors.primary,
    alignItems: 'center',
    justifyContent: 'center',
  },
  disabled: { opacity: 0.6 },
  submitText: { color: colors.white, fontWeight: '600', fontSize: 14 },
  link: { textAlign: 'center', color: colors.primary, fontWeight: '600', fontSize: 14 },
});
