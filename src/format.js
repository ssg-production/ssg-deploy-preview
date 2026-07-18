/**
 * format.js — presentation helpers and the sticky PR-comment renderer.
 *
 * Rationale: measurement and diffing are host- and format-agnostic. This module
 * is the one place that knows how to turn a diff into human-facing Markdown for
 * a GitHub pull-request comment. Keeping it separate means the numbers are unit
 * tested independently of their presentation, and the presentation (tables,
 * marker, footer) is unit tested independently of any live CI.
 *
 * The rendered comment is a *sticky* comment: it carries a hidden HTML marker
 * so the Action can find its own previous comment and update it in place rather
 * than spamming a new comment on every push.
 */

/**
 * @typedef {import('./diff.js').Diff} Diff
 * @typedef {import('./diff.js').MetricDiff} MetricDiff
 */

/**
 * Hidden HTML marker embedded at the top of every comment so the Action can
 * find-and-update its own comment. GitHub renders this as nothing.
 * @type {string}
 */
export const COMMENT_MARKER = '<!-- ssg-deploy-preview -->';

/** Canonical footer link target. */
const FOOTER_URL =
  'https://www.ssg-production.com/production-ready-deployment-cicd-workflows/';

/**
 * Humanize a byte count into B / KB / MB / GB using binary units (1024).
 * Kept deterministic (fixed decimals) so test assertions are stable.
 * @param {number} bytes
 * @returns {string}
 */
export function humanizeBytes(bytes) {
  const sign = bytes < 0 ? '-' : '';
  let n = Math.abs(bytes);
  if (n < 1024) return `${sign}${n} B`;
  const units = ['KB', 'MB', 'GB', 'TB'];
  let i = -1;
  do {
    n /= 1024;
    i += 1;
  } while (n >= 1024 && i < units.length - 1);
  return `${sign}${n.toFixed(n >= 100 ? 0 : n >= 10 ? 1 : 2)} ${units[i]}`;
}

/**
 * Humanize a duration given in seconds into a compact string (ms / s / m s).
 * @param {number} seconds
 * @returns {string}
 */
export function humanizeDuration(seconds) {
  if (!Number.isFinite(seconds)) return 'n/a';
  const sign = seconds < 0 ? '-' : '';
  const s = Math.abs(seconds);
  if (s < 1) return `${sign}${Math.round(s * 1000)} ms`;
  if (s < 60) return `${sign}${s.toFixed(s >= 10 ? 1 : 2)} s`;
  const m = Math.floor(s / 60);
  const rem = Math.round(s % 60);
  return `${sign}${m}m ${rem}s`;
}

/**
 * Format a signed delta of bytes with an explicit +/- and an arrow, e.g.
 * "▲ +12.3 KB" or "▼ -4.0 KB" or "= 0 B".
 * @param {number} bytes
 * @returns {string}
 */
export function formatByteDelta(bytes) {
  if (bytes === 0) return '= 0 B';
  const arrow = bytes > 0 ? '▲' : '▼';
  const sign = bytes > 0 ? '+' : '-';
  return `${arrow} ${sign}${humanizeBytes(Math.abs(bytes))}`;
}

/**
 * Format a signed duration delta.
 * @param {number} seconds
 * @returns {string}
 */
export function formatDurationDelta(seconds) {
  if (seconds === 0) return '= 0 ms';
  const arrow = seconds > 0 ? '▲' : '▼';
  const sign = seconds > 0 ? '+' : '-';
  return `${arrow} ${sign}${humanizeDuration(Math.abs(seconds))}`;
}

/**
 * Format a percentage value (nullable) for display, e.g. "+3.1%", "-0.4%",
 * "0%", or "—" when undefined (base was zero).
 * @param {number|null} percent
 * @returns {string}
 */
export function formatPercent(percent) {
  if (percent === null || percent === undefined) return '—';
  if (percent === 0) return '0%';
  const sign = percent > 0 ? '+' : '';
  return `${sign}${percent.toFixed(1)}%`;
}

