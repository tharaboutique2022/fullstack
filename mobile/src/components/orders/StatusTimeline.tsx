import { StyleSheet, Text, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import type { OrderEvent } from '@ecomm/shared/api.types';
import { describeOrderEvent, formatEventTime, type OrderStatusStep } from '@/lib/orders';
import { colors, type } from '@/theme/styles';

interface StatusTimelineProps {
  steps: OrderStatusStep[];
}

export function StatusTimeline({ steps }: StatusTimelineProps) {
  return (
    <View style={styles.wrap}>
      {steps.map((step, index) => (
        <View key={step.key} style={styles.row}>
          <View style={styles.markerCol}>
            <View
              style={[
                styles.marker,
                step.done && styles.markerDone,
                step.active && styles.markerActive,
              ]}
            >
              {step.done ? (
                <Ionicons name="checkmark" size={12} color={colors.white} />
              ) : null}
            </View>
            {index < steps.length - 1 ? <View style={styles.line} /> : null}
          </View>
          <Text style={[type.body, step.active && styles.activeLabel]}>{step.label}</Text>
        </View>
      ))}
    </View>
  );
}

/** Real timeline built from the order's history, oldest first. The last entry is the current state. */
export function OrderEventTimeline({ events }: { events: OrderEvent[] }) {
  return (
    <View style={styles.wrap}>
      {events.map((event, index) => {
        const last = index === events.length - 1;
        return (
          <View key={event.id} style={styles.row}>
            <View style={styles.markerCol}>
              <View style={[styles.marker, styles.markerDone, last && styles.markerActive]}>
                <Ionicons name="checkmark" size={12} color={colors.white} />
              </View>
              {!last ? <View style={styles.line} /> : null}
            </View>
            <View style={styles.eventText}>
              <Text style={[type.body, last && styles.activeLabel]}>{describeOrderEvent(event)}</Text>
              {event.note && event.type !== 'tracking_added' ? <Text style={type.caption}>{event.note}</Text> : null}
              <Text style={type.caption}>{formatEventTime(event.createdAt)}</Text>
            </View>
          </View>
        );
      })}
    </View>
  );
}

const styles = StyleSheet.create({
  eventText: { flex: 1, paddingBottom: 12, gap: 2 },
  wrap: { gap: 0 },
  row: { flexDirection: 'row', gap: 12, minHeight: 36 },
  markerCol: { alignItems: 'center', width: 20 },
  marker: {
    width: 20,
    height: 20,
    borderRadius: 10,
    borderWidth: 2,
    borderColor: colors.border,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: colors.surface,
  },
  markerDone: { backgroundColor: colors.primary, borderColor: colors.primary },
  markerActive: { borderColor: colors.primary },
  line: { flex: 1, width: 2, backgroundColor: colors.border, marginVertical: 2 },
  activeLabel: { fontWeight: '700', color: colors.primary },
});
