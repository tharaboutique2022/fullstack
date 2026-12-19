import { useEffect, useState } from 'react';
import { Alert, Pressable, ScrollView, StyleSheet, Text, TextInput, View } from 'react-native';
import { useNavigation, useRoute } from '@react-navigation/native';
import type { NativeStackNavigationProp } from '@react-navigation/native-stack';
import type { RouteProp } from '@react-navigation/native';
import { Image } from 'expo-image';
import { Ionicons } from '@expo/vector-icons';
import { RETURN_REASON_LABELS, type ReturnReasonType } from '@ecomm/shared';
import { Screen, ScreenContent } from '@/components/layout/Screen';
import { QueryState } from '@/components/QueryState';
import { useCreateReturn, useReturnEligibility } from '@/hooks/useReturns';
import { formatInrAmount } from '@/lib/orders';
import { getErrorMessage } from '@/lib/apiClient';
import { resolveImageUrl } from '@/lib/catalog';
import type { AccountStackParamList } from '@/navigation/types';
import { colors, type } from '@/theme/styles';

type Nav = NativeStackNavigationProp<AccountStackParamList, 'RequestReturn'>;
type Route = RouteProp<AccountStackParamList, 'RequestReturn'>;

export function RequestReturnScreen() {
  const navigation = useNavigation<Nav>();
  const { orderId } = useRoute<Route>().params;
  const eligibility = useReturnEligibility(orderId);
  const createReturn = useCreateReturn();
  const [quantities, setQuantities] = useState<Record<string, number>>({});
  const [reasonType, setReasonType] = useState<ReturnReasonType>('customer_remorse');
  const [reason, setReason] = useState('');
  const [error, setError] = useState<string | null>(null);
  const data = eligibility.data;

  useEffect(() => {
    if (data && !data.canRequest) setError(data.reason);
  }, [data]);

  const chosen = data?.items.filter((item) => (quantities[item.orderItemId] ?? 0) > 0) ?? [];
  const estimate = chosen.reduce((sum, item) => sum + Number(item.unitRefund) * (quantities[item.orderItemId] ?? 0), 0);

  function change(id: string, delta: number, max: number) {
    setQuantities((prev) => ({ ...prev, [id]: Math.min(Math.max((prev[id] ?? 0) + delta, 0), max) }));
  }

  async function submit() {
    if (!chosen.length) return setError('Choose at least one item to return');
    if (reason.trim().length < 5) return setError('Please tell us why (at least 5 characters)');
    try {
      setError(null);
      await createReturn.mutateAsync({
        orderId,
        items: chosen.map((item) => ({ orderItemId: item.orderItemId, quantity: quantities[item.orderItemId] })),
        reasonType,
        reason: reason.trim(),
      });
      Alert.alert('Return requested', 'We will review it and let you know.');
      navigation.goBack();
    } catch (e) {
      setError(getErrorMessage(e));
    }
  }

  return (
    <Screen>
      <ScreenContent>
        <View style={styles.header}>
          <Pressable onPress={() => navigation.goBack()} style={styles.backBtn}>
            <Ionicons name="arrow-back" size={22} color={colors.secondary} />
          </Pressable>
          <Text style={type.h3}>Return items</Text>
          <View style={styles.backBtn} />
        </View>
        <QueryState isLoading={eligibility.isLoading} isError={eligibility.isError} error={eligibility.error}>
          {data ? (
            <ScrollView contentContainerStyle={styles.scroll} keyboardShouldPersistTaps="handled">
              {data.items.map((item) => {
                const qty = quantities[item.orderItemId] ?? 0;
                return (
                  <View key={item.orderItemId} style={styles.itemRow}>
                    <Image source={{ uri: resolveImageUrl(item.imageUrl) }} style={styles.thumb} contentFit="cover" />
                    <View style={styles.itemText}>
                      <Text style={type.title}>{item.productName}</Text>
                      {item.variantTitle ? <Text style={type.caption}>{item.variantTitle}</Text> : null}
                      <Text style={type.caption}>
                        {item.available > 0 ? `${item.available} can be returned · ${formatInrAmount(item.unitRefund)} each` : 'Already requested'}
                      </Text>
                    </View>
                    {item.available > 0 && data.canRequest ? (
                      <View style={styles.stepper}>
                        <Pressable onPress={() => change(item.orderItemId, -1, item.available)} hitSlop={8}>
                          <Ionicons name="remove-circle-outline" size={26} color={colors.primary} />
                        </Pressable>
                        <Text style={type.title}>{qty}</Text>
                        <Pressable onPress={() => change(item.orderItemId, 1, item.available)} hitSlop={8}>
                          <Ionicons name="add-circle-outline" size={26} color={colors.primary} />
                        </Pressable>
                      </View>
                    ) : null}
                  </View>
                );
              })}

              <Text style={type.h3}>Reason</Text>
              <View style={styles.chips}>
                {(Object.keys(RETURN_REASON_LABELS) as ReturnReasonType[]).map((key) => (
                  <Pressable key={key} onPress={() => setReasonType(key)} style={[styles.chip, reasonType === key && styles.chipOn]}>
                    <Text style={reasonType === key ? styles.chipTextOn : type.body}>{RETURN_REASON_LABELS[key]}</Text>
                  </Pressable>
                ))}
              </View>
              <TextInput
                style={styles.input}
                placeholder="Tell us what happened"
                value={reason}
                onChangeText={setReason}
                multiline
                maxLength={500}
              />

              {chosen.length ? <Text style={type.body}>Estimated refund: {formatInrAmount(estimate.toFixed(2))} (shipping is refunded only for damaged or wrong items)</Text> : null}
              {error ? <Text style={styles.error}>{error}</Text> : null}
              <Pressable
                style={[styles.submit, (createReturn.isPending || !data.canRequest) && styles.disabled]}
                onPress={submit}
                disabled={createReturn.isPending || !data.canRequest}
              >
                <Text style={styles.submitText}>{createReturn.isPending ? 'Sending…' : 'Request return'}</Text>
              </Pressable>
            </ScrollView>
          ) : null}
        </QueryState>
      </ScreenContent>
    </Screen>
  );
}

const styles = StyleSheet.create({
  header: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', marginBottom: 16 },
  backBtn: { width: 40, height: 40, alignItems: 'center', justifyContent: 'center' },
  scroll: { gap: 16, paddingBottom: 100 },
  itemRow: { flexDirection: 'row', gap: 12, alignItems: 'center' },
  thumb: { width: 64, height: 64, borderRadius: 12, backgroundColor: colors.primarySoft },
  itemText: { flex: 1, gap: 2 },
  stepper: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  chips: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  chip: { paddingHorizontal: 12, paddingVertical: 8, borderRadius: 20, borderWidth: 1, borderColor: colors.border },
  chipOn: { backgroundColor: colors.primary, borderColor: colors.primary },
  chipTextOn: { color: colors.white, fontWeight: '600' },
  input: { minHeight: 80, borderRadius: 12, borderWidth: 1, borderColor: colors.border, padding: 12, textAlignVertical: 'top' },
  error: { color: colors.danger },
  submit: { height: 48, borderRadius: 12, backgroundColor: colors.primary, alignItems: 'center', justifyContent: 'center' },
  submitText: { color: colors.white, fontWeight: '600' },
  disabled: { opacity: 0.6 },
});
