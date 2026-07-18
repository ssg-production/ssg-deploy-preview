/**
 * report.js — JSON serialization helpers for reports and diffs.
 *
 * Rationale: the Action pipeline persists a size report as a JSON artifact so
 * the *next* pull request can restore it as a baseline. Centralizing the
 * (de)serialization here keeps the on-disk shape in one place and gives us a
 * single spot to validate a restored baseline before trusting it.
 */

/**
 * @typedef {import('./measure.js').SizeReport} SizeReport
 */

/**
 * Serialize any report/diff object to a stable, pretty-printed JSON string.
 * @param {unknown} value
 * @returns {string}
 */
export function toJSON(value) {
  return JSON.stringify(value, null, 2);
}

/**
 * Parse a JSON string into a size report, throwing a human-readable error if
 * it is not shaped like one. We validate the fields the diff engine actually
 * relies on, so a corrupt or unrelated artifact fails loudly instead of
 * producing nonsense numbers.
 * @param {string} text
 * @returns {SizeReport}
 */
export function parseReport(text) {
  let value;
  try {
    value = JSON.parse(text);
  } catch (err) {
    throw new Error(`Report is not valid JSON: ${/** @type {Error} */ (err).message}`);
  }
  if (!value || typeof value !== 'object') {
    throw new Error('Report must be a JSON object.');
  }
  for (const key of ['totalBytes', 'gzipBytes', 'fileCount']) {
    if (typeof value[key] !== 'number') {
      throw new Error(`Report is missing numeric field "${key}".`);
    }
  }
  if (!value.byType || typeof value.byType !== 'object') {
    throw new Error('Report is missing the "byType" breakdown.');
  }
  if (!Array.isArray(value.largest)) {
    throw new Error('Report is missing the "largest" assets array.');
  }
  return /** @type {SizeReport} */ (value);
}
