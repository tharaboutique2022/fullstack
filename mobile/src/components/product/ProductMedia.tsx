import { memo, useEffect, useRef, useState } from 'react';
import { FlatList, Pressable, StyleSheet, Text, View, type NativeScrollEvent, type NativeSyntheticEvent } from 'react-native';
import { Image } from 'expo-image';
import { imageUrlFor } from '@ecomm/shared';
import { colors } from '@/theme/styles';

interface ImageCarouselProps {
  images: string[];
}

/** Swipeable product gallery (full-size "detail" images with a soft placeholder while loading). */
export const ImageCarousel = memo(function ImageCarousel({ images }: ImageCarouselProps) {
  const [activeIndex, setActiveIndex] = useState(0);
  const [width, setWidth] = useState(0);
  const list = useRef<FlatList<string>>(null);
  const first = images[0];

  // A new selection (for example another colour) puts its picture first: jump back to it.
  useEffect(() => {
    setActiveIndex(0);
    list.current?.scrollToOffset({ offset: 0, animated: false });
  }, [first]);

  function onScrollEnd(event: NativeSyntheticEvent<NativeScrollEvent>) {
    if (!width) return;
    setActiveIndex(Math.round(event.nativeEvent.contentOffset.x / width));
  }

  return (
    <View style={styles.carousel} onLayout={(e) => setWidth(e.nativeEvent.layout.width)}>
      {width ? (
        <FlatList
          ref={list}
          data={images}
          keyExtractor={(url, index) => `${index}-${url}`}
          horizontal
          pagingEnabled
          showsHorizontalScrollIndicator={false}
          onMomentumScrollEnd={onScrollEnd}
          getItemLayout={(_, index) => ({ length: width, offset: width * index, index })}
          renderItem={({ item }) => (
            <Image
              source={{ uri: imageUrlFor(item, 'detail') ?? item }}
              style={[styles.image, { width }]}
              contentFit="cover"
              transition={200}
              recyclingKey={item}
            />
          )}
        />
      ) : (
        <View style={styles.image} />
      )}
      {images.length > 1 ? (
        <View style={styles.dots} pointerEvents="none">
          {images.map((_, index) => (
            <View key={index} style={[styles.dot, index === activeIndex ? styles.dotActive : styles.dotInactive]} />
          ))}
        </View>
      ) : null}
    </View>
  );
});

interface StickyBuyBarProps {
  price: number;
  originalPrice?: number;
  onAddToCart?: () => void;
  onBuyNow?: () => void;
}

export const StickyBuyBar = memo(function StickyBuyBar({
  price,
  originalPrice,
  onAddToCart,
  onBuyNow,
}: StickyBuyBarProps) {
  return (
    <View style={styles.bar}>
      <View style={styles.priceCol}>
        <Text style={styles.price}>₹ {price.toLocaleString('en-IN')}</Text>
        {originalPrice ? (
          <Text style={styles.strike}>₹ {originalPrice.toLocaleString('en-IN')}</Text>
        ) : null}
      </View>
      <Pressable onPress={onAddToCart} style={styles.cartBtn}>
        <Text style={styles.cartIcon}>🛒</Text>
      </Pressable>
      <Pressable onPress={onBuyNow} style={styles.buyBtn}>
        <Text style={styles.buyText}>Buy now →</Text>
      </Pressable>
    </View>
  );
});

const styles = StyleSheet.create({
  carousel: { position: 'relative' },
  image: {
    width: '100%',
    height: 320,
    borderRadius: 16,
    backgroundColor: colors.primarySoft,
  },
  dots: {
    position: 'absolute',
    bottom: 12,
    left: 0,
    right: 0,
    flexDirection: 'row',
    justifyContent: 'center',
    gap: 8,
  },
  dot: { width: 8, height: 8, borderRadius: 4 },
  dotActive: { backgroundColor: colors.primary },
  dotInactive: { backgroundColor: 'rgba(255,255,255,0.7)' },
  bar: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    borderTopWidth: 1,
    borderTopColor: colors.border,
    backgroundColor: colors.surface,
    paddingHorizontal: 16,
    paddingVertical: 12,
  },
  priceCol: { minWidth: 90 },
  price: { fontSize: 18, fontWeight: '700', color: colors.secondary },
  strike: { fontSize: 12, color: colors.muted, textDecorationLine: 'line-through' },
  cartBtn: {
    height: 48,
    width: 48,
    alignItems: 'center',
    justifyContent: 'center',
    borderRadius: 12,
    borderWidth: 1,
    borderColor: colors.primary,
  },
  cartIcon: { color: colors.primary, fontSize: 18 },
  buyBtn: {
    flex: 1,
    height: 48,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    borderRadius: 12,
    backgroundColor: colors.primary,
  },
  buyText: { color: colors.white, fontWeight: '600', fontSize: 14 },
});
