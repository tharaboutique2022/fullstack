import { Linking, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { useNavigation } from '@react-navigation/native';
import type { NativeStackNavigationProp } from '@react-navigation/native-stack';
import { Ionicons } from '@expo/vector-icons';
import { Screen, ScreenContent } from '@/components/layout/Screen';
import { env } from '@/config/env';
import { usePublicSettings } from '@/hooks/useContent';
import type { AccountStackParamList } from '@/navigation/types';
import { colors, type } from '@/theme/styles';

type Nav = NativeStackNavigationProp<AccountStackParamList, 'HelpSupport'>;

export function HelpSupportScreen() {
  const navigation = useNavigation<Nav>();
  const { data } = usePublicSettings();
  // The owner edits these in admin; the env values are only the fallback while offline.
  const phone = data?.supportPhone ?? env.supportPhone;
  const email = data?.supportEmail ?? env.supportEmail;
  const whatsapp = data?.supportWhatsapp ?? env.supportWhatsApp;
  const faq = data?.faq ?? [];

  function openPhone() {
    void Linking.openURL(`tel:${phone}`);
  }

  function openEmail() {
    void Linking.openURL(`mailto:${email}`);
  }

  function openWhatsApp() {
    void Linking.openURL(`https://wa.me/${whatsapp.replace(/\D/g, '')}`);
  }

  return (
    <Screen>
      <ScreenContent>
        <View style={styles.header}>
          <Pressable onPress={() => navigation.goBack()} style={styles.backBtn}>
            <Ionicons name="arrow-back" size={22} color={colors.secondary} />
          </Pressable>
          <Text style={type.h3}>Help & Support</Text>
          <View style={styles.backBtn} />
        </View>

        <ScrollView contentContainerStyle={styles.scroll}>
          <Text style={type.caption}>We're here to help with orders, bookings, and delivery.</Text>
          {!!data?.supportHours && <Text style={type.caption}>{data.supportHours}</Text>}

          <View style={styles.actions}>
            <ContactButton icon="call-outline" label="Call us" onPress={openPhone} />
            <ContactButton icon="logo-whatsapp" label="WhatsApp" onPress={openWhatsApp} />
            <ContactButton icon="mail-outline" label="Email" onPress={openEmail} />
          </View>

          <Text style={type.h3}>FAQ</Text>
          {faq.map((item) => (
            <View key={item.q} style={styles.faqCard}>
              <Text style={type.title}>{item.q}</Text>
              <Text style={type.body}>{item.a}</Text>
            </View>
          ))}
        </ScrollView>
      </ScreenContent>
    </Screen>
  );
}

function ContactButton({
  icon,
  label,
  onPress,
}: {
  icon: keyof typeof Ionicons.glyphMap;
  label: string;
  onPress: () => void;
}) {
  return (
    <Pressable onPress={onPress} style={styles.contactBtn}>
      <Ionicons name={icon} size={20} color={colors.primary} />
      <Text style={styles.contactText}>{label}</Text>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginBottom: 16,
  },
  backBtn: { width: 40, height: 40, alignItems: 'center', justifyContent: 'center' },
  scroll: { gap: 16, paddingBottom: 40 },
  actions: { flexDirection: 'row', gap: 10 },
  contactBtn: {
    flex: 1,
    borderRadius: 14,
    borderWidth: 1,
    borderColor: colors.border,
    backgroundColor: colors.surface,
    paddingVertical: 14,
    alignItems: 'center',
    gap: 6,
  },
  contactText: { fontSize: 12, fontWeight: '600', color: colors.secondary },
  faqCard: {
    borderRadius: 14,
    borderWidth: 1,
    borderColor: colors.border,
    backgroundColor: colors.surface,
    padding: 14,
    gap: 6,
  },
});
