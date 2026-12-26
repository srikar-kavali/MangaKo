import AsyncStorage from '@react-native-async-storage/async-storage';
import { Directory, File, Paths } from 'expo-file-system';
import { Platform } from 'react-native';

const INDEX_KEY = 'mangako:offline:asura:v1';
const BACKEND = (process.env.EXPO_PUBLIC_CHAPTERS_API || '').replace(/\/+$/, '');

function nativeOnly() {
  if (Platform.OS === 'web') throw new Error('Offline downloads require the native MangaKo app.');
}
function validId(id) {
  const str = String(id || '');
  if (!/^[a-z0-9][a-z0-9._-]{0,180}$/i.test(str)) throw new Error('Invalid series/chapter ID');
  return str;
}
function root() { return new Directory(Paths.document, 'mangako-offline-v1'); }
function seriesDirectory(seriesId) { return new Directory(root(), validId(seriesId)); }
function chapterDirectory(seriesId, chapterId) {
  return new Directory(seriesDirectory(seriesId), validId(chapterId));
}
async function readIndex() {
  nativeOnly();
  try {
    const parsed = JSON.parse(await AsyncStorage.getItem(INDEX_KEY) || '{}');
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : {};
  } catch { return {}; }
}
async function writeIndex(index) { await AsyncStorage.setItem(INDEX_KEY, JSON.stringify(index)); }
function entryKey(seriesId, chapterId) { return validId(seriesId) + ':' + validId(chapterId); }

export async function getOfflineChapter(seriesId, chapterId) {
  if (Platform.OS === 'web' || !seriesId || !chapterId) return null;
  const dir = chapterDirectory(seriesId, chapterId);
  const manifest = new File(dir, 'manifest.json');
  if (!manifest.exists) return null;
  try {
    const info = JSON.parse(await manifest.text());
    if (!Array.isArray(info.pages) || !info.pages.length || info.pages.length > 1000) return null;
    const pages = info.pages.map(name => {
      if (!/^\d{4}\.jpg$/.test(name)) throw new Error('Bad stored filename');
      const f = new File(dir, name);
      if (!f.exists || f.size < 1) throw new Error('Missing offline page');
      return f.uri;
    });
    return { ...info, pages };
  } catch { return null; }
}

export async function listOfflineChapters() {
  if (Platform.OS === 'web') return [];
  const index = await readIndex();
  const found = [];
  for (const item of Object.values(index)) {
    if (!item?.seriesId || !item?.chapterId) continue;
    const saved = await getOfflineChapter(item.seriesId, item.chapterId);
    if (saved) found.push({ ...item, pageCount: saved.pages.length });
  }
  return found.sort((a, b) => (b.downloadedAt || 0) - (a.downloadedAt || 0));
}

export async function deleteOfflineChapter(seriesId, chapterId) {
  nativeOnly();
  const dir = chapterDirectory(seriesId, chapterId);
  if (dir.exists) dir.delete();
  const index = await readIndex();
  delete index[entryKey(seriesId, chapterId)];
  await writeIndex(index);
}

export async function downloadAsuraChapters({ seriesId, title, chapters, onProgress, cancelled }) {
  nativeOnly();
  validId(seriesId);
  if (!BACKEND) throw new Error('EXPO_PUBLIC_CHAPTERS_API is not configured');
  if (!Array.isArray(chapters) || !chapters.length) throw new Error('Select at least one chapter');
  const rootDir = root();
  rootDir.create({ idempotent: true, intermediates: true });
  const seriesDir = seriesDirectory(seriesId);
  seriesDir.create({ idempotent: true, intermediates: true });
  let savedCount = 0, skippedCount = 0;
  for (let i = 0; i < chapters.length; i++) {
    if (cancelled?.current) break;
    const chapterId = validId(chapters[i].id);
    onProgress?.({ completed: i, total: chapters.length, chapterId, savedCount, skippedCount });
    if (await getOfflineChapter(seriesId, chapterId)) {
      skippedCount++;
      continue;
    }
    const response = await fetch(`${BACKEND}/api/asura-chapters?seriesId=${encodeURIComponent(seriesId)}&chapterId=${encodeURIComponent(chapterId)}`);
    if (!response.ok) throw new Error(`Chapter ${chapterId}: HTTP ${response.status}`);
    const payload = await response.json();
    const urls = payload.pages;
    if (!Array.isArray(urls) || !urls.length || urls.length > 1000) throw new Error(`Chapter ${chapterId}: invalid pages`);
    const dir = chapterDirectory(seriesId, chapterId);
    if (dir.exists) dir.delete(); // clean incomplete prior attempt, never a finished chapter
    dir.create({ idempotent: true, intermediates: true });
    try {
      const workerBase = (process.env.EXPO_PUBLIC_IMAGE_PROXY_URL || '').replace(/\/+$/, '');
      const proxyBase = workerBase || BACKEND;
      const filenames = [];
      let bytes = 0;
      for (let j = 0; j < urls.length; j++) {
        if (cancelled?.current) throw new Error('Download cancelled');
        if (typeof urls[j] !== 'string' || !/^https:\/\//i.test(urls[j])) throw new Error('Invalid image URL');
        const proxyUrl = `${proxyBase}${workerBase && workerBase.includes('workers.dev') ? '' : '/api/image_proxy'}?url=${encodeURIComponent(urls[j])}`;
        const name = String(j + 1).padStart(4, '0') + '.jpg';
        const saved = await File.downloadFileAsync(proxyUrl, new File(dir, name));
        if (!saved.exists || saved.size < 1) throw new Error(`Chapter ${chapterId}: page ${j + 1} was empty`);
        if (saved.type && !saved.type.startsWith('image/') && saved.type !== 'application/octet-stream')
          throw new Error(`Chapter ${chapterId}: unexpected page content type`);
        filenames.push(name);
        bytes += saved.size;
        onProgress?.({ completed: i, total: chapters.length, chapterId, page: j + 1, pages: urls.length, savedCount, skippedCount });
      }
      const downloadedAt = Date.now();
      const metadata = { seriesId, chapterId, title: title || seriesId, pages: filenames, bytes, downloadedAt };
      const manifest = new File(dir, 'manifest.json');
      manifest.create({ overwrite: true });
      manifest.write(JSON.stringify(metadata));
      const index = await readIndex();
      index[entryKey(seriesId, chapterId)] = { seriesId, chapterId, title: metadata.title, bytes, downloadedAt };
      await writeIndex(index);
      savedCount++;
    } catch (error) {
      if (dir.exists) dir.delete();
      if (cancelled?.current) break;
      throw error;
    }
  }
  onProgress?.({ completed: savedCount + skippedCount, total: chapters.length, savedCount, skippedCount, done: true });
  return { savedCount, skippedCount, cancelled: Boolean(cancelled?.current) };
}
