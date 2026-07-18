/**
 * Tests for bin/ssg-deploy-preview.js — happy paths for `measure` and `diff`
 * plus a usage error, driven through a real child process so exit codes and
 * stdout/stderr are exercised end to end.
 */

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import { mkdtempSync, writeFileSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';

const __dirname = dirname(fileURLToPath(import.meta.url));
const cli = join(__dirname, '..', 'bin', 'ssg-deploy-preview.js');
const baseDir = join(__dirname, 'fixtures', 'base');
const headDir = join(__dirname, 'fixtures', 'head');

/**
 * Run the CLI, returning { status, stdout, stderr }. Never throws on non-zero
 * exit so tests can assert on the code.
 * @param {string[]} args
 * @returns {{ status: number, stdout: string, stderr: string }}
 */
function run(args) {
  try {
    const stdout = execFileSync(process.execPath, [cli, ...args], {
      encoding: 'utf8',
      env: { ...process.env, NO_COLOR: '1' },
    });
    return { status: 0, stdout, stderr: '' };
  } catch (err) {
    return {
      status: /** @type {any} */ (err).status ?? 1,
      stdout: /** @type {any} */ (err).stdout ?? '',
      stderr: /** @type {any} */ (err).stderr ?? '',
    };
  }
}

test('measure prints a valid JSON size report', () => {
  const { status, stdout } = run(['measure', baseDir, '--build-time', '9.5']);
  assert.equal(status, 0);
  const report = JSON.parse(stdout);
  assert.equal(report.fileCount, 4);
  assert.equal(report.buildTimeSeconds, 9.5);
  assert.ok(report.totalBytes > 0);
  assert.ok(Array.isArray(report.largest));
});

test('measure --out writes the report to a file', () => {
  const dir = mkdtempSync(join(tmpdir(), 'sdp-'));
  const out = join(dir, 'head.json');
  const { status } = run(['measure', headDir, '--out', out]);
  assert.equal(status, 0);
  const report = JSON.parse(readFileSync(out, 'utf8'));
  assert.equal(report.fileCount, 5);
});

test('diff renders a markdown comment with the sticky marker', () => {
  const dir = mkdtempSync(join(tmpdir(), 'sdp-'));
  const basePath = join(dir, 'base.json');
  const headPath = join(dir, 'head.json');
  run(['measure', baseDir, '--build-time', '10', '--out', basePath]);
  run(['measure', headDir, '--build-time', '13', '--out', headPath]);

  const { status, stdout } = run([
    'diff',
    '--base',
    basePath,
    '--head',
    headPath,
    '--preview-url',
    'https://preview.example.com',
  ]);
  assert.equal(status, 0);
  assert.ok(stdout.includes('<!-- ssg-deploy-preview -->'));
  assert.ok(stdout.includes('deploy tips by'));
  assert.ok(stdout.includes('https://preview.example.com'));
});

test('diff --format json emits a structured diff', () => {
  const dir = mkdtempSync(join(tmpdir(), 'sdp-'));
  const headPath = join(dir, 'head.json');
  run(['measure', headDir, '--out', headPath]);
  const { status, stdout } = run(['diff', '--head', headPath, '--format', 'json']);
  assert.equal(status, 0);
  const d = JSON.parse(stdout);
  assert.equal(d.hasBaseline, false);
  assert.ok('jsGrowthBytes' in d);
});

test('diff with a missing baseline degrades to the no-baseline comment', () => {
  const dir = mkdtempSync(join(tmpdir(), 'sdp-'));
  const headPath = join(dir, 'head.json');
  run(['measure', headDir, '--out', headPath]);
  const { status, stdout } = run([
    'diff',
    '--base',
    join(dir, 'nope.json'),
    '--head',
    headPath,
  ]);
  assert.equal(status, 0);
  assert.ok(stdout.includes('No baseline'));
});

test('missing required flag is a usage error (exit 2)', () => {
  const { status, stderr } = run(['diff', '--base', 'base.json']);
  assert.equal(status, 2);
  assert.ok(/--head/.test(stderr));
});

test('unknown command is a usage error (exit 2)', () => {
  const { status } = run(['frobnicate']);
  assert.equal(status, 2);
});

test('--version prints the package version', () => {
  const { status, stdout } = run(['--version']);
  assert.equal(status, 0);
  assert.match(stdout.trim(), /^\d+\.\d+\.\d+$/);
});

test('--help exits 0', () => {
  const { status, stdout } = run(['--help']);
  assert.equal(status, 0);
  assert.ok(stdout.includes('ssg-deploy-preview'));
});
