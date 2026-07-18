#!/usr/bin/env node
/**
 * ssg-deploy-preview CLI.
 *
 * Rationale: the GitHub Action is a thin shell wrapper around this CLI. Putting
 * all real logic behind subcommands means the whole engine — measure, diff and
 * comment rendering — is exercisable locally and in unit tests without a live
 * CI. The commands are:
 *
 *   measure <dir> [--build-time <s>] [--json] [--out <file>]
 *   diff --base <base.json> --head <head.json> [options]
 *   -v/--version, -h/--help
 *
 * Exit codes: 0 success, 1 runtime error, 2 usage error.
 */

import { readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

import { measure } from '../src/measure.js';
import { diff } from '../src/diff.js';
import { renderComment } from '../src/format.js';
import { toJSON, parseReport } from '../src/report.js';

const __dirname = dirname(fileURLToPath(import.meta.url));

/** Usage-error exit code. */
const EXIT_USAGE = 2;

/**
 * Whether to emit ANSI color: only on an interactive TTY and only when the
 * user has not opted out via NO_COLOR (https://no-color.org/).
 * @type {boolean}
 */
const useColor = Boolean(process.stdout.isTTY) && !process.env.NO_COLOR;

/** @param {string} s @returns {string} */
const bold = (s) => (useColor ? `\x1b[1m${s}\x1b[22m` : s);
/** @param {string} s @returns {string} */
const dim = (s) => (useColor ? `\x1b[2m${s}\x1b[22m` : s);
/** @param {string} s @returns {string} */
const red = (s) => (useColor ? `\x1b[31m${s}\x1b[39m` : s);

/**
 * Read this package's version from package.json without importing JSON (keeps
 * us off experimental import-assertion syntax across Node versions).
 * @returns {string}
 */
function readVersion() {
  try {
    const pkg = JSON.parse(readFileSync(join(__dirname, '..', 'package.json'), 'utf8'));
    return pkg.version ?? '0.0.0';
  } catch {
    return '0.0.0';
  }
}

const HELP = `${bold('ssg-deploy-preview')} — measure & diff static-site builds on every PR

${bold('Usage:')}
  ssg-deploy-preview measure <dir> [options]
  ssg-deploy-preview diff --base <base.json> --head <head.json> [options]
  ssg-deploy-preview [-v|--version] [-h|--help]

${bold('measure')} — walk a built output directory and emit a size report as JSON
  <dir>                     Built output directory (e.g. dist, public, _site)
  --build-time <seconds>    Record build duration in the report
  --json                    Force JSON output (default for this command)
  --out <file>              Write the report to <file> instead of stdout

${bold('diff')} — compare two size reports and render the PR comment
  --base <base.json>        Baseline report (omit / missing → "no baseline")
  --head <head.json>        Head (PR) report  ${dim('(required)')}
  --build-time <s>          Head build time, if not already in the head report
  --base-build-time <s>     Base build time, if not already in the base report
  --preview-url <url>       Preview URL to include in the comment
  --js-growth-threshold <kb>  JS growth warning threshold in KB (default 50)
  --format <md|json>        Output format: markdown comment (default) or JSON

${bold('Examples:')}
  ssg-deploy-preview measure dist --build-time 12.4 --out head.json
  ssg-deploy-preview diff --base base.json --head head.json --preview-url https://preview.example.com

${dim('Requires Node 20+. Zero runtime dependencies.')}
`;

/**
 * Minimal flag parser: collects `--flag value` and `--flag=value` pairs plus
 * boolean flags, and returns leftover positionals. We avoid a dependency by
 * keeping this deliberately small and explicit.
 * @param {string[]} argv
 * @param {ReadonlySet<string>} booleans  Flags that take no value.
 * @returns {{ positionals: string[], flags: Record<string, string|boolean> }}
 */
function parseArgs(argv, booleans) {
  /** @type {string[]} */
  const positionals = [];
  /** @type {Record<string, string|boolean>} */
  const flags = {};
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg.startsWith('--')) {
      const eq = arg.indexOf('=');
      if (eq !== -1) {
        flags[arg.slice(2, eq)] = arg.slice(eq + 1);
      } else {
        const name = arg.slice(2);
        if (booleans.has(name)) {
          flags[name] = true;
        } else {
          const next = argv[i + 1];
          if (next === undefined || next.startsWith('--')) {
            throw new UsageError(`Flag --${name} expects a value.`);
          }
          flags[name] = next;
          i += 1;
        }
      }
    } else {
      positionals.push(arg);
    }
  }
  return { positionals, flags };
}

