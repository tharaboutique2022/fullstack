import { ActivityIndicator, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { useNavigation, useRoute, type RouteProp } from '@react-navigation/native';
import type { NativeStackNavigationProp } from '@react-navigation/native-stack';
import { Ionicons } from '@expo/vector-icons';
import { Screen, ScreenContent } from '@/components/layout/Screen';
import { useContentPage, usePublicSettings } from '@/hooks/useContent';
import type { AccountStackParamList } from '@/navigation/types';
import { colors, type } from '@/theme/styles';

type Nav = NativeStackNavigationProp<AccountStackParamList, 'Policy'>;

/** Renders the simple markdown the admin writes: ## headings, - lists, **bold**. */
function MarkdownText({ source }: { source: string }) {
  const blocks = source.replace(/\r\n/g, '\n').split(/\n{2,}/);
  return (
    <>
      {blocks.map((block, i) => {
        const text = block.trim();
        if (!text) return null;
        const heading = text.match(/^#{1,3}\s+(.*)$/);
        if (heading) return <Text key={i} style={type.h3}>{heading[1]}</Text>;
        const clean = text.replace(/\*\*/g, '').replace(/^>\s?/gm, '').replace(/\[([^\]]+)\]\([^)]+\)/g, '$1');
        return <Text key={i} style={type.body}>{clean.replace(/^[-*]\s+/gm, '• ')}</Text>;
      })}
    </>
  );
}

export function PolicyScreen() {
  const navigation = useNavigation<Nav>();
  const slug = useRoute<RouteProp<AccountStackParamList, 'Policy'>>().params?.slug;
  const settings = usePublicSettings();
  const page = useContentPage(slug ?? '');

  return (
    <Screen>
      <ScreenContent>
        <View style={styles.header}>
          <Pressable onPress={() => navigation.goBack()} style={styles.backBtn} accessibilityLabel="Go back">
            <Ionicons name="arrow-back" size={22} color={colors.secondary} />
          </Pressable>
          <Text style={type.h3}>{slug ? page.data?.title ?? 'Policy' : 'Policies'}</Text>
          <View style={styles.backBtn} />
        </View>

        <ScrollView contentContainerStyle={styles.content}>
          {!slug ? (
            <>
              {settings.isPending && <ActivityIndicator color={colors.primary} />}
              {settings.data?.pages.map((p) => (
                <Pressable key={p.slug} style={styles.row} onPress={() => navigation.push('Policy', { slug: p.slug })}>
                  <Text style={type.title}>{p.title}</Text>
                  <Ionicons name="chevron-forward" size={18} color={colors.secondary} />
                </Pressable>
              ))}
              {settings.isError && <Text style={type.body}>Could not load the policies. Check your connection and try again.</Text>}
            </>
          ) : page.isPending ? (
            <ActivityIndicator color={colors.primary} />
          ) : page.isError ? (
            <Text style={type.body}>Could not load this page. Check your connection and try again.</Text>
          ) : (
            <>
              {page.data?.updatedAt && <Text style={type.caption}>Last updated: {page.data.updatedAt.slice(0, 10)}</Text>}
              <MarkdownText source={page.data?.body ?? ''} />
            </>
          )}
        </ScrollView>
      </ScreenContent>
    </Screen>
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
  content: { gap: 12, paddingBottom: 48 },
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    borderRadius: 14,
    borderWidth: 1,
    borderColor: colors.border,
    backgroundColor: colors.surface,
    padding: 14,
  },
});
