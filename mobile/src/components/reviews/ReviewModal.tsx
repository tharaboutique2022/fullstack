import { useEffect, useState } from 'react';
import { ActivityIndicator, Modal, Pressable, StyleSheet, Text, TextInput, View } from 'react-native';
import { Image } from 'expo-image';
import * as ImagePicker from 'expo-image-picker';
import { REVIEW_MAX_PHOTOS } from '@ecomm/shared';
import { mediaApi } from '@/api/reviews';
import { getErrorMessage } from '@/lib/apiClient';
import { Ionicons } from '@expo/vector-icons';
import { colors, type } from '@/theme/styles';

interface ReviewModalProps {
  visible: boolean;
  title: string;
  onClose: () => void;
  onSubmit: (rating: number, comment: string, photoUrls: string[]) => void;
  initial?: { rating: number; comment: string | null; photos?: string[] } | null;
  onDelete?: () => void;
  busy?: boolean;
  error?: string | null;
}

export function ReviewModal({
  visible,
  title,
  onClose,
  onSubmit,
  initial,
  onDelete,
  busy = false,
  error,
}: ReviewModalProps) {
  const [rating, setRating] = useState(0);
  const [comment, setComment] = useState('');
  const [photos, setPhotos] = useState<string[]>([]);
  const [uploading, setUploading] = useState(false);
  const [photoError, setPhotoError] = useState<string | null>(null);

  useEffect(() => {
    if (visible) {
      setRating(initial?.rating ?? 0);
      setComment(initial?.comment ?? '');
      setPhotos(initial?.photos ?? []);
      setPhotoError(null);
    }
  }, [visible, initial?.rating, initial?.comment, initial?.photos]);

  // Permission is requested only here, when the user taps "Add photo".
  async function handleAddPhoto() {
    setPhotoError(null);
    try {
      const permission = await ImagePicker.requestMediaLibraryPermissionsAsync();
      if (!permission.granted) {
        setPhotoError('Allow photo access in Settings to add photos.');
        return;
      }
      const result = await ImagePicker.launchImageLibraryAsync({
        mediaTypes: ['images'],
        allowsMultipleSelection: true,
        selectionLimit: REVIEW_MAX_PHOTOS - photos.length,
        quality: 0.8,
      });
      if (result.canceled) return;
      setUploading(true);
      const added: string[] = [];
      for (const asset of result.assets.slice(0, REVIEW_MAX_PHOTOS - photos.length)) {
        added.push((await mediaApi.uploadReviewPhoto(asset)).url);
      }
      setPhotos((current) => [...current, ...added].slice(0, REVIEW_MAX_PHOTOS));
    } catch (e) {
      setPhotoError(getErrorMessage(e));
    } finally {
      setUploading(false);
    }
  }

  function handleClose() {
    setRating(0);
    setComment('');
    setPhotos([]);
    onClose();
  }

  function handleSubmit() {
    if (rating < 1) return;
    onSubmit(rating, comment.trim(), photos);
  }

  return (
    <Modal visible={visible} transparent animationType="fade" onRequestClose={handleClose}>
      <Pressable style={styles.overlay} onPress={handleClose}>
        <Pressable style={styles.card} onPress={(event) => event.stopPropagation()}>
          <Text style={type.h3}>{title}</Text>
          <Text style={styles.description}>Share your experience with a rating and optional comment.</Text>

          <View style={styles.stars}>
            {[1, 2, 3, 4, 5].map((value) => (
              <Pressable key={value} onPress={() => setRating(value)} style={styles.starBtn}>
                <Ionicons
                  name={value <= rating ? 'star' : 'star-outline'}
                  size={28}
                  color={value <= rating ? colors.primary : colors.mutedLight}
                />
              </Pressable>
            ))}
          </View>

          <TextInput
            value={comment}
            onChangeText={setComment}
            placeholder="Write your review (optional)"
            placeholderTextColor={colors.mutedLight}
            multiline
            numberOfLines={4}
            style={styles.input}
            textAlignVertical="top"
          />

          <View style={styles.photoRow}>
            {photos.map((url) => (
              <View key={url}>
                <Image source={{ uri: url }} style={styles.thumb} contentFit="cover" />
                <Pressable onPress={() => setPhotos((c) => c.filter((u) => u !== url))} style={styles.removeBtn} hitSlop={8}>
                  <Ionicons name="close-circle" size={20} color={colors.danger} />
                </Pressable>
              </View>
            ))}
            {uploading ? (
              <View style={[styles.thumb, styles.thumbBusy]}>
                <ActivityIndicator color={colors.primary} />
              </View>
            ) : null}
            {photos.length < REVIEW_MAX_PHOTOS && !uploading ? (
              <Pressable onPress={handleAddPhoto} style={[styles.thumb, styles.thumbBusy]}>
                <Ionicons name="camera-outline" size={22} color={colors.primary} />
                <Text style={styles.addText}>Add photo</Text>
              </Pressable>
            ) : null}
          </View>
          {photoError ? <Text style={styles.error}>{photoError}</Text> : null}

          {error ? <Text style={styles.error}>{error}</Text> : null}

          {onDelete ? (
            <Pressable onPress={onDelete} disabled={busy}>
              <Text style={styles.error}>Delete my review</Text>
            </Pressable>
          ) : null}

          <View style={styles.actions}>
            <Pressable onPress={handleClose} style={[styles.btn, styles.secondaryBtn]}>
              <Text style={styles.secondaryText}>Cancel</Text>
            </Pressable>
            <Pressable
              onPress={handleSubmit}
              disabled={rating < 1 || busy || uploading}
              style={[styles.btn, styles.primaryBtn, (rating < 1 || busy || uploading) && styles.disabled]}
            >
              <Text style={styles.primaryText}>{busy ? 'Saving…' : initial ? 'Save changes' : 'Submit review'}</Text>
            </Pressable>
          </View>
        </Pressable>
      </Pressable>
    </Modal>
  );
}

