import { test } from 'node:test';
import assert from 'node:assert/strict';
import { findHashtags, normalizeHashtagTerm } from './hashtags.js';

const catalog = [
  { id: '#fyp', name: '#fyp', channelCount: 2000 },
  { id: '#yogaflow', name: '#yogaflow', channelCount: 900 },
  { id: '#yoga', name: '#yoga', channelCount: 300 },
  { id: '#YogaTeacher', name: '#YogaTeacher', channelCount: 1200 },
];

test('normalises #, case and spaces', () => {
  assert.equal(normalizeHashtagTerm('#Yoga Flow'), 'yogaflow');
});

test('substring matches, exact match first, then most-used', () => {
  const r = findHashtags(catalog, ['yoga'], 10);
  assert.deepEqual(r.yoga.map((x) => x.hashtag), ['yoga', 'yogateacher', 'yogaflow']);
  assert.equal(r.yoga[1].creators, 1200);
});

test('multi-word terms match the one-word tag; limit applies', () => {
  const r = findHashtags(catalog, ['Yoga Flow', 'yoga'], 1);
  assert.deepEqual(r['Yoga Flow'], [{ hashtag: 'yogaflow', creators: 900 }]);
  assert.equal(r.yoga.length, 1);
});

test('no match gives an empty list; empty terms are skipped', () => {
  const r = findHashtags(catalog, ['zzz', '#'], 5);
  assert.deepEqual(r, { zzz: [] });
});
