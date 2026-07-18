/**
 * Tests for src/measure.js — categorization, gzip estimation, totals and the
 * largest-assets list, exercised against the on-disk fixtures.
 */

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

import { measure, categorize } from '../src/measure.js';

const __dirname = dirname(fileURLToPath(import.meta.url));
const baseDir = join(__dirname, 'fixtures', 'base');
const headDir = join(__dirname, 'fixtures', 'head');

test('categorize maps extensions to the right buckets', () => {
  assert.equal(categorize('index.html'), 'html');
  assert.equal(categorize('a/b/style.css'), 'css');
  assert.equal(categorize('app.js'), 'js');
  assert.equal(categorize('app.mjs'), 'js');
  assert.equal(categorize('logo.svg'), 'image');
  assert.equal(categorize('photo.PNG'), 'image');
  assert.equal(categorize('font.woff2'), 'font');
  assert.equal(categorize('data.json'), 'other');
  assert.equal(categorize('noext'), 'other');
});

test('measure counts files and totals bytes', () => {
  const r = measure(baseDir);
  assert.equal(r.fileCount, 4); // html, css, js, svg
  assert.ok(r.totalBytes > 0);
  // Sum of per-type bytes equals the total.
  const sum = Object.values(r.byType).reduce((a, b) => a + b.bytes, 0);
  assert.equal(sum, r.totalBytes);
});

test('measure categorizes fixtures correctly', () => {
  const r = measure(baseDir);
  assert.equal(r.byType.html.count, 1);
  assert.equal(r.byType.css.count, 1);
  assert.equal(r.byType.js.count, 1);
  assert.equal(r.byType.image.count, 1); // the .svg
  assert.equal(r.byType.font.count, 0);
});

test('measure gzips text assets (gzipBytes differs from totalBytes)', () => {
  const r = measure(baseDir);
  assert.ok(r.gzipBytes > 0);
  // With compressible HTML/CSS/JS present, the gzip estimate should not equal
  // the raw total.
  assert.notEqual(r.gzipBytes, r.totalBytes);
});

test('measure largest is sorted descending and capped at 10', () => {
  const r = measure(headDir);
  assert.ok(r.largest.length <= 10);
  for (let i = 1; i < r.largest.length; i += 1) {
    assert.ok(r.largest[i - 1].bytes >= r.largest[i].bytes);
  }
  // The enlarged app.js should be the largest asset in head.
  assert.equal(r.largest[0].path, 'app.js');
});

test('measure records optional build time', () => {
  const r = measure(baseDir, { buildTimeSeconds: 12.5 });
  assert.equal(r.buildTimeSeconds, 12.5);
  const r2 = measure(baseDir);
  assert.equal(r2.buildTimeSeconds, undefined);
});

test('measure throws a clear error on a missing directory', () => {
  assert.throws(() => measure(join(__dirname, 'does-not-exist')), /no such file/i);
});

test('head fixture is larger in JS than base and adds a file', () => {
  const base = measure(baseDir);
  const head = measure(headDir);
  assert.ok(head.byType.js.bytes > base.byType.js.bytes);
  assert.equal(head.fileCount, base.fileCount + 1);
});
