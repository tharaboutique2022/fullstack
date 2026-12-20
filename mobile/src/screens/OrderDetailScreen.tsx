import { useEffect, useState } from 'react';
import { Alert, Linking, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { useNavigation, useRoute } from '@react-navigation/native';
import type { NativeStackNavigationProp } from '@react-navigation/native-stack';
import type { RouteProp } from '@react-navigation/native';
import { Image } from 'expo-image';
import * as Clipboard from 'expo-clipboard';
import { RETURN_STATUS_LABELS, isSafeTrackingUrl } from '@ecomm/shared';
import { UNPAID_ORDER_EXPIRY_MINUTES } from '@ecomm/shared';
import { Ionicons } from '@expo/vector-icons';
import { Screen, ScreenContent } from '@/components/layout/Screen';
import { CheckoutSectionCard } from '@/components/orders/OrderBlocks';
import { InvoiceList } from '@/components/orders/InvoiceList';
import { OrderEventTimeline, StatusTimeline } from '@/components/orders/StatusTimeline';
import { QueryState } from '@/components/QueryState';
import { CancelReasonModal } from '@/components/ui/CancelReasonModal';
import { useCancelOrder, useOrder } from '@/hooks/useOrders';
import { useInitiateOrderPayment } from '@/hooks/usePayments';
import { useMyReturns, useReturnEligibility } from '@/hooks/useReturns';
import { useAuthSession } from '@/hooks/useAuthSession';
import {
  canCancelOrder,
  canRetryPayment,
  formatInrAmount,
  getOrderStatusSteps,
  getPaymentMethodLabel,
  getPaymentStatusLabel,
} from '@/lib/orders';
import { formatIndianMobileDisplay } from '@/lib/phone';
import { getErrorMessage } from '@/lib/apiClient';
import { resolveImageUrl } from '@/lib/catalog';
import type { AccountStackParamList } from '@/navigation/types';
import { colors, type } from '@/theme/styles';

type Nav = NativeStackNavigationProp<AccountStackParamList, 'OrderDetail'>;
type Route = RouteProp<AccountStackParamList, 'OrderDetail'>;

export function OrderDetailScreen() {
  const navigation = useNavigation<Nav>();
  const route = useRoute<Route>();
  const { user } = useAuthSession();
  const orderQuery = useOrder(route.params.orderId);
  const cancelOrder = useCancelOrder();
  const initiatePayment = useInitiateOrderPayment();
  const order = orderQuery.data;
  const isDelivered = order?.status === 'delivered';
  const returnEligibility = useReturnEligibility(route.params.orderId, isDelivered);
  const myReturns = useMyReturns(isDelivered);
  const orderReturns = (myReturns.data ?? []).filter((r) => r.orderId === route.params.orderId);

  useEffect(() => {
    const result = route.params.paymentResult;
    if (result !== 'success') {
      if (result === 'failure') {
        navigation.setParams({ paymentResult: undefined });
      }
      return;
    }

    Alert.alert(
      'Payment successful',
      'Your payment was received. We will confirm your order shortly.'
    );
    navigation.setParams({ paymentResult: undefined });
  }, [navigation, route.params.paymentResult]);

  const [showCancelModal, setShowCancelModal] = useState(false);
  const [cancelReason, setCancelReason] = useState('');
  const [cancelError, setCancelError] = useState<string | null>(null);

  const contactPhone = order?.contactPhone
    ? formatIndianMobileDisplay(order.contactPhone)
    : user?.phone
      ? formatIndianMobileDisplay(user.phone)
      : 'Not provided';

  async function handleCopyTracking(value: string) {
    try {
      await Clipboard.setStringAsync(value);
      Alert.alert('Copied', 'Tracking number copied.');
    } catch {
      Alert.alert('Could not copy', 'Please copy the tracking number manually.');
    }
  }

  async function handleTrack(url: string) {
    try {
      await Linking.openURL(url);
    } catch {
      Alert.alert('Could not open link', 'Please track the shipment on the courier website.');
    }
  }

  async function handleRetryPayment() {
    if (!order) return;

    try {
      const payment = await initiatePayment.mutateAsync(order.id);
      navigation.navigate('Payment', {
        checkout: payment,
        displayNumber: order.orderNumber,
        origin: 'account',
      });
    } catch (error) {
      Alert.alert('Payment not started', getErrorMessage(error));
    }
  }

  async function handleCancelConfirm() {
    if (!order) return;
    if (cancelReason.trim().length < 5) {
      setCancelError('Please enter at least 5 characters');
      return;
    }

    try {
      setCancelError(null);
      await cancelOrder.mutateAsync({ id: order.id, reason: cancelReason.trim() });
      setShowCancelModal(false);
      setCancelReason('');
      Alert.alert('Order cancelled', 'Your order has been cancelled.');
    } catch (error) {
      setCancelError(getErrorMessage(error));
    }
  }

  return (
    <Screen>
      <ScreenContent>
        <View style={styles.header}>
          <Pressable onPress={() => navigation.goBack()} style={styles.backBtn}>
            <Ionicons name="arrow-back" size={22} color={colors.secondary} />
          </Pressable>
          <Text style={type.h3}>Order Details</Text>
          <View style={styles.backBtn} />
        </View>

        <QueryState
          isLoading={orderQuery.isLoading}
          isError={orderQuery.isError}
          error={orderQuery.error}
        >
          {order ? (
            <ScrollView contentContainerStyle={styles.scroll}>
              <CheckoutSectionCard title={`Order ${order.orderNumber}`}>
                {order.events?.length ? (
                  <OrderEventTimeline events={order.events} />
                ) : (
                  <StatusTimeline steps={getOrderStatusSteps(order.status, order.paymentStatus)} />
                )}
                {order.trackingId ? (
                  <View style={styles.trackingBox}>
                    {order.courierName ? <Text style={type.body}>Courier: {order.courierName}</Text> : null}
                    <View style={styles.trackingRow}>
                      <Text style={[type.body, styles.trackingNumber]}>Tracking number: {order.trackingId}</Text>
                      <Pressable onPress={() => handleCopyTracking(order.trackingId!)} hitSlop={8}>
                        <Ionicons name="copy-outline" size={20} color={colors.primary} />
                      </Pressable>
                    </View>
                    {order.trackingUrl && isSafeTrackingUrl(order.trackingUrl) ? (
                      <Pressable style={styles.trackBtn} onPress={() => handleTrack(order.trackingUrl!)}>
                        <Text style={styles.retryText}>Track shipment</Text>
                      </Pressable>
                    ) : null}
                  </View>
                ) : null}
                {order.cancelReason ? (
                  <Text style={styles.cancelReason}>Cancelled: {order.cancelReason}</Text>
                ) : null}
              </CheckoutSectionCard>

              <CheckoutSectionCard title="Delivery Details">
                <Text style={type.title}>{user?.name ?? 'Customer'}</Text>
                <Text style={type.body}>
                  {order.shippingAddress ?? 'Address not available for this order'}
                </Text>
              </CheckoutSectionCard>

              <CheckoutSectionCard title="Contact Information">
                <Text style={type.body}>{contactPhone}</Text>
                <Text style={type.body}>{user?.email ?? ''}</Text>
              </CheckoutSectionCard>

              <Text style={type.h3}>Items ({order.items.length})</Text>
              {order.items.map((item) => (
                <View key={item.id} style={styles.itemRow}>
                  <Image
                    source={{ uri: resolveImageUrl(item.imageUrl) }}
                    style={styles.itemThumb}
                    contentFit="cover"
                  />
                  <View style={styles.itemText}>
                    <Text style={type.title}>{item.productName}</Text>
                    {item.variantTitle ? <Text style={type.caption}>{item.variantTitle}</Text> : null}
                    <Text style={type.caption}>
                      Qty {item.quantity} · {formatInrAmount(item.priceAtOrder)}
                    </Text>
                  </View>
                </View>
              ))}

              <Text style={type.h3}>Price Details</Text>
              <View style={styles.priceCard}>
                <PriceRow label="Subtotal" value={order.subtotal} />
                <PriceRow label="Platform fee" value={order.platformFee} />
                <PriceRow label="Shipping" value={order.shippingCharge} />
                <PriceRow label="Discount" value={order.discount} />
                <View style={styles.divider} />
                <PriceRow label="Total" value={order.totalAmount} bold />
                <Text style={styles.paymentMode}>
                  Payment: {getPaymentMethodLabel(order.paymentMethod)} · {getPaymentStatusLabel(order.paymentStatus)}
                </Text>
              </View>

              {order.paymentStatus === 'paid' || order.paymentStatus === 'refunded' ? <InvoiceList orderId={order.id} /> : null}

              {canRetryPayment(order) ? (
                <Pressable
                  style={[styles.retryBtn, initiatePayment.isPending && styles.retryBtnDisabled]}
                  onPress={handleRetryPayment}
                  disabled={initiatePayment.isPending}
                >
                  <Text style={styles.retryText}>
                    {initiatePayment.isPending ? 'Starting payment…' : 'Retry payment'}
                  </Text>
                </Pressable>
              ) : null}
              {canRetryPayment(order) ? (
                <Text style={styles.retryNote}>
                  Your payment is not complete. Unpaid orders are cancelled automatically after{' '}
                  {UNPAID_ORDER_EXPIRY_MINUTES} minutes.
                </Text>
              ) : null}

              {orderReturns.length ? (
                <CheckoutSectionCard title="Returns">
                  {orderReturns.map((r) => (
                    <View key={r.id} style={styles.returnRow}>
                      <Text style={type.title}>
                        {RETURN_STATUS_LABELS[r.status]} · {r.items.map((i) => `${i.quantity} × ${i.productName}`).join(', ')}
                      </Text>
                      {r.status === 'refunded' && r.refundAmount ? <Text style={type.body}>Refunded {formatInrAmount(r.refundAmount)}</Text> : null}
                      {r.status === 'rejected' && r.adminNote ? <Text style={type.caption}>{r.adminNote}</Text> : null}
                    </View>
                  ))}
                </CheckoutSectionCard>
              ) : null}

              {isDelivered && returnEligibility.data?.canRequest ? (
                <>
                  <Pressable style={styles.retryBtn} onPress={() => navigation.navigate('RequestReturn', { orderId: order.id })}>
                    <Text style={styles.retryText}>Request a return</Text>
                  </Pressable>
                  {returnEligibility.data.deadline ? (
                    <Text style={styles.retryNote}>
                      Returns are accepted until {new Date(returnEligibility.data.deadline).toLocaleDateString('en-IN', { day: 'numeric', month: 'short', timeZone: 'Asia/Kolkata' })}.
                    </Text>
                  ) : null}
                </>
              ) : null}

              {canCancelOrder(order) ? (
                <Pressable style={styles.cancelBtn} onPress={() => setShowCancelModal(true)}>
                  <Text style={styles.cancelText}>Cancel order</Text>
                </Pressable>
              ) : null}
            </ScrollView>
          ) : null}
        </QueryState>

        <CancelReasonModal
          visible={showCancelModal}
          title="Cancel order"
          description="Please tell us why you want to cancel. This helps us improve delivery support."
          reason={cancelReason}
          onChangeReason={setCancelReason}
          onClose={() => {
            setShowCancelModal(false);
            setCancelError(null);
          }}
          onConfirm={handleCancelConfirm}
          busy={cancelOrder.isPending}
          error={cancelError}
        />
      </ScreenContent>
    </Screen>
  );
}

function PriceRow({
  label,
  value,
  bold = false,
}: {
  label: string;
  value: string;
  bold?: boolean;
}) {
  return (
    <View style={styles.priceRow}>
      <Text style={bold ? styles.totalLabel : type.body}>{label}</Text>
      <Text style={bold ? styles.totalValue : type.body}>{formatInrAmount(value)}</Text>
    </View>
  );
}

const styles = StyleSheet.create({
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginBottom: 16,
  },
  backBtn: {
    width: 40,
    height: 40,
    alignItems: 'center',
    justifyContent: 'center',
  },
  scroll: { gap: 16, paddingBottom: 100 },
  trackingBox: { gap: 8, marginTop: 12 },
  trackingRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 8 },
  trackingNumber: { flex: 1 },
  trackBtn: { height: 44, borderRadius: 12, backgroundColor: colors.primary, alignItems: 'center', justifyContent: 'center' },
  returnRow: { gap: 2, marginBottom: 8 },
  cancelReason: { ...type.caption, color: colors.danger, marginTop: 8 },
  itemRow: { flexDirection: 'row', gap: 12, alignItems: 'center' },
  itemThumb: { width: 64, height: 64, borderRadius: 12, backgroundColor: colors.primarySoft },
  itemText: { flex: 1, gap: 2 },
  priceCard: {
    borderRadius: 16,
    borderWidth: 1,
    borderColor: colors.border,
    backgroundColor: colors.surface,
    padding: 16,
    gap: 10,
  },
  priceRow: { flexDirection: 'row', justifyContent: 'space-between' },
  divider: { height: 1, backgroundColor: colors.border, marginVertical: 4 },
  totalLabel: { fontSize: 16, fontWeight: '700', color: colors.secondary },
  totalValue: { fontSize: 16, fontWeight: '700', color: colors.secondary },
  paymentMode: { ...type.caption, marginTop: 4 },
  retryBtn: {
    height: 48,
    borderRadius: 12,
    backgroundColor: colors.primary,
    alignItems: 'center',
    justifyContent: 'center',
  },
  retryBtnDisabled: { opacity: 0.6 },
  retryText: { color: colors.white, fontWeight: '600' },
  retryNote: { fontSize: 12, color: colors.muted, textAlign: 'center', marginTop: 8 },
  cancelBtn: {
    height: 48,
    borderRadius: 12,
    borderWidth: 1,
    borderColor: colors.danger,
    alignItems: 'center',
    justifyContent: 'center',
  },
  cancelText: { color: colors.danger, fontWeight: '600' },
});
