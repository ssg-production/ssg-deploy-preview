/**
 * index.js — public API surface for ssg-deploy-preview.
 *
 * Import this module to embed the measure → diff → render pipeline in your own
 * tooling without shelling out to the CLI:
 *
 * ```js
 * import { measure, diff, renderComment } from 'ssg-deploy-preview';
 *
 * const head = measure('dist');
 * const d = diff(base, head, { jsGrowthThresholdBytes: 50 * 1024 });
 * console.log(renderComment(d, { previewUrl: 'https://preview.example.com' }));
 * ```
 */

export { measure, categorize } from './measure.js';
export { diff, DEFAULT_JS_GROWTH_THRESHOLD_BYTES } from './diff.js';
export {
  renderComment,
  COMMENT_MARKER,
  humanizeBytes,
  humanizeDuration,
  formatByteDelta,
  formatDurationDelta,
  formatPercent,
  markdownTable,
} from './format.js';
export { toJSON, parseReport } from './report.js';
