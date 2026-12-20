import { ActivityIndicator, Alert, Pressable, StyleSheet, Text, View } from 'react-native';
import { Image } from 'expo-image';
import { Ionicons } from '@expo/vector-icons';
import type { Review } from '@ecomm/shared/api.types';
import { useProductReviews, useReportReview } from '@/hooks/useReviews';
import { getErrorMessage } from '@/lib/apiClient';
import { colors, type } from '@/theme/styles';

function Stars({ rating }: { rating: number }) {
  return (
    <View style={styles.stars}>
      {[1, 2, 3, 4, 5].map((star) => (
        <Ionicons
          key={star}
          name={star <= rating ? 'star' : 'star-outline'}
          size={14}
          color={star <= rating ? '#F59E0B' : colors.mutedLight}
        />
      ))}
    </View>
  );
}

function ReviewRow({ review }: { review: Review }) {
  const report = useReportReview();

  async function handleReport() {
    try {
      await report.mutateAsync(review.id);
      Alert.alert('Thank you', 'We will look at this review.');
    } catch (error) {
      Alert.alert('Could not report', getErrorMessage(error));
    }
  }

  return (
    <View style={styles.reviewCard}>
      <View style={styles.reviewHeader}>
        <Text style={styles.author}>{review.authorName}</Text>
        <Stars rating={review.rating} />
      </View>
      {review.comment ? <Text style={styles.comment}>{review.comment}</Text> : null}
      {review.photos?.length ? (
        <View style={styles.photos}>
          {review.photos.map((url) => (
            <Image key={url} source={{ uri: url }} style={styles.photo} contentFit="cover" />
          ))}
        </View>
      ) : null}
      <Pressable onPress={handleReport} disabled={report.isPending}>
        <Text style={styles.report}>Report</Text>
      </Pressable>
    </View>
  );
}

export function ProductReviewsSection({
  productId,
  ratingAverage,
  reviewCount,
}: {
  productId: string;
  ratingAverage?: number | null;
  reviewCount?: number;
}) {
  const reviewsQuery = useProductReviews(productId);

  if (reviewsQuery.isLoading) {
    return (
      <View style={styles.section}>
        <Text style={type.title}>Customer reviews</Text>
        <ActivityIndicator color={colors.primary} style={{ marginTop: 12 }} />
      </View>
    );
  }

  const reviews = reviewsQuery.data ?? [];
  // Totals come from the server so hidden reviews and reviews beyond the first page are counted correctly.
  const average = ratingAverage ? ratingAverage.toFixed(1) : null;
  const total = reviewCount ?? reviews.length;

  return (
    <View style={styles.section}>
      <View style={styles.sectionHeader}>
        <Text style={type.title}>Customer reviews</Text>
        {average ? <Text style={type.caption}>{average} ★ · {total} {total === 1 ? 'review' : 'reviews'}</Text> : null}
      </View>

      {reviews.length === 0 ? (
        <Text style={type.caption}>No reviews yet. Be the first after your purchase.</Text>
      ) : (
        reviews.slice(0, 5).map((review) => <ReviewRow key={review.id} review={review} />)
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  section: { gap: 12 },
  sectionHeader: { gap: 4 },
  reviewCard: {
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: 12,
    padding: 12,
    gap: 6,
    backgroundColor: colors.surface,
  },
  reviewHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
  },
  author: { ...type.body, fontWeight: '600' },
  comment: { ...type.body, color: colors.muted },
  stars: { flexDirection: 'row', gap: 2 },
  photos: { flexDirection: 'row', gap: 6 },
  photo: { width: 64, height: 64, borderRadius: 8 },
  report: { ...type.caption, color: colors.muted },
});
