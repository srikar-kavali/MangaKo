// Pure selection logic shared by native UI and Node regression tests.
export const quickDownloadCounts = (total) =>
  [10, 25, 50, total].map(n => Math.min(n, total)).filter((n, i, a) => n > 0 && a.indexOf(n) === i);

export function selectOfflineChapters(chapters, { mode = 'next', count = 10, lastRead = null, start = '', end = '' } = {}) {
  const sorted = [...chapters]
    .filter(ch => ch?.id != null && Number.isFinite(Number(ch.number ?? ch.id)))
    .sort((a, b) => Number(a.number ?? a.id) - Number(b.number ?? b.id));
  if (mode === 'all') return sorted;
  if (mode === 'range') {
    const lo = Number(start), hi = Number(end);
    if (String(start).trim() === '' || String(end).trim() === '' || !Number.isFinite(lo) || !Number.isFinite(hi) || lo > hi) return [];
    return sorted.filter(ch => Number(ch.number ?? ch.id) >= lo && Number(ch.number ?? ch.id) <= hi);
  }
  const size = Math.min(sorted.length, Math.max(1, Math.floor(Number(count) || 1)));
  if (mode === 'latest') return sorted.slice(-size);
  const pos = sorted.findIndex(ch => String(ch.id) === String(lastRead));
  return pos >= 0 ? sorted.slice(pos + 1, pos + 1 + size) : sorted.slice(0, size);
}
