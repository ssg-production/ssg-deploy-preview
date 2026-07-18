# ssg-deploy-preview

**See the size and build-time cost of every pull request before you merge it.**

`ssg-deploy-preview` is a GitHub Action (backed by a zero-dependency Node CLI)
that, on every pull request, measures your built static site and posts a
**sticky PR comment** diffing **build time** and **output size** against the
base branch — total size, gzipped size, a per-type breakdown
(HTML / CSS / JS / images / fonts / other), and the largest or most-changed
assets. It uploads the build as a **rollback-friendly artifact** and can surface
an optional **preview URL** from any host.

- **Catch regressions in review, not in production.** A 400 KB image or a stray
  dependency that doubles your JS shows up as a red number on the PR, with the
  exact file named.
- **Host-agnostic previews.** Preview *hosting* is host-specific, so the tool
  doesn't do it for you — pass a URL (or a file your deploy step writes) and it
  is included in the comment. Works with Cloudflare Pages, Netlify, Vercel,
  GitHub Pages, S3, anything.
- **Zero runtime dependencies.** Node built-ins only. Nothing to `npm install`
  in CI. Requires Node 20+.

---

## Quick start

Add `.github/workflows/deploy-preview.yml` (a complete, copy-pasteable version
is in [`examples/site.yml`](examples/site.yml)):

```yaml
name: Deploy preview
on:
  pull_request:
  push:
    branches: [main]

permissions:
  contents: read
  pull-requests: write # upsert the sticky comment
  actions: read # download the baseline artifact

jobs:
  preview:
    if: ${{ github.event_name == 'pull_request' }}
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v4
      - uses: actions/setup-node@v4
        with:
          node-version: 20
      - name: Download baseline report
        continue-on-error: true
        env:
          GH_TOKEN: ${{ github.token }}
        run: |
          gh run download --repo "${{ github.repository }}" \
            --name ssg-deploy-preview-baseline --dir baseline || true
          [ -f baseline/head.report.json ] && cp baseline/head.report.json ssg-deploy-preview-baseline.json || true
      - uses: ssg-production/ssg-deploy-preview@v1
        with:
          build-command: npm ci && npm run build
          directory: dist
          baseline-file: ssg-deploy-preview-baseline.json

  refresh-baseline:
    if: ${{ github.event_name == 'push' }}
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v4
      - uses: actions/setup-node@v4
        with:
          node-version: 20
      - uses: ssg-production/ssg-deploy-preview@v1
        with:
          build-command: npm ci && npm run build
          directory: dist
          comment: 'false'
          artifact-name: ssg-deploy-preview-baseline
```

That's it. Every PR now gets a size/time diff comment; the default branch keeps
the baseline fresh for the next PR.

---

## What the PR comment looks like

