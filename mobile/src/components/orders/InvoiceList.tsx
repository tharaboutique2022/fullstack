import { useState } from 'react';
import { Alert, Linking, Pressable, StyleSheet, Text, View } from 'react-native';
import { useQuery } from '@tanstack/react-query';
import { invoicesApi } from '@/api/invoices';
import { CheckoutSectionCard } from '@/components/orders/OrderBlocks';
import { getErrorMessage } from '@/lib/apiClient';
import { formatInrAmount } from '@/lib/orders';
import { colors, type } from '@/theme/styles';

function labelOf(kind: 'invoice' | 'credit_note', taxInvoice: boolean): string {
  if (kind === 'credit_note') return taxInvoice ? 'Credit note' : 'Refund receipt';
  return taxInvoice ? 'Tax invoice' : 'Receipt';
}

/** Receipts, invoices and credit notes for a paid order. Opening one gets a 5 minute link and hands it to the phone's browser. */
export function InvoiceList({ orderId }: { orderId: string }) {
  const { data } = useQuery({ queryKey: ['orders', orderId, 'invoices'], queryFn: () => invoicesApi.forOrder(orderId) });
  const [busy, setBusy] = useState<string | null>(null);

  if (!data?.length) return null;

  async function open(id: string) {
    setBusy(id);
    try {
      const { url } = await invoicesApi.link(id);
      await Linking.openURL(url);
    } catch (error) {
      Alert.alert('Could not open the document', getErrorMessage(error));
    } finally {
      setBusy(null);
    }
  }

  return (
    <CheckoutSectionCard title="Invoices">
      {data.map((doc) => (
        <Pressable key={doc.id} style={styles.row} onPress={() => void open(doc.id)} disabled={busy !== null} accessibilityRole="button" accessibilityLabel={`Download ${labelOf(doc.kind, doc.taxInvoice)} ${doc.number}`}>
          <View style={styles.text}>
            <Text style={type.title}>{labelOf(doc.kind, doc.taxInvoice)}</Text>
            <Text style={type.caption}>
              {doc.number} · {formatInrAmount(doc.amount)}
            </Text>
          </View>
          <Text style={styles.link}>{busy === doc.id ? 'Opening…' : 'Download'}</Text>
        </Pressable>
      ))}
    </CheckoutSectionCard>
  );
}

const styles = StyleSheet.create({
  row: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingVertical: 6 },
  text: { flex: 1, gap: 2 },
  link: { color: colors.primary, fontWeight: '600' },
});
