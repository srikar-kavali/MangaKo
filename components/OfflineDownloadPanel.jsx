import React, { useEffect, useMemo, useRef, useState } from 'react';
import { ActivityIndicator, Platform, Pressable, Text, TextInput, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { useRouter } from 'expo-router';
import { downloadAsuraChapters, listOfflineChapters } from '../services/offlineAsura';
import { selectOfflineChapters } from '../services/offlineSelection.mjs';

const C = { accent: '#7c6af5', text: '#eeedf0', muted: '#92909e', surface: '#17171f', border: '#33313f', green: '#34d399' };
const text = { color: C.text };
const option = (active) => ({
  borderWidth: 1, borderColor: active ? C.accent : C.border,
  backgroundColor: active ? 'rgba(124,106,245,0.23)' : C.surface,
  borderRadius: 9, paddingHorizontal: 13, paddingVertical: 10,
});

export default function OfflineDownloadPanel({ seriesId, title, chapters, lastRead }) {
  const router = useRouter();
  const available = useMemo(() => [...chapters].filter(ch => ch?.id != null).map(ch => ({ ...ch, number: Number(ch.number ?? ch.id) })), [chapters]);
  const [count, setCount] = useState(Math.min(10, Math.max(1, available.length)));
  const [mode, setMode] = useState('next');
  const [start, setStart] = useState('');
  const [end, setEnd] = useState('');
  const [busy, setBusy] = useState(false);
  const [progress, setProgress] = useState(null);
  const [message, setMessage] = useState('');
  const [stored, setStored] = useState(0);
  const [trackWidth, setTrackWidth] = useState(1);
  const minimum = Math.min(10, Math.max(1, available.length));
  const sliderPercent = available.length <= minimum ? 100 : (count - minimum) / (available.length - minimum) * 100;
  const cancelled = useRef(false);
  useEffect(() => { setCount(v => Math.min(available.length || 1, v)); }, [available.length]);
  useEffect(() => {
    if (Platform.OS !== 'web' && seriesId) {
      listOfflineChapters().then(items => setStored(items.filter(item => item.seriesId === seriesId).length)).catch(() => {});
    }
  }, [seriesId, busy]);
  const selected = useMemo(() => selectOfflineChapters(available, { mode, count, lastRead, start, end }), [available, mode, count, lastRead, start, end]);
  if (Platform.OS === 'web' || !seriesId || !available.length) return null;

  const setFromTouch = event => {
    if (mode === 'all') setMode('next');
    const x = event.nativeEvent.locationX;
    if (!Number.isFinite(x)) return;
    setCount(Math.max(minimum, Math.min(available.length, Math.round(minimum + (available.length - minimum) * Math.max(0, Math.min(1, x / trackWidth))))));
  };
  async function download() {
    if (busy || !selected.length) return;
    cancelled.current = false;
    setBusy(true); setMessage(''); setProgress(null);
    try {
      const result = await downloadAsuraChapters({ seriesId, title, chapters: selected, onProgress: setProgress, cancelled });
      setMessage(result.cancelled ? `Stopped. Saved ${result.savedCount} new chapters.` : `Saved ${result.savedCount} new chapters; ${result.skippedCount} already downloaded.`);
    } catch (error) {
      setMessage(`Download stopped: ${error.message || error}`);
    } finally { setBusy(false); }
  }

  return (
    <View style={{ backgroundColor: '#111118', borderColor: C.border, borderWidth: 1, borderRadius: 14, padding: 16, marginTop: 14, marginBottom: 16, gap: 13 }}>
      <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' }}>
        <Text style={{ ...text, fontSize: 17, fontWeight: '800' }}>Offline downloads</Text>
        <Pressable accessibilityRole="button" onPress={() => router.push('/tabs/downloads')}><Text style={{ color: C.accent, fontWeight: '700' }}>My downloads</Text></Pressable>
      </View>
      <Text style={{ color: C.muted, fontSize: 12 }}>{stored} saved on this device · Native app only</Text>
      <Text style={{ ...text, fontWeight: '700' }}>Quick options</Text>
      <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
        {[10, 25, 50].map(n => n <= available.length ? (
          <Pressable key={n} accessibilityRole="button" onPress={() => { setCount(n); setMode('next'); }} style={option(count === n && mode === 'next')}>
            <Text style={text}>{n}</Text>
          </Pressable>
        ) : null)}
        <Pressable accessibilityRole="button" onPress={() => { setCount(available.length); setMode('all'); }} style={option(mode === 'all')}>
          <Text style={text}>All</Text>
        </Pressable>
      </View>
      <View style={{ flexDirection: 'row', justifyContent: 'space-between' }}>
        <Text style={text}>Custom amount</Text>
        <Text style={{ ...text, fontWeight: '800' }}>{count} chapters</Text>
      </View>
      <View onLayout={e => setTrackWidth(Math.max(1, e.nativeEvent.layout.width))} onStartShouldSetResponder={() => !busy} onMoveShouldSetResponder={() => !busy} onResponderGrant={setFromTouch} onResponderMove={setFromTouch}
        accessibilityRole="adjustable" accessibilityLabel="Download count" accessibilityValue={{ min: minimum, max: available.length, now: count }}
        style={{ paddingVertical: 14, justifyContent: 'center' }}>
        <View style={{ height: 5, borderRadius: 4, backgroundColor: C.border }}>
          <View style={{ height: 5, borderRadius: 4, backgroundColor: C.accent, width: `${sliderPercent}%` }} />
        </View>
        <View style={{ width: 18, height: 18, borderRadius: 9, backgroundColor: C.accent, position: 'absolute', top: 7, left: `${sliderPercent}%`, marginLeft: -9 }} />
      </View>
      <View style={{ flexDirection: 'row', justifyContent: 'space-between' }}><Text style={{ color: C.muted }}>{minimum}</Text><Text style={{ color: C.muted }}>All {available.length}</Text></View>
      <Text style={{ ...text, fontWeight: '700' }}>Chapters to save</Text>
      <View style={{ flexDirection: 'row', gap: 7, flexWrap: 'wrap' }}>
        {[['next', 'Next unread'], ['latest', 'Latest'], ['range', 'Chapter range']].map(([id, label]) => (
          <Pressable key={id} accessibilityRole="button" onPress={() => setMode(id)} style={option(mode === id)}><Text style={{ ...text, fontSize: 12 }}>{label}</Text></Pressable>
        ))}
      </View>
      {mode === 'range' && <View style={{ flexDirection: 'row', gap: 10, alignItems: 'center' }}>
        <TextInput accessibilityLabel="First chapter number" keyboardType="decimal-pad" placeholder="From" placeholderTextColor={C.muted} value={start} onChangeText={setStart} style={{ flex: 1, color: C.text, backgroundColor: C.surface, borderRadius: 8, padding: 11, borderWidth: 1, borderColor: C.border }} />
        <Text style={text}>to</Text>
        <TextInput accessibilityLabel="Last chapter number" keyboardType="decimal-pad" placeholder="To" placeholderTextColor={C.muted} value={end} onChangeText={setEnd} style={{ flex: 1, color: C.text, backgroundColor: C.surface, borderRadius: 8, padding: 11, borderWidth: 1, borderColor: C.border }} />
      </View>}
      <Text style={{ color: C.muted, fontSize: 12 }}>{selected.length} chapter{selected.length === 1 ? '' : 's'} selected. Previously downloaded chapters are skipped.</Text>
      {progress && <Text style={{ color: C.green, fontSize: 12 }}>Chapter {progress.chapterId || ''}: {progress.completed} / {progress.total} processed {progress.page ? `· page ${progress.page}/${progress.pages}` : ''}</Text>}
      {!!message && <Text selectable style={{ color: message.startsWith('Download stopped:') ? '#fbbf24' : C.green, fontSize: 12 }}>{message}</Text>}
      <Pressable accessibilityRole="button" disabled={busy || !selected.length} onPress={download} style={{ backgroundColor: busy || !selected.length ? C.border : C.accent, borderRadius: 9, paddingVertical: 13, alignItems: 'center', flexDirection: 'row', justifyContent: 'center', gap: 8 }}>
        {busy ? <ActivityIndicator color="#fff" size="small" /> : <Ionicons name="download-outline" color="#fff" size={19} />}
        <Text style={{ color: '#fff', fontWeight: '800' }}>{busy ? 'Downloading…' : `Download ${selected.length} chapters`}</Text>
      </Pressable>
      {busy && <Pressable accessibilityRole="button" onPress={() => { cancelled.current = true; setMessage('Stopping after current image…'); }} style={{ alignItems: 'center', padding: 8 }}><Text style={{ color: '#fbbf24' }}>Stop downloading</Text></Pressable>}
      <Text style={{ color: C.muted, fontSize: 11 }}>Keep MangaKo open while downloading. Offline chapters stay in app storage until deleted or the app is uninstalled.</Text>
    </View>
  );
}
