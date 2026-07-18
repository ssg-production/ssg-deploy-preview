/**
 * diff.js — compare two size reports (base branch vs. the PR head) and produce
 * a structured diff.
 *
 * Rationale: a raw size number is not actionable on its own. What a reviewer
 * needs is the *change* — did this PR make the site bigger or slower, by how
 * much, and where? This module turns two {@link import('./measure.js').SizeReport}
 * objects into a diff that names the metric deltas, the per-type deltas, and
 * the specific assets that were added, removed, or grew. It also isolates a
 * `jsGrowthBytes` figure, because shipping more JavaScript is the single most
 * common and most costly regression a static site can introduce, and it is the
 * thing teams most often want to gate on.
 *
 * This module has no I/O and no dependencies — it is pure data-in/data-out so
 * it is trivial to unit test.
 */

/**
 * @typedef {import('./measure.js').SizeReport} SizeReport
 */

/** Default JS growth warning threshold, in bytes (50 KB). */
export const DEFAULT_JS_GROWTH_THRESHOLD_BYTES = 50 * 1024;

/**
 * Compute the percentage change from `base` to `head`. Guards against dividing
 * by zero: going from nothing to something is reported as null (percent is
 * undefined) rather than Infinity, which reads badly in a comment.
 * @param {number} base
 * @param {number} head
 * @returns {number|null}
 */
function percentChange(base, head) {
  if (base === 0) return head === 0 ? 0 : null;
  return ((head - base) / base) * 100;
}

/**
 * @typedef {Object} MetricDiff
 * @property {number} base
 * @property {number} head
 * @property {number} delta            head - base
 * @property {number|null} percent     percentage change, or null when
 *                                     undefined (base was zero).
 */

/**
 * Build a {@link MetricDiff} from two scalar values.
 * @param {number} base
 * @param {number} head
 * @returns {MetricDiff}
 */
function metric(base, head) {
  return { base, head, delta: head - base, percent: percentChange(base, head) };
}

/**
 * @typedef {Object} AssetChange
 * @property {string} path
 * @property {number} [bytes]        For added/removed assets.
 * @property {number} [base]         For grown assets.
 * @property {number} [head]         For grown assets.
 * @property {number} [delta]        For grown assets (head - base).
 */

/**
 * Build a lookup of path -> bytes from a report's `largest` list. Note this is
 * necessarily limited to the top-10 assets each report tracks; the added /
 * removed / grown lists are therefore a "notable changes" view rather than an
 * exhaustive file-by-file audit. This keeps reports small while still surfacing
 * the changes that matter.
 * @param {SizeReport} report
 * @returns {Map<string, number>}
 */
function assetMap(report) {
  const map = new Map();
  for (const f of report.largest) map.set(f.path, f.bytes);
  return map;
}

/**
 * @typedef {Object} Diff
 * @property {boolean} hasBaseline               False when there is no base to
 *                                               compare against (first run).
 * @property {MetricDiff} totalBytes
 * @property {MetricDiff} gzipBytes
 * @property {MetricDiff} fileCount
 * @property {MetricDiff} [buildTime]            Present only when both reports
 *                                               carry a build time.
 * @property {Record<string, MetricDiff>} byType Per-category byte deltas.
 * @property {AssetChange[]} added               Assets present in head only.
 * @property {AssetChange[]} removed             Assets present in base only.
 * @property {AssetChange[]} grown               Assets that got bigger.
 * @property {number} jsGrowthBytes              head.js.bytes - base.js.bytes.
 * @property {number} jsGrowthThresholdBytes     Configured warning threshold.
 * @property {boolean} jsGrowthExceeded          jsGrowthBytes > threshold.
 * @property {SizeReport} head                   The head report (for rendering).
 */

/**
 * Diff two size reports.
 *
 * @param {SizeReport|null|undefined} base  The base-branch report, or null/
 *   undefined when no baseline exists yet (first PR / first run).
 * @param {SizeReport} head  The PR head report.
 * @param {{ jsGrowthThresholdBytes?: number }} [opts]
 * @returns {Diff}
 */
export function diff(base, head, opts = {}) {
  if (!head || typeof head !== 'object') {
    throw new Error('diff() requires a head report.');
  }
  const threshold =
    typeof opts.jsGrowthThresholdBytes === 'number'
      ? opts.jsGrowthThresholdBytes
      : DEFAULT_JS_GROWTH_THRESHOLD_BYTES;

  const types = /** @type {const} */ (['html', 'css', 'js', 'image', 'font', 'other']);

  if (!base) {
    // No baseline: report head as-is with zeroed comparisons so the renderer
    // can show a "first run" message and still surface absolute sizes.
    /** @type {Record<string, MetricDiff>} */
    const byType = {};
    for (const t of types) byType[t] = metric(0, head.byType[t].bytes);
    const jsGrowthBytes = head.byType.js.bytes;
    return {
      hasBaseline: false,
      totalBytes: metric(0, head.totalBytes),
      gzipBytes: metric(0, head.gzipBytes),
      fileCount: metric(0, head.fileCount),
      byType,
      added: [],
      removed: [],
      grown: [],
      jsGrowthBytes,
      jsGrowthThresholdBytes: threshold,
      jsGrowthExceeded: false,
      head,
    };
  }

  /** @type {Record<string, MetricDiff>} */
  const byType = {};
  for (const t of types) byType[t] = metric(base.byType[t].bytes, head.byType[t].bytes);

  const baseAssets = assetMap(base);
  const headAssets = assetMap(head);

  /** @type {AssetChange[]} */
  const added = [];
  /** @type {AssetChange[]} */
  const removed = [];
  /** @type {AssetChange[]} */
  const grown = [];

  for (const [path, bytes] of headAssets) {
    if (!baseAssets.has(path)) {
      added.push({ path, bytes });
    } else {
      const baseBytes = /** @type {number} */ (baseAssets.get(path));
      if (bytes > baseBytes) {
        grown.push({ path, base: baseBytes, head: bytes, delta: bytes - baseBytes });
      }
    }
  }
  for (const [path, bytes] of baseAssets) {
    if (!headAssets.has(path)) removed.push({ path, bytes });
  }

  added.sort((a, b) => /** @type {number} */ (b.bytes) - /** @type {number} */ (a.bytes));
  removed.sort((a, b) => /** @type {number} */ (b.bytes) - /** @type {number} */ (a.bytes));
  grown.sort((a, b) => /** @type {number} */ (b.delta) - /** @type {number} */ (a.delta));

  const jsGrowthBytes = head.byType.js.bytes - base.byType.js.bytes;

  /** @type {Diff} */
  const result = {
    hasBaseline: true,
    totalBytes: metric(base.totalBytes, head.totalBytes),
    gzipBytes: metric(base.gzipBytes, head.gzipBytes),
    fileCount: metric(base.fileCount, head.fileCount),
    byType,
    added,
    removed,
    grown,
    jsGrowthBytes,
    jsGrowthThresholdBytes: threshold,
    jsGrowthExceeded: jsGrowthBytes > threshold,
    head,
  };

  if (
    typeof base.buildTimeSeconds === 'number' &&
    typeof head.buildTimeSeconds === 'number'
  ) {
    result.buildTime = metric(base.buildTimeSeconds, head.buildTimeSeconds);
  }

  return result;
}
