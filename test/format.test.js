/**
 * Tests for src/format.js — humanization helpers, table construction, the
 * sticky marker, the footer link, and the rendered comment (including the
 * no-baseline path).
 */

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

import { measure } from '../src/measure.js';
import { diff } from '../src/diff.js';
import {
  humanizeBytes,
  humanizeDuration,
  formatByteDelta,
  formatPercent,
  markdownTable,
  renderComment,
  COMMENT_MARKER,
} from '../src/format.js';

const __dirname = dirname(fileURLToPath(import.meta.url));
const base = measure(join(__dirname, 'fixtures', 'base'), { buildTimeSeconds: 10 });
const head = measure(join(__dirname, 'fixtures', 'head'), { buildTimeSeconds: 13 });

test('humanizeBytes formats across units', () => {
  assert.equal(humanizeBytes(0), '0 B');
  assert.equal(humanizeBytes(512), '512 B');
  assert.equal(humanizeBytes(1024), '1.00 KB');
  assert.equal(humanizeBytes(1536), '1.50 KB');
  assert.equal(humanizeBytes(1024 * 1024), '1.00 MB');
  assert.equal(humanizeBytes(-2048), '-2.00 KB');
});

test('humanizeDuration formats ms/s/m', () => {
  assert.equal(humanizeDuration(0.25), '250 ms');
  assert.equal(humanizeDuration(3), '3.00 s');
  assert.equal(humanizeDuration(42), '42.0 s');
  assert.equal(humanizeDuration(90), '1m 30s');
});

test('formatByteDelta and formatPercent show direction', () => {
  assert.equal(formatByteDelta(0), '= 0 B');
  assert.ok(formatByteDelta(2048).startsWith('▲ +'));
  assert.ok(formatByteDelta(-2048).startsWith('▼ -'));
  assert.equal(formatPercent(null), '—');
  assert.equal(formatPercent(0), '0%');
  assert.equal(formatPercent(3.14), '+3.1%');
  assert.equal(formatPercent(-2), '-2.0%');
});

test('markdownTable renders a header, separator and rows', () => {
  const t = markdownTable(['A', 'B'], [[1, 2], ['x', 'y']]);
  const lines = t.split('\n');
  assert.equal(lines[0], '| A | B |');
  assert.equal(lines[1], '| --- | --- |');
  assert.equal(lines[2], '| 1 | 2 |');
  assert.equal(lines[3], '| x | y |');
});

test('renderComment contains the sticky marker at the top', () => {
  const md = renderComment(diff(base, head));
  assert.ok(md.startsWith(COMMENT_MARKER));
});

test('renderComment includes the ssg-production footer link', () => {
  const md = renderComment(diff(base, head));
  assert.ok(md.includes('deploy tips by'));
  assert.ok(
    md.includes(
      'https://www.ssg-production.com/production-ready-deployment-cicd-workflows/',
    ),
  );
});

test('renderComment includes metric and per-type table headers', () => {
  const md = renderComment(diff(base, head));
  assert.ok(md.includes('| Metric | Base | Head | Δ | % |'));
  assert.ok(md.includes('| Type | Base | Head | Δ | % |'));
  assert.ok(md.includes('Total size'));
  assert.ok(md.includes('Build time'));
});

test('renderComment surfaces a JS growth warning when exceeded', () => {
  const md = renderComment(diff(base, head, { jsGrowthThresholdBytes: 100 }));
  assert.ok(md.includes('JavaScript grew by'));
});

test('renderComment includes a preview URL when supplied', () => {
  const md = renderComment(diff(base, head), { previewUrl: 'https://preview.example.com' });
  assert.ok(md.includes('https://preview.example.com'));
  assert.ok(md.includes('Preview'));
});

test('renderComment handles the no-baseline path', () => {
  const md = renderComment(diff(null, head));
  assert.ok(md.startsWith(COMMENT_MARKER));
  assert.ok(md.includes('No baseline'));
  assert.ok(md.includes('deploy tips by'));
  // Still shows absolute sizes.
  assert.ok(md.includes('Total size'));
});
