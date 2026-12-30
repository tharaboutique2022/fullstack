import { Text } from 'react-native';
import { type } from '@/theme/styles';

/** Shown under the code field while the SMS is on its way. */
export function SmsTimer({ seconds }: { seconds: number }) {
  if (seconds <= 0) return null;
  return (
    <Text style={[type.body, { textAlign: 'center' }]} accessibilityLiveRegion="polite">
      Waiting for the SMS… 0:{String(seconds).padStart(2, '0')}
    </Text>
  );
}