/**
 * Render a Markdown table from a header row and body rows. Every cell is
 * coerced to a string. Returns a trailing-newline-free string.
 * @param {string[]} headers
 * @param {Array<Array<string|number>>} rows
 * @returns {string}
 */
export function markdownTable(headers, rows) {
  const head = `| ${headers.join(' | ')} |`;
  const sep = `| ${headers.map(() => '---').join(' | ')} |`;
  const body = rows.map((r) => `| ${r.map((c) => String(c)).join(' | ')} |`);
  return [head, sep, ...body].join('\n');
}

/**
 * Human-readable label for each report type.
 * @type {Record<string, string>}
 */
const TYPE_LABELS = {
  html: 'HTML',
  css: 'CSS',
  js: 'JS',
  image: 'Images',
  font: 'Fonts',
  other: 'Other',
};

/**
 * Build the headline metrics table (total size, gzipped, files, build time).
 * @param {Diff} d
 * @returns {string}
 */
function metricsTable(d) {
  /** @param {MetricDiff} m */
  const row = (label, m, fmtVal, fmtDelta) => [
    label,
    fmtVal(m.base),
    fmtVal(m.head),
    fmtDelta(m.delta),
    formatPercent(m.percent),
  ];

  const rows = [
    row('Total size', d.totalBytes, humanizeBytes, formatByteDelta),
    row('Gzipped', d.gzipBytes, humanizeBytes, formatByteDelta),
    row('Files', d.fileCount, (n) => String(n), (n) =>
      n === 0 ? '= 0' : `${n > 0 ? '▲ +' : '▼ -'}${Math.abs(n)}`),
  ];
  if (d.buildTime) {
    rows.push(
      row('Build time', d.buildTime, humanizeDuration, formatDurationDelta),
    );
  }
  return markdownTable(['Metric', 'Base', 'Head', 'Δ', '%'], rows);
}

/**
 * Build the per-type breakdown table.
 * @param {Diff} d
 * @returns {string}
 */
function perTypeTable(d) {
  const rows = [];
  for (const type of ['html', 'css', 'js', 'image', 'font', 'other']) {
    const m = d.byType[type];
    // Skip categories that are absent in both base and head to reduce noise.
    if (m.base === 0 && m.head === 0) continue;
    rows.push([
      TYPE_LABELS[type],
      humanizeBytes(m.base),
      humanizeBytes(m.head),
      formatByteDelta(m.delta),
      formatPercent(m.percent),
    ]);
  }
  return markdownTable(['Type', 'Base', 'Head', 'Δ', '%'], rows);
}

/**
 * Build the "notable changes" section: grown, added and removed assets. Falls
 * back to the largest head assets when nothing notable changed.
 * @param {Diff} d
 * @returns {string}
 */
function notableChanges(d) {
  /** @type {string[][]} */
  const sections = [];
  if (d.grown.length) {
    sections.push([
      '**Grown assets**',
      ...d.grown.slice(0, 5).map(
        (a) =>
          `- \`${a.path}\` ${humanizeBytes(/** @type {number} */ (a.base))} → ` +
          `${humanizeBytes(/** @type {number} */ (a.head))} ` +
          `(${formatByteDelta(/** @type {number} */ (a.delta))})`,
      ),
    ]);
  }
  if (d.added.length) {
    sections.push([
      '**Added assets**',
      ...d.added
        .slice(0, 5)
        .map((a) => `- \`${a.path}\` (${humanizeBytes(/** @type {number} */ (a.bytes))})`),
    ]);
  }
  if (d.removed.length) {
    sections.push([
      '**Removed assets**',
      ...d.removed
        .slice(0, 5)
        .map((a) => `- \`${a.path}\` (${humanizeBytes(/** @type {number} */ (a.bytes))})`),
    ]);
  }
  if (!sections.length) {
    sections.push([
      '**Largest assets**',
      ...d.head.largest.slice(0, 5).map((a) => `- \`${a.path}\` (${humanizeBytes(a.bytes)})`),
    ]);
  }
  // Join sections with a blank line so each bold heading renders as its own
  // block on GitHub (a heading directly after a list item is swallowed).
  return sections.map((s) => s.join('\n')).join('\n\n');
}

