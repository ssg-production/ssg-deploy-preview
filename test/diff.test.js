/**
 * Tests for src/diff.js — metric deltas & percents, jsGrowth threshold logic,
 * and the added/removed/grown asset lists.
 */

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

import { measure } from '../src/measure.js';
import { diff, DEFAULT_JS_GROWTH_THRESHOLD_BYTES } from '../src/diff.js';

const __dirname = dirname(fileURLToPath(import.meta.url));
const base = measure(join(__dirname, 'fixtures', 'base'), { buildTimeSeconds: 10 });
const head = measure(join(__dirname, 'fixtures', 'head'), { buildTimeSeconds: 13 });

test('diff computes metric deltas and percents', () => {
  const d = diff(base, head);
  assert.equal(d.hasBaseline, true);
  assert.equal(d.totalBytes.base, base.totalBytes);
  assert.equal(d.totalBytes.head, head.totalBytes);
  assert.equal(d.totalBytes.delta, head.totalBytes - base.totalBytes);
  assert.ok(d.totalBytes.delta > 0);
  assert.ok(typeof d.totalBytes.percent === 'number' && d.totalBytes.percent > 0);
});

test('diff includes build-time metric when both reports have it', () => {
  const d = diff(base, head);
  assert.ok(d.buildTime);
  assert.equal(d.buildTime.base, 10);
  assert.equal(d.buildTime.head, 13);
  assert.equal(d.buildTime.delta, 3);
});

test('diff omits build-time when a report lacks it', () => {
  const noTime = measure(join(__dirname, 'fixtures', 'head'));
  const d = diff(base, noTime);
  assert.equal(d.buildTime, undefined);
});

test('diff reports js growth and threshold breach', () => {
  const d = diff(base, head, { jsGrowthThresholdBytes: 100 });
  assert.equal(d.jsGrowthBytes, head.byType.js.bytes - base.byType.js.bytes);
  assert.ok(d.jsGrowthBytes > 100);
  assert.equal(d.jsGrowthExceeded, true);
});

test('diff does not flag js growth under the threshold', () => {
  const d = diff(base, head, { jsGrowthThresholdBytes: 10 * 1024 * 1024 });
  assert.equal(d.jsGrowthExceeded, false);
});

test('diff uses the default js-growth threshold when unset', () => {
  const d = diff(base, head);
  assert.equal(d.jsGrowthThresholdBytes, DEFAULT_JS_GROWTH_THRESHOLD_BYTES);
});

test('diff lists added assets (about.html only in head)', () => {
  const d = diff(base, head);
  const added = d.added.map((a) => a.path);
  assert.ok(added.includes('about.html'));
});

test('diff lists grown assets (app.js grew)', () => {
  const d = diff(base, head);
  const grown = d.grown.map((a) => a.path);
  assert.ok(grown.includes('app.js'));
  const appjs = d.grown.find((a) => a.path === 'app.js');
  assert.ok(appjs && appjs.delta > 0 && appjs.head > appjs.base);
});

test('diff reports removed assets when head drops a file', () => {
  // Reverse the comparison: base has about.html, head does not.
  const d = diff(head, base);
  const removed = d.removed.map((a) => a.path);
  assert.ok(removed.includes('about.html'));
});

test('diff without a baseline flags hasBaseline false', () => {
  const d = diff(null, head);
  assert.equal(d.hasBaseline, false);
  assert.equal(d.totalBytes.base, 0);
  assert.equal(d.totalBytes.head, head.totalBytes);
  assert.deepEqual(d.added, []);
  assert.equal(d.jsGrowthExceeded, false);
});

test('diff throws without a head report', () => {
  assert.throws(() => diff(base, /** @type {any} */ (null)), /head report/i);
});