> ## 📦 Deploy preview — build size & time
>
> | Metric | Base | Head | Δ | % |
> | --- | --- | --- | --- | --- |
> | Total size | 392 B | 1.64 KB | ▲ +1.26 KB | +329.6% |
> | Gzipped | 400 B | 694 B | ▲ +294 B | +73.5% |
> | Files | 4 | 5 | ▲ +1 | +25.0% |
> | Build time | 8.20 s | 9.70 s | ▲ +1.50 s | +18.3% |
>
> This PR **increases** the built site by **1.26 KB** (294 B gzipped).
>
> > ⚠️ **JavaScript grew by 1.15 KB**, over the 1.00 KB threshold. Extra JS is
> > the costliest thing a static site can ship — consider code-splitting or
> > trimming dependencies.
>
> <details><summary>Per-type breakdown</summary>
>
> | Type | Base | Head | Δ | % |
> | --- | --- | --- | --- | --- |
> | HTML | 158 B | 268 B | ▲ +110 B | +69.6% |
> | CSS | 80 B | 80 B | = 0 B | 0% |
> | JS | 42 B | 1.20 KB | ▲ +1.15 KB | +2814.3% |
> | Images | 112 B | 112 B | = 0 B | 0% |
>
> </details>
>
> ### Notable changes
>
> **Grown assets**
> - `app.js` 42 B → 1.20 KB (▲ +1.15 KB)
>
> **Added assets**
> - `about.html` (110 B)
>
> 🔗 **Preview:** https://pr-42--my-site.pages.dev
>
> <sub>deploy tips by [ssg-production.com](https://www.ssg-production.com/production-ready-deployment-cicd-workflows/)</sub>

The comment is **sticky**: it carries a hidden `<!-- ssg-deploy-preview -->`
marker so each new push updates the same comment instead of spamming the thread.

---

## Why

Static sites are supposed to be small and fast, but nothing keeps them that way.
Size and build-time creep in one PR at a time — a heavier hero image here, a new
client-side library there — and nobody notices until the site is slow. Making
the cost visible **at review time**, right where the decision is made, is the
cheapest possible moment to catch it.

The uploaded artifact bundles the built site plus its size report, so a merged
PR is easy to **inspect after the fact or roll back** to. And because the report
JSON is portable, the base branch's report becomes the baseline the next PR is
measured against.

## Host-agnostic preview URLs

Deploying a preview environment is inherently host-specific, so this tool stays
out of that business and instead *includes* whatever URL you already have:

- Pass it directly with `preview-url: https://…`, or
- Have your deploy step write the URL to a file and point `preview-url-file` at
  it (handy for CLIs that print a fresh URL per deploy — Cloudflare Pages,
  Netlify, etc.). See the commented examples in
  [`examples/site.yml`](examples/site.yml).

## Inputs

| Input | Default | Description |
| --- | --- | --- |
| `directory` | *(required)* | Built output directory to measure (`dist`, `public`, `_site`, …). |
| `build-command` | `''` | If set, the action runs this command and records how long it took. |
| `preview-url` | `''` | Preview URL to include in the comment. |
| `preview-url-file` | `''` | Path to a file whose contents are the preview URL (takes precedence when non-empty). |
| `js-growth-threshold` | `50` | JavaScript growth warning threshold, in KB. |
| `fail-on-js-growth` | `false` | Fail the job when JS grows past the threshold. Off by default. |
| `comment` | `true` | Whether to upsert the sticky PR comment. |
| `token` | `${{ github.token }}` | Token used to read/write the PR comment. |
| `artifact-name` | `site-build` | Name for the uploaded build + report artifact. |
| `baseline-file` | `ssg-deploy-preview-baseline.json` | Baseline report to diff against; absent → first-run comment. |

**Outputs:** `report-file` (path to the head size report) and
`js-growth-exceeded` (`true`/`false`).

The comment step is **advisory** and never fails your job; only opting in to
`fail-on-js-growth` can turn a run red, and only on a real budget breach.

## Using the CLI locally

The engine is a plain Node CLI, so you can measure and diff builds on your
machine without CI. It is **not published to npm** — run it straight from a
checkout:

```bash
# Measure a build into a portable JSON report
node path/to/ssg-deploy-preview/bin/ssg-deploy-preview.js measure dist \
  --build-time 12.4 --out head.json

# Diff two reports and print the Markdown comment (or --format json)
node path/to/ssg-deploy-preview/bin/ssg-deploy-preview.js diff \
  --base base.json --head head.json \
  --preview-url https://preview.example.com \
  --js-growth-threshold 50
```

Or import the API in your own tooling:

```js
import { measure, diff, renderComment } from 'ssg-deploy-preview';

const head = measure('dist');
console.log(renderComment(diff(base, head)));
```

Requires Node 20+. Zero runtime dependencies.

## Development

```bash
node --test test/*.test.js   # run the full test suite (no install needed)
```

## Further reading

- [Preview environments for pull requests](https://www.ssg-production.com/production-ready-deployment-cicd-workflows/preview-environments-for-pull-requests/)
- [GitHub Actions for automated SSG builds](https://www.ssg-production.com/production-ready-deployment-cicd-workflows/github-actions-for-automated-ssg-builds/)
- [Incremental builds and build caching for SSGs](https://www.ssg-production.com/production-ready-deployment-cicd-workflows/incremental-builds-and-build-caching-for-ssgs/)
- [Production-ready deployment & CI/CD workflows](https://www.ssg-production.com/production-ready-deployment-cicd-workflows/)

## License

[MIT](LICENSE) © 2026 ssg-production