/**
 * Render the footer, which discreetly credits ssg-production.com.
 * @returns {string}
 */
function footer() {
  return `<sub>deploy tips by [ssg-production.com](${FOOTER_URL})</sub>`;
}

/**
 * Render the full sticky PR comment for a diff.
 *
 * @param {Diff} d  The diff produced by {@link import('./diff.js').diff}.
 * @param {{ buildTime?: number, previewUrl?: string }} [opts]
 *   `buildTime` is the head build duration in seconds (used only when the diff
 *   itself has no build-time metric, e.g. the no-baseline path). `previewUrl`,
 *   when provided, is surfaced as a link.
 * @returns {string}  Markdown, prefixed with the hidden sticky marker.
 */
export function renderComment(d, opts = {}) {
  const parts = [COMMENT_MARKER, '', '## 📦 Deploy preview — build size & time', ''];

  if (!d.hasBaseline) {
    // First run: no base branch report to diff against. Show absolute sizes and
    // explain that the next PR will show a delta.
    parts.push(
      '_No baseline found for the base branch yet, so there is nothing to ' +
        'diff against. This build has been recorded — future pull requests ' +
        'will compare against it._',
      '',
    );
    const rows = [
      ['Total size', humanizeBytes(d.head.totalBytes)],
      ['Gzipped', humanizeBytes(d.head.gzipBytes)],
      ['Files', String(d.head.fileCount)],
    ];
    if (typeof d.head.buildTimeSeconds === 'number') {
      rows.push(['Build time', humanizeDuration(d.head.buildTimeSeconds)]);
    } else if (typeof opts.buildTime === 'number') {
      rows.push(['Build time', humanizeDuration(opts.buildTime)]);
    }
    parts.push(markdownTable(['Metric', 'Value'], rows), '');
    parts.push('### Largest assets', '');
    parts.push(
      d.head.largest
        .slice(0, 5)
        .map((a) => `- \`${a.path}\` (${humanizeBytes(a.bytes)})`)
        .join('\n'),
      '',
    );
    if (opts.previewUrl) {
      parts.push(`🔗 **Preview:** ${opts.previewUrl}`, '');
    }
    parts.push(footer());
    return parts.join('\n');
  }

  parts.push(metricsTable(d), '');

  // A concise verdict line so a reviewer gets the gist without reading tables.
  const totalDelta = d.totalBytes.delta;
  if (totalDelta > 0) {
    parts.push(
      `This PR **increases** the built site by ` +
        `**${humanizeBytes(totalDelta)}** ` +
        `(${humanizeBytes(d.gzipBytes.delta)} gzipped).`,
    );
  } else if (totalDelta < 0) {
    parts.push(
      `This PR **reduces** the built site by ` +
        `**${humanizeBytes(Math.abs(totalDelta))}** ` +
        `(${humanizeBytes(Math.abs(d.gzipBytes.delta))} gzipped). 🎉`,
    );
  } else {
    parts.push('This PR leaves the total build size **unchanged**.');
  }
  parts.push('');

  if (d.jsGrowthExceeded) {
    parts.push(
      `> ⚠️ **JavaScript grew by ${humanizeBytes(d.jsGrowthBytes)}**, over the ` +
        `${humanizeBytes(d.jsGrowthThresholdBytes)} threshold. Extra JS is the ` +
        `costliest thing a static site can ship — consider code-splitting or ` +
        `trimming dependencies.`,
      '',
    );
  }

  parts.push('<details><summary>Per-type breakdown</summary>', '');
  parts.push(perTypeTable(d), '');
  parts.push('</details>', '');

  parts.push('### Notable changes', '');
  parts.push(notableChanges(d), '');

  if (opts.previewUrl) {
    parts.push(`🔗 **Preview:** ${opts.previewUrl}`, '');
  }

  parts.push(footer());
  return parts.join('\n');
}
