# Codex 0.172.0 upgrade validation

## Scope

Upgrade the pinned official npm distribution from 0.166.0 to 0.172.0, including all platform aliases, runtime manifest checks and license references. The application-level per-home handshake serialization remains in place. Upstream [#59015](https://github.com/openai/codex/pull/59015) makes SQLite schema migrations safe during concurrent startup and is included in this version; [#60432](https://github.com/openai/codex/pull/60432) updates bundled SQLite for WAL fixes. No upstream binary is modified.

## Results (Windows x64)

| Validation | Result |
| --- | --- |
| Native cold starts | 12 fresh homes x 8 simultaneous processes; six rounds without host serialization and six with it; 96 fixture turns passed |
| Immediate reopen | 24 additional processes and turns on the initialized homes, no errors |
| Old engine history | 8 threads created with 0.166.0, concurrently resumed by 0.172.0, previous turn content present, new turn completed; migration ledger 62 to 64, quick_check ok |
| Full Node suite | 1301 tests: 1297 passed, 4 conditionally skipped, 0 failed |
| Real DeepSeek, cold profile | 8 starts, 7 completed and 1 queued cancellation, 2 native subagents, follow-up, 10 allowed tool approvals; 44 successful HTTP requests, 8 expected format probes, no unexpected response errors |
| Real DeepSeek, warmed profile | 8 starts, 7 completed and 1 queued cancellation, 2 native subagents, follow-up, 11 approvals; 40 successful HTTP requests and one expected format probe |
| Windows latency benchmark | 10 samples; short completion P95 1815.7 ms, continuation 1821.8 ms, active follow-up 18.5 ms |
| Application historical storage | 96 MiB across 12 text fields, persistence and restart checks passed |
| Windows packaged candidate | Hashes of all 48 engine files verified, native handshake, packaged UI, v16 legacy activity migration passed |
| Old installed client update | Official 0.9.22 installed in a temporary user profile; actual differential installer to an unpublished 0.9.23 local candidate, SHA-256 verified, healthy automatic restart; installed engine confirmed 0.172.0 |
| Application history after update | 9,001 original messages including a 2,000,000-character message with 62 stored text chunks; original data hashes identical, quick_check ok, rename/archive/restore passed |
| Installed candidate real DeepSeek | 6 concurrent tasks, 6 completed and persisted, 6 read-only tool approvals, worker peak 2, queue peak 4, same-project exclusion and historical data hashes preserved |

The local update feed served the candidate only over loopback; the public GitHub 0.9.23 release was not modified. The observed differential plan was 80% of the new 244 MB installer because the native engine changed. This is a differential download, not a fallback to full download.

The added `cold` DeepSeek mode revealed a performance observation: multiple initial format-capability probes were negotiated in parallel (eight expected HTTP 400 format rejections followed by successful fallback). The cold burst first-response P95 was 12.123 s, compared with 1.531 s in the warmed burst; this merits separate measurement of capability-probe coalescing. No engine initialization error was observed in this validation; finite stress tests cannot establish that every possible startup race is eliminated.

## Cross-platform CI

[Platform compatibility run 46250517884](https://github.com/fjb040911/Ambleloft/actions/runs/46250517884): Windows, macOS and Linux all passed, including the new native cold-start and restart smoke test, live permission/model switch and native subagent tests, storage and scheduling regressions. This run is cross-platform compatibility validation, not a macOS/Linux installer publication.

## Reproduce

See [Agent scheduling and DeepSeek stress validation](../performance/agent-scheduling-validation.md). Run `node scripts/test-engine-cold-start.cjs 12 8 <previous-engine-executable>` with the previous official executable and its adjacent resources to retain the actual legacy-state migration check. This script and `node scripts/test-agent-deepseek.cjs cold 8` use isolated synthetic fixtures and must not be pointed at a real user's profile.
