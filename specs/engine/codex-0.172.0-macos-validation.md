# Codex 0.172.0 — macOS validation

Validated on 2026-11-29 against Ambleloft 0.9.23, commit `99d093d`, on macOS ARM64 with Node 24.14.1, 18 logical CPUs and 64 GiB RAM. The bundled binary reported Codex 0.172.0.

## Results

| Check | Result |
| --- | --- |
| Production build | Passed |
| Targeted storage, history, streaming and scheduling Node regressions | 239 passed |
| Targeted runtime, model, permission and extension integration regressions | 117 passed |
| Chrome chat, composer, extension detail and model settings E2E | 127 passed |
| Native cold startup | 6 rounds × 4 processes and 12 rounds × 8 processes passed |
| Immediate reopen | 36 additional fixture turns passed |
| Legacy native history | 8 threads migrated from locally installed Codex 0.153.4; old content preserved, new turns completed, migration ledger 52 → 64 |

The Node and UI results cover 483 distinct test cases. The cold-start fixture uses an isolated profile and a loopback service, without remote inference or real user data.

## Test environment fix

An existing Vite server on port 5173 was reused by the original Playwright configuration. That server had been started before the source update, and the first UI run encountered stale frontend state. A separate, freshly started server passed all 127 selected UI cases. Playwright now uses its own port (5189), rejects port conflicts, and never reuses an existing server. The original failing chat smoke case also passed using the permanent configuration.

No engine or application runtime changes were required by the selected tests. The test configuration change is the only code change in this follow-up.

## Local performance observations

Twenty measured samples per scenario, after warm-up, using a real bundled engine, SQLite and a local deterministic fixture. Times are milliseconds; they exclude remote inference and network latency. The measurement is not a production service SLO.

| Metric | P50 | P95 |
| --- | ---: | ---: |
| New task first response | 5.1 | 6.1 |
| New task worker start | 41.6 | 42.9 |
| New task first tool event | 96.4 | 100.1 |
| New task completion | 109.8 | 114.8 |
| Continuation worker start | 50.3 | 51.7 |
| Continuation completion | 112.3 | 116.0 |
| Active progress question first response | 3.7 | 4.6 |

Sampled benchmark process-tree RSS peaked at 466.1 MiB. Summed process CPU averaged 41.9% and peaked at 80.8% (100% represents one logical CPU); these are sampled process statistics, not system-wide utilization. The 12 eight-process cold/reopen rounds had group-duration P50 416 ms and P95 721 ms.

## Scheduling assessment

The existing two-worker default, same-workspace exclusion, queued cancellation, separate conversation lane, and storage backpressure passed the targeted regressions. No change to worker concurrency or admission policy is proposed. Prioritize visibility into queue wait, initialization and provider response separately, and monitor memory and storage pressure over longer ordinary workloads. A deterministic fixture is insufficient to establish real-provider capacity or fairness under sustained mixed workloads.

## Limits

This run is local macOS validation, not a new Windows/Linux CI result or a packaged-client installation/upgrade test. Remote model quality, real-provider rate limits and long-duration production workloads were not measured. The prior upgrade validation is documented in [Codex 0.172.0 upgrade validation](codex-0.172.0-validation.md).
