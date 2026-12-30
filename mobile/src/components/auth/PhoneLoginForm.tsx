import { useState } from 'react';
import { ActivityIndicator, Pressable, StyleSheet, Text } from 'react-native';
import { ApiClientError } from '@ecomm/shared/apiClient';
import { TextField } from '@/components/ui/TextField';
import { getPhoneValidationError, normalizeIndianMobile } from '@/lib/phone';
import { useWidgetLogin } from '@/hooks/useAuth';
import { isCodeComplete, otpFailureMessage, useWidgetOtp } from './useWidgetOtp';
import { SmsTimer } from './SmsTimer';
import { colors, type } from '@/theme/styles';

type Step = 'phone' | 'code' | 'profile';

/** "Continue with phone": number -> SMS code (MSG91 widget) -> (new numbers only) name and email. */
export function PhoneLoginForm({ onUseEmail, onSignedIn }: { onUseEmail: (email: string) => void; onSignedIn: () => void }) {
  const login = useWidgetLogin();
  const otp = useWidgetOtp();
  const [step, setStep] = useState<Step>('phone');
  const [phone, setPhone] = useState('');
  const [code, setCode] = useState('');
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [emailTaken, setEmailTaken] = useState(false);

  function startOver() {
    otp.reset();
    setStep('phone');
    setCode('');
  }

  async function sendCode() {
    setError(null);
    const problem = getPhoneValidationError(phone);
    if (problem) {
      setError(problem);
      return;
    }
    try {
      if (!(await otp.send(normalizeIndianMobile(phone)))) return;
      setCode('');
      setStep('code');
    } catch (err) {
      setError(otpFailureMessage(err));
    }
  }

  async function submit() {
    setError(null);
    setEmailTaken(false);
    if (step === 'code' && !isCodeComplete(code)) {
      setError('Enter the code from the SMS');
      return;
    }
    if (step === 'profile' && (name.trim().length < 2 || !email.includes('@'))) {
      setError('Enter your name and a valid email');
      return;
    }
    let accessToken: string;
    try {
      accessToken = await otp.getAccessToken(code);
    } catch (err) {
      setError(otpFailureMessage(err));
      return;
    }
    try {
      const result = await login.mutateAsync({
        accessToken,
        ...(step === 'profile' ? { name: name.trim(), email: email.trim() } : {}),
      });
      if (result.status === 'profile_required') setStep('profile');
      else onSignedIn();
    } catch (err) {
      setError(otpFailureMessage(err));
      if (otp.handleServerError(err)) startOver();
      // 409 at sign-up: the email (or number) belongs to an account already. The token stays usable.
      else if (step === 'profile' && err instanceof ApiClientError && err.status === 409) setEmailTaken(true);
    }
  }

  const busy = otp.busy || login.isPending;

  return (
    <>
      <Text style={type.caption}>
        {step === 'phone'
          ? 'We will text you a one-time code.'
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
          label="Code from SMS"
          value={code}
          onChangeText={(v) => setCode(v.replace(/\D/g, '').slice(0, 8))}
          keyboardType="number-pad"
          autoComplete="sms-otp"
          maxLength={8}
          editable={step === 'code' && !busy}
        />
      ) : null}

      {step === 'profile' ? (
        <>
          <TextField label="Name" value={name} onChangeText={setName} autoComplete="name" />
          <TextField label="Email" value={email} onChangeText={setEmail} keyboardType="email-address" autoComplete="email" />
        </>
      ) : null}

      {step === 'code' ? <SmsTimer seconds={otp.resendIn} /> : null}
      {error ? <Text style={styles.error}>{error}</Text> : null}
      {emailTaken ? (
        <Pressable onPress={() => onUseEmail(email.trim())}>
          <Text style={styles.link}>Sign in with email and password</Text>
        </Pressable>
      ) : null}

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
        <Pressable onPress={sendCode} disabled={otp.resendIn > 0 || busy}>
          <Text style={[styles.link, otp.resendIn > 0 && styles.disabled]}>
            {otp.resendIn > 0 ? `Resend code in ${otp.resendIn}s` : 'Resend code'}
          </Text>
        </Pressable>
      ) : null}
      {step !== 'phone' ? (
        <Pressable
          onPress={() => {
            startOver();
            setError(null);
            setEmailTaken(false);
          }}
          disabled={busy}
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
