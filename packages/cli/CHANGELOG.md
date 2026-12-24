# Changelog

All notable changes to openllmrank are documented here. The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [Unreleased]

### Added

- `openllmrank run --skip-failed-providers`. When a provider rejects its API key mid-run (bad key, exhausted quota), drop that provider for the rest of the run and finish with the others instead of aborting. Its remaining calls are recorded with `error_code: "auth"` and the report's coverage disclosure reflects the gap. Off by default; the hosted worker sets it so one vendor's outage cannot void a customer's run.

### Changed

- Read full AI responses beneath each report question without cramped table cells or nested scrolling. Filter questions by provider or search text, and follow safely rendered source links.
- Reports show clearer provider names, percentage-point gaps, and responsive evidence layouts.
- The report headline splits the answer citation rate into "named in the answer" (the brand or its domain is in the answer text) and "only in sources" (the brand is only in a page the AI retrieved).
- Source categories recognise competitors' other domains (a competitor named "Pacer for Teams" owns mypacer.com), competitor aliases that are domains, review marketplaces on every country domain, and untracked vendors (products the answers list, sites with pricing or demo pages, `.app` domains). These count as competitor sites, no longer as editorial coverage.
- "Get listed on…" actions only point at pages that list, compare or review products.

### Fixed

- Reports no longer tell a brand to publish a comparison or decision page it already has. Pass the site's page URLs as `own_pages` and the action says "Improve your existing page" with a link instead.

## [0.3.0] - 2026-07-13

### Added

- Grounded Google Gemini, Perplexity Sonar, and xAI Grok adapters, bringing the CLI to five providers.
- Evidence-backed priority actions, successful-call coverage, configured-model disclosure, and methodology limits in HTML reports.
- Optional brand website and category context for stronger hosted prompts and recommendations.
- `openllmrank run --output-json` flag. When set, stdout emits a single structured JSON object on success (`{"status":"ok","run_id":...,"succeeded":N,"failed":N,"cost_usd_total":N,"aborted":false}`) and a structured error object on failure (`{"status":"error","code":"CONFIG_NOT_FOUND"|"CONFIG_INVALID_JSON"|"CONFIG_SCHEMA_FAIL"|"PROVIDER_AUTH"|"PROVIDER_UNSUPPORTED"|"BAD_ARG"|...,"message":"...","detail":...}`). All human output goes to stderr; the progress bar is silenced. Useful for scripting and integration with hosted environments.
- `openllmrank run --config-from-stdin` flag. Reads the JSON config from stdin instead of `openllmrank.config.json`. Combine with `--output-json` for a programmatic interface.
- Both flags are non-breaking. Default behavior (human progress bar, file-based config) is unchanged.

### Changed

- Provider defaults and pricing estimates now follow current official model catalogs; Gemini keys are sent in headers rather than URLs.
- Hosted reports and status pages are explicitly `noindex` and disclose partial provider failures.
- Repository is now a Bun-workspace monorepo. The npm package `openllmrank` lives in `packages/cli`. Shared schemas live in `packages/shared` (private). No user-facing change for npm consumers.

### Fixed

- Provider responses that return success without answer text now retry instead of silently recording an empty ranking sample.
- Customer-controlled values in the live order-confirmation email are escaped before HTML rendering and stripped of header-breaking newlines.

## [0.2.0] - 2026-05-06

### Added
- **Anthropic provider adapter** (`claude-haiku-4-5` etc.) using the Messages API with the `web_search_20250305` tool. Returns real citations, not training-data hallucinations.
- **Robots.txt respect** in the scraper used by `openllmrank suggest`. The scraper checks `/robots.txt` on the target domain (cached per-origin) and skips disallowed paths with a clear "blocked by robots.txt" reason. Override with `respectRobots: false` in code if you need it.
- Tests for the Anthropic adapter (9 tests) and robots.txt enforcement (4 tests).

### Changed
- The starter config from `openllmrank init` now includes a commented-out Anthropic provider entry, so users can enable it with one uncomment.
- The `.env.example` template now includes `ANTHROPIC_API_KEY` alongside `OPENAI_API_KEY`.
- README headline tightened to mention only OpenAI + Anthropic as v0.2 providers (Gemini, Perplexity still listed as "coming").

### Fixed
- Anthropic SDK uses `Headers` (not plain object) for `err.headers`. The request-ID extractor now handles both Headers instances and plain object headers.

## [0.1.0] - 2026-05-06

### Added
- **`openllmrank suggest`** command. After a `run`, fetches the winning competitor's cited URL and the user's brand URL via plain HTTP, extracts main content with cheerio (no headless browser), and asks GPT to produce a structured content-gap analysis with 3-5 specific recommendations. Cost: ~$0.005 per losing prompt analyzed.
- `openllmrank run --retry-failed` re-queries just the failed rows from the latest run (cheaper than a full re-run when you've recovered from a transient outage).

### Changed
- 500-retry budget bumped from 3 to 5 attempts. Sustained OpenAI 500s often recover within ~30s; we were giving up after ~10s of backoff.
- 429 errors with quota/billing messages are now classified as `auth` (terminal) instead of `rate_limit` (retryable). No more useless retries on hard quota errors.

### Fixed
- OpenAI request IDs (from `x-request-id` header or `req_xxx` in the message body) are captured in `error_message` so users can quote them to OpenAI support.

## [0.0.1] - 2026-05-06

### Added
- Initial public release.
- `openllmrank init` writes a starter `openllmrank.config.json` and `.env.example`.
- `openllmrank run` queries each prompt × provider × N samples against the OpenAI Responses API with the `web_search` tool. Persists results to SQLite at `./data/openllmrank.db` with content-addressed `prompt_id` (sha256 of prompt + model + provider + config) so resumability survives prompt edits.
- `openllmrank run --resume` resumes the latest unfinished run.
- `openllmrank report` emits a markdown gap-analysis from the rolling 7-day window.
- `openllmrank export --since 7d` emits raw calls + citations as NDJSON.
- Strict whole-word + URL substring citation parsing with longest-alias-first precedence; 25-case fixture suite.
- Normalized `ProviderError` shape; central retry policy in `runner.ts`.
- 73 tests across citations, gap analysis, runner orchestration, OpenAI adapter, DB schema, and CLI surface.
- MIT licensed.

### Known limitations
- v0 supports OpenAI only. Anthropic, Gemini, Perplexity arrive in subsequent releases.
- The scraper used by `openllmrank suggest` is HTTP-only; JS-rendered single-page applications may not yield extractable content. The tool detects this case and skips with a clear note rather than failing.
- Bun >= 1.3 is required. Node is not currently supported.
