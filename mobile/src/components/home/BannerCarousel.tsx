import { memo, useState } from 'react';
import { FlatList, Pressable, StyleSheet, View } from 'react-native';
import { Image } from 'expo-image';
import { imageUrlFor, type PublicBanner } from '@ecomm/shared';
import { colors } from '@/theme/styles';

/** Swipeable home banners with page dots. */
export const BannerCarousel = memo(function BannerCarousel({
  banners,
  onPress,
}: {
  banners: PublicBanner[];
  onPress: (banner: PublicBanner) => void;
}) {
  const [width, setWidth] = useState(0);
  const [index, setIndex] = useState(0);

  return (
    <View onLayout={(e) => setWidth(e.nativeEvent.layout.width)}>
      {width > 0 ? (
        <FlatList
          horizontal
          pagingEnabled
          showsHorizontalScrollIndicator={false}
          data={banners}
          keyExtractor={(item) => item.id}
          onMomentumScrollEnd={(e) => setIndex(Math.round(e.nativeEvent.contentOffset.x / width))}
          renderItem={({ item }) => (
            <Pressable onPress={() => onPress(item)} accessibilityRole="imagebutton" accessibilityLabel={item.title}>
              <Image
                source={{ uri: imageUrlFor(item.imageUrl, 'detail') ?? item.imageUrl }}
                style={[styles.image, { width }]}
                contentFit="cover"
                cachePolicy="disk"
              />
            </Pressable>
          )}
        />
      ) : null}
      {banners.length > 1 ? (
        <View style={styles.dots}>
          {banners.map((banner, i) => (
            <View key={banner.id} style={[styles.dot, i === index && styles.dotActive]} />
          ))}
        </View>
      ) : null}
    </View>
  );
});

const styles = StyleSheet.create({
  image: { aspectRatio: 16 / 9, borderRadius: 16, backgroundColor: colors.primarySoft },
  dots: { flexDirection: 'row', justifyContent: 'center', gap: 6, marginTop: 8 },
  dot: { width: 6, height: 6, borderRadius: 3, backgroundColor: colors.primarySoft },
  dotActive: { backgroundColor: colors.primary },
});