const styles = StyleSheet.create({
  overlay: {
    flex: 1,
    backgroundColor: 'rgba(15, 23, 42, 0.45)',
    justifyContent: 'center',
    padding: 20,
  },
  card: {
    borderRadius: 16,
    backgroundColor: colors.surface,
    padding: 20,
    gap: 12,
    borderWidth: 1,
    borderColor: colors.border,
  },
  description: { ...type.caption },
  stars: { flexDirection: 'row', justifyContent: 'center', gap: 8, paddingVertical: 4 },
  starBtn: { padding: 4 },
  input: {
    minHeight: 96,
    borderRadius: 12,
    borderWidth: 1,
    borderColor: colors.border,
    padding: 12,
    fontSize: 14,
    color: colors.secondary,
    backgroundColor: colors.surface,
  },
  error: { ...type.caption, color: colors.danger },
  photoRow: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  thumb: { width: 64, height: 64, borderRadius: 8 },
  thumbBusy: { borderWidth: 1, borderColor: colors.border, alignItems: 'center', justifyContent: 'center' },
  removeBtn: { position: 'absolute', top: -6, right: -6, backgroundColor: colors.surface, borderRadius: 10 },
  addText: { fontSize: 10, color: colors.primary },
  actions: { flexDirection: 'row', gap: 10, marginTop: 4 },
  btn: {
    flex: 1,
    height: 44,
    borderRadius: 12,
    alignItems: 'center',
    justifyContent: 'center',
  },
  secondaryBtn: { borderWidth: 1, borderColor: colors.border },
  primaryBtn: { backgroundColor: colors.primary },
  disabled: { opacity: 0.5 },
  secondaryText: { fontWeight: '600', color: colors.secondary },
  primaryText: { fontWeight: '600', color: colors.white },
});
