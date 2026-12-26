import test from 'node:test';
import assert from 'node:assert/strict';
import { quickDownloadCounts, selectOfflineChapters } from '../services/offlineSelection.mjs';

const chapters = Array.from({ length: 124 }, (_, i) => ({ id: String(i + 1), number: i + 1 }));

test('quick counts include 10/25/50/All and clamp to available chapters', () => {
  assert.deepEqual(quickDownloadCounts(124), [10, 25, 50, 124]);
  assert.deepEqual(quickDownloadCounts(7), [7]);
});

test('next unread starts immediately after last read', () => {
  assert.deepEqual(selectOfflineChapters(chapters, { mode: 'next', count: 10, lastRead: '20' }).map(x => x.id),
    Array.from({ length: 10 }, (_, i) => String(i + 21)));
});

test('latest takes newest chapter count', () => {
  assert.deepEqual(selectOfflineChapters(chapters, { mode: 'latest', count: 3 }).map(x => x.id), ['122', '123', '124']);
});

test('custom range includes both endpoints and retains fractional chapters', () => {
  const withFraction = [{ id: '5', number: 5 }, { id: '5.5', number: 5.5 }, { id: '6', number: 6 }];
  assert.deepEqual(selectOfflineChapters(withFraction, { mode: 'range', start: '5', end: '5.5' }).map(x => x.id), ['5', '5.5']);
});

test('invalid range returns no chapters and never accidentally downloads all', () => {
  assert.deepEqual(selectOfflineChapters(chapters, { mode: 'range', start: '30', end: '10' }), []);
  assert.deepEqual(selectOfflineChapters(chapters, { mode: 'range', start: '', end: '' }), []);
});

test('All ignores reading position and selects complete series', () => {
  assert.equal(selectOfflineChapters(chapters, { mode: 'all', count: 124, lastRead: '120' }).length, 124);
});