/** Error type that maps to exit code 2 (usage error). */
class UsageError extends Error {}

/**
 * Parse a numeric flag value, throwing a UsageError on garbage.
 * @param {string|boolean|undefined} value
 * @param {string} name
 * @returns {number|undefined}
 */
function num(value, name) {
  if (value === undefined) return undefined;
  const n = Number(value);
  if (Number.isNaN(n)) throw new UsageError(`Flag --${name} must be a number, got "${value}".`);
  return n;
}

/**
 * `measure` subcommand.
 * @param {string[]} argv
 */
function cmdMeasure(argv) {
  const { positionals, flags } = parseArgs(argv, new Set(['json']));
  const dir = positionals[0];
  if (!dir) throw new UsageError('measure requires a <dir> argument.');

  const buildTimeSeconds = num(flags['build-time'], 'build-time');
  const report = measure(dir, { buildTimeSeconds });
  const out = toJSON(report);

  if (typeof flags.out === 'string') {
    writeFileSync(flags.out, `${out}\n`);
    process.stderr.write(`Wrote size report to ${flags.out}\n`);
  } else {
    process.stdout.write(`${out}\n`);
  }
}

/**
 * `diff` subcommand.
 * @param {string[]} argv
 */
function cmdDiff(argv) {
  const { flags } = parseArgs(argv, new Set());
  const headPath = flags.head;
  if (typeof headPath !== 'string') throw new UsageError('diff requires --head <head.json>.');

  const headBuildTime = num(flags['build-time'], 'build-time');
  const baseBuildTime = num(flags['base-build-time'], 'base-build-time');
  const jsGrowthKb = num(flags['js-growth-threshold'], 'js-growth-threshold');
  const format = flags.format ?? 'md';
  if (format !== 'md' && format !== 'json') {
    throw new UsageError(`--format must be "md" or "json", got "${format}".`);
  }

  const head = parseReport(readFileSync(headPath, 'utf8'));
  if (headBuildTime !== undefined && head.buildTimeSeconds === undefined) {
    head.buildTimeSeconds = headBuildTime;
  }

  let base = null;
  if (typeof flags.base === 'string' && flags.base) {
    try {
      base = parseReport(readFileSync(flags.base, 'utf8'));
      if (baseBuildTime !== undefined && base.buildTimeSeconds === undefined) {
        base.buildTimeSeconds = baseBuildTime;
      }
    } catch (err) {
      // A missing/unreadable baseline is the expected first-run path; degrade
      // gracefully to the "no baseline" comment rather than failing the job.
      process.stderr.write(
        `No usable baseline (${/** @type {Error} */ (err).message}); rendering first-run comment.\n`,
      );
      base = null;
    }
  }

  const d = diff(base, head, {
    jsGrowthThresholdBytes: jsGrowthKb !== undefined ? jsGrowthKb * 1024 : undefined,
  });

  if (format === 'json') {
    process.stdout.write(`${toJSON(d)}\n`);
  } else {
    process.stdout.write(
      `${renderComment(d, {
        buildTime: headBuildTime,
        previewUrl: typeof flags['preview-url'] === 'string' ? flags['preview-url'] : undefined,
      })}\n`,
    );
  }
}

/**
 * Entry point.
 * @param {string[]} argv  process.argv.slice(2)
 * @returns {number} exit code
 */
function main(argv) {
  const first = argv[0];
  if (first === '-h' || first === '--help' || first === undefined) {
    process.stdout.write(HELP);
    return first === undefined ? EXIT_USAGE : 0;
  }
  if (first === '-v' || first === '--version') {
    process.stdout.write(`${readVersion()}\n`);
    return 0;
  }

  try {
    switch (first) {
      case 'measure':
        cmdMeasure(argv.slice(1));
        return 0;
      case 'diff':
        cmdDiff(argv.slice(1));
        return 0;
      default:
        throw new UsageError(`Unknown command "${first}". Run with --help for usage.`);
    }
  } catch (err) {
    const message = /** @type {Error} */ (err).message;
    process.stderr.write(`${red('error')}: ${message}\n`);
    return err instanceof UsageError ? EXIT_USAGE : 1;
  }
}

process.exit(main(process.argv.slice(2)));
