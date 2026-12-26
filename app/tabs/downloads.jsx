import React, { useCallback, useState } from 'react';
import { ActivityIndicator, Alert, FlatList, Platform, Pressable, SafeAreaView, StyleSheet, Text, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { useFocusEffect, useRouter } from 'expo-router';
import { deleteOfflineChapter, listOfflineChapters } from '../../services/offlineAsura';

const C = { bg: '#0c0c10', card: '#17171f', border: '#30303a', text: '#eeedf0', muted: '#94929e', accent: '#9d8fff' };
export default function Downloads() {
  const router = useRouter();
  const [items, setItems] = useState([]);
  const [loading, setLoading] = useState(true);
  const load = useCallback(async () => {
    if (Platform.OS === 'web') { setLoading(false); return; }
    try { setItems(await listOfflineChapters()); }
    catch (error) { Alert.alert('Downloads unavailable', error.message); }
    finally { setLoading(false); }
  }, []);
  useFocusEffect(useCallback(() => { load(); }, [load]));

  const remove = item => Alert.alert('Delete downloaded chapter?', `${item.title} · Chapter ${item.chapterId}\nThe chapter will be available to read online.`, [
    { text: 'Cancel', style: 'cancel' },
    { text: 'Delete', style: 'destructive', onPress: async () => {
      try { await deleteOfflineChapter(item.seriesId, item.chapterId); await load(); }
      catch (error) { Alert.alert('Delete failed', error.message); }
    } },
  ]);
  const totalBytes = items.reduce((sum, item) => sum + (item.bytes || 0), 0);
  return <SafeAreaView style={S.screen}>
    <View style={S.head}>
      <Text style={S.title}>Downloads</Text>
      <Text style={S.subtitle}>{items.length} offline chapters · {(totalBytes / 1048576).toFixed(1)} MB</Text>
    </View>
    {Platform.OS === 'web' ? <Text style={S.empty}>Offline downloads are available in the native Expo app.</Text> :
      loading ? <ActivityIndicator size="large" color={C.accent} style={{ marginTop: 50 }} /> :
      <FlatList data={items} keyExtractor={item => item.seriesId + ':' + item.chapterId}
        contentContainerStyle={{ padding: 16, paddingBottom: 48, gap: 10 }}
        ListEmptyComponent={<View style={{ alignItems: 'center', paddingTop: 80, gap: 10 }}><Ionicons name="download-outline" color={C.muted} size={40} /><Text style={S.empty}>No downloaded chapters yet. Open an Asura title to save chapters.</Text></View>}
        renderItem={({ item }) => <View style={S.row}>
          <Pressable style={{ flex: 1, gap: 5 }} accessibilityRole="button"
            onPress={() => router.push(`/ReadChapter?source=asura&seriesId=${encodeURIComponent(item.seriesId)}&chapterId=${encodeURIComponent(item.chapterId)}`)}>
            <Text numberOfLines={2} style={S.itemTitle}>{item.title}</Text>
            <Text style={S.itemSub}>Chapter {item.chapterId} · {item.pageCount} pages · {((item.bytes || 0) / 1048576).toFixed(1)} MB</Text>
          </Pressable>
          <Pressable accessibilityRole="button" accessibilityLabel={`Delete chapter ${item.chapterId} download`} onPress={() => remove(item)} style={{ padding: 12 }}>
            <Ionicons name="trash-outline" size={20} color="#f87171" />
          </Pressable>
        </View>} />}
  </SafeAreaView>;
}
const S = StyleSheet.create({
  screen: { flex: 1, backgroundColor: C.bg },
  head: { padding: 20, borderBottomWidth: 1, borderColor: C.border, gap: 5 },
  title: { color: C.text, fontSize: 28, fontWeight: '800' },
  subtitle: { color: C.muted, fontSize: 13 },
  row: { backgroundColor: C.card, borderWidth: 1, borderColor: C.border, padding: 14, borderRadius: 12, flexDirection: 'row', alignItems: 'center', gap: 12 },
  itemTitle: { color: C.text, fontSize: 15, fontWeight: '700' },
  itemSub: { color: C.muted, fontSize: 12 },
  empty: { color: C.muted, textAlign: 'center', lineHeight: 20 },
});
