import { memo } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { Image } from 'expo-image';
import type { Product } from '@ecomm/shared/api.types';
import { getProductBrand, getProductListPrice, isSoldOut, sizedImageUrl } from '@/lib/catalog';
import { PriceBlock, RatingBadge } from '@/components/product/PriceBlock';
import { colors, type } from '@/theme/styles';

interface ProductCardProps {
  product: Product;
  onPress?: (product: Product) => void;
}

export const ProductCard = memo(function ProductCard({ product, onPress }: ProductCardProps) {
  const price = getProductListPrice(product);
  const brand = getProductBrand(product);

  return (
    <Pressable onPress={() => onPress?.(product)} style={styles.card}>
      <View style={styles.imageWrap}>
        <Image
          source={{ uri: sizedImageUrl(product.imageUrl, 'card') }}
          style={styles.image}
          contentFit="cover"
          transition={200}
        />
        {isSoldOut(product) ? (
          <View style={styles.variantBadge}>
            <Text style={styles.soldOutText}>Out of stock</Text>
          </View>
        ) : product.hasVariants ? (
          <View style={styles.variantBadge}>
            <Text style={styles.variantBadgeText}>Options</Text>
          </View>
        ) : null}
      </View>
      <Text style={styles.name} numberOfLines={2}>
        {product.name}
      </Text>
      {brand ? (
        <Text style={styles.brand} numberOfLines={1}>
          {brand}
        </Text>
      ) : null}
      {product.ratingAverage && product.reviewCount ? (
        <RatingBadge rating={Number(product.ratingAverage.toFixed(1))} reviewCount={product.reviewCount} compact />
      ) : null}
      <PriceBlock
        price={price}
        size="sm"
      />
    </Pressable>
  );
});

export const ProductGrid = memo(function ProductGrid({
  products,
  onPressProduct,
}: {
  products: Product[];
  onPressProduct?: (product: Product) => void;
}) {
  return (
    <View style={styles.grid}>
      {products.map((product) => (
        <ProductCard key={product.id} product={product} onPress={onPressProduct} />
      ))}
    </View>
  );
});

const styles = StyleSheet.create({
  grid: { flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'space-between' },
  card: { width: '48%', marginBottom: 16 },
  imageWrap: { position: 'relative', borderRadius: 16, overflow: 'hidden', backgroundColor: colors.surface },
  image: { width: '100%', height: 192 },
  variantBadge: {
    position: 'absolute',
    bottom: 8,
    right: 8,
    borderRadius: 999,
    backgroundColor: 'rgba(255,255,255,0.9)',
    paddingHorizontal: 8,
    paddingVertical: 4,
  },
  soldOutText: { fontSize: 10, fontWeight: '700', color: colors.danger },
  variantBadgeText: { fontSize: 10, fontWeight: '600', color: colors.secondary },
  name: { marginTop: 8, fontSize: 14, fontWeight: '700', color: colors.secondary },
  brand: { ...type.caption, color: colors.muted },
});
