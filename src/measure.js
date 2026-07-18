/**
 * measure.js — walk a built static-site output directory and produce a
 * structured size report.
 *
 * Rationale: the whole point of ssg-deploy-preview is to make the *cost* of a
 * pull request visible before it merges. That starts with an honest, stable
 * measurement of what the build actually produced. We measure:
 *   - total bytes on disk and file count (what a visitor's edge cache stores),
 *   - gzipped bytes for compressible text assets (a much better proxy for what
 *     users actually download over the wire than raw bytes),
 *   - a per-type breakdown (html/css/js/image/font/other) so regressions can be
 *     attributed to a category, and
 *   - the ten largest files, which is almost always where a size regression
 *     hides.
 *
 * We deliberately depend only on Node built-ins (node:fs, node:path,
 * node:zlib) so the tool has zero install cost inside CI.
 */

import { readdirSync, statSync, readFileSync } from 'node:fs';
import { join, relative, extname, sep } from 'node:path';
import { gzipSync } from 'node:zlib';

/**
 * File extensions grouped into the categories we report on. Extensions are
 * compared lower-cased and without the leading dot.
 * @type {Record<string, ReadonlyArray<string>>}
 */
const TYPE_EXTENSIONS = {
  html: ['html', 'htm', 'xhtml'],
  css: ['css'],
  js: ['js', 'mjs', 'cjs', 'jsx', 'ts', 'tsx'],
  image: ['png', 'jpg', 'jpeg', 'gif', 'webp', 'avif', 'svg', 'ico', 'bmp'],
  font: ['woff', 'woff2', 'ttf', 'otf', 'eot'],
};

/**
 * Which categories are text-based and therefore worth gzipping. Images and
 * fonts are already compressed, so gzipping them wastes CPU and misrepresents
 * their real transfer size.
 * @type {ReadonlySet<string>}
 */
const TEXT_TYPES = new Set(['html', 'css', 'js', 'other']);

/**
 * Extensions that are compressible text even though they land in the "other"
 * bucket (JSON feeds, sitemaps, plain text, etc.). Used to decide whether an
 * "other" file should be gzipped.
 * @type {ReadonlySet<string>}
 */
const TEXT_OTHER_EXTENSIONS = new Set([
  'json', 'xml', 'txt', 'md', 'map', 'svg', 'webmanifest', 'rss', 'atom', 'csv',
]);

/**
 * Categorize a file path by its extension.
 * @param {string} filePath
 * @returns {'html'|'css'|'js'|'image'|'font'|'other'}
 */
export function categorize(filePath) {
  const ext = extname(filePath).slice(1).toLowerCase();
  for (const [type, exts] of Object.entries(TYPE_EXTENSIONS)) {
    if (exts.includes(ext)) return /** @type {any} */ (type);
  }
  return 'other';
}

/**
 * Decide whether a given file should be gzipped for the transfer-size figure.
 * @param {'html'|'css'|'js'|'image'|'font'|'other'} type
 * @param {string} filePath
 * @returns {boolean}
 */
function isCompressible(type, filePath) {
  if (!TEXT_TYPES.has(type)) return false;
  if (type !== 'other') return true;
  const ext = extname(filePath).slice(1).toLowerCase();
  return TEXT_OTHER_EXTENSIONS.has(ext);
}

/**
 * Recursively list every file (not directory) under `dir`, returning absolute
 * paths. Symbolic links are followed via statSync but cycles are not expected
 * in a build output tree.
 * @param {string} dir
 * @returns {string[]}
 */
function walk(dir) {
  /** @type {string[]} */
  const out = [];
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = join(dir, entry.name);
    if (entry.isDirectory()) {
      out.push(...walk(full));
    } else if (entry.isFile()) {
      out.push(full);
    }
  }
  return out;
}

/**
 * @typedef {Object} TypeBucket
 * @property {number} bytes  Raw bytes for this category.
 * @property {number} count  Number of files in this category.
 */

/**
 * @typedef {Object} SizeReport
 * @property {number} totalBytes         Raw bytes across every file.
 * @property {number} fileCount          Total number of files.
 * @property {number} gzipBytes          Gzipped bytes for compressible text
 *                                       assets, plus raw bytes for the rest —
 *                                       an estimate of real transfer size.
 * @property {Record<'html'|'css'|'js'|'image'|'font'|'other', TypeBucket>} byType
 * @property {Array<{path: string, bytes: number}>} largest  Top 10 by raw size.
 * @property {number} [buildTimeSeconds]  Optional build duration, if supplied.
 */

/**
 * Walk a directory and produce a {@link SizeReport}.
 *
 * @param {string} dir  Path to the built output directory (e.g. `dist`,
 *   `public`, `_site`).
 * @param {{ buildTimeSeconds?: number }} [opts]
 * @returns {SizeReport}
 */
export function measure(dir, opts = {}) {
  let info;
  try {
    info = statSync(dir);
  } catch {
    throw new Error(`Cannot measure "${dir}": no such file or directory.`);
  }
  if (!info.isDirectory()) {
    throw new Error(`Cannot measure "${dir}": not a directory.`);
  }

  /** @type {SizeReport['byType']} */
  const byType = {
    html: { bytes: 0, count: 0 },
    css: { bytes: 0, count: 0 },
    js: { bytes: 0, count: 0 },
    image: { bytes: 0, count: 0 },
    font: { bytes: 0, count: 0 },
    other: { bytes: 0, count: 0 },
  };

  let totalBytes = 0;
  let gzipBytes = 0;
  let fileCount = 0;
  /** @type {Array<{path: string, bytes: number}>} */
  const files = [];

  for (const abs of walk(dir)) {
    const bytes = statSync(abs).size;
    const type = categorize(abs);
    // Store the path relative to the measured dir with forward slashes so
    // reports are stable and comparable across machines/OSes.
    const relPath = relative(dir, abs).split(sep).join('/');

    totalBytes += bytes;
    fileCount += 1;
    byType[type].bytes += bytes;
    byType[type].count += 1;

    if (isCompressible(type, abs)) {
      // Read + gzip. For a static site these files are small; the CPU cost is
      // negligible next to the build itself.
      gzipBytes += gzipSync(readFileSync(abs)).length;
    } else {
      gzipBytes += bytes;
    }

    files.push({ path: relPath, bytes });
  }

  files.sort((a, b) => b.bytes - a.bytes || a.path.localeCompare(b.path));

  /** @type {SizeReport} */
  const report = {
    totalBytes,
    fileCount,
    gzipBytes,
    byType,
    largest: files.slice(0, 10),
  };
  if (typeof opts.buildTimeSeconds === 'number' && !Number.isNaN(opts.buildTimeSeconds)) {
    report.buildTimeSeconds = opts.buildTimeSeconds;
  }
  return report;
}
