# Agent scheduling and DeepSeek stress validation

Use these tests when changing Agent admission, model routing, live task updates, native subagents, tool execution, or history persistence. The deterministic checks are suitable for PR CI; the real DeepSeek test is an explicitly invoked Windows release check and consumes API credits.

## Prepare

```powershell
npm ci
npm run engine:prepare
node scripts/prepare-windows-process.cjs
```

Use Node 24 and the repository's bundled Codex engine. The live test requires Windows x64 and PowerShell 7 available to the bundled engine. It creates its own temporary profile and three projects containing only generated marker files. It neither reads an installed application profile nor uses the user's projects.

## Real model integration and concurrency

In PowerShell 7, enter a valid DeepSeek API key at the local prompt. Do not put the key in source, arguments, or a log.

```powershell
$env:AMBLE_DEEPSEEK_TEST_KEY = Read-Host 'DeepSeek API key' -MaskInput
$env:AMBLE_TEST_PWSH = (Get-Command pwsh).Source
try {
  node scripts/test-agent-deepseek.cjs all 8
} finally {
  Remove-Item Env:AMBLE_DEEPSEEK_TEST_KEY -ErrorAction SilentlyContinue
  Remove-Item Env:AMBLE_TEST_PWSH -ErrorAction SilentlyContinue
}
```

The script uses the official DeepSeek Flash endpoint and the actual Agent runtime, provider capability store, database and engine. Default mode `all` runs the smoke check, eight-task burst, native delegation and active follow-up. `cold` runs the same concurrency, delegation and follow-up without a warm-up run; `burst` runs the first three scenarios, and `followup` runs only the active follow-up. The optional task count is 4–24; start with 8 to limit provider usage. Logs are JSON lines. A nonzero exit indicates that at least one scenario failed.

Pass conditions:

- Smoke and successful burst tasks return the correct file values with actual tool records.
- The burst fills the configured worker slots, queues work, cancels one queued task before any tool is launched, and never overlaps workers for the same project.
- Both native subagents complete and the parent reports both correct values. The harness only answers approvals for the exact read-only fixture commands in their own directories. Unexpected approvals are declined and fail the test.
- A progress-only follow-up is delivered without changing or duplicating the original command.
- The provider must return successful streaming responses. The initial rejected JSON Schema format is allowed only when identified as format negotiation; other HTTP errors fail the test.
- All task statuses, message contents and tool records are saved, pending records are drained, and the two original fixture files in each project are unchanged.

The report includes the observed worker and queue peaks, approval count, request status counts, database pending bytes, event-loop P95, and first response, first tool and completion P50/P95 for successful burst tasks. These measurements depend on the network, provider and host. Compare like-for-like scenarios and report the number of samples; do not interpret a small burst's P95 as a production SLA.

## Offline CI and controlled performance checks

```powershell
node --test tests/agent-scheduling.test.cjs tests/conversation-agent.test.cjs
node --test tests/live-switch-subagents.test.cjs
node scripts/benchmark-agent-latency.cjs 10
node scripts/test-engine-cold-start.cjs 12 8
node scripts/probes/completion-timing.cjs 8 .cache/agent-storage-regression
```

The scheduling unit tests verify limits, project exclusion, queued cancellation and storage-pressure admission. The loopback latency benchmark runs the real bundled engine and a fixed `pwd` tool response without external model inference. It uses full permission only for this controlled local fixture so platform-specific interactive approvals do not skew the timing. The live test above retains default permissions and measures its real approvals. PR CI runs the scheduling tests on all three platforms and a two-sample benchmark smoke on Windows.

The completion benchmark uses 12 synthetic text fields of 8 MiB each, saves four tasks, commits their terminal states, reopens the database and verifies every text hash. Use a fresh output directory for each run. It measures initial save, terminal commit and main event-loop delays separately from provider latency.

The native cold-start test alternates independent simultaneous app-server starts and Ambleloft's serialized handshake path in fresh engine homes, performs a fixture model turn on each thread, then closes and immediately reopens the shared SQLite state. An optional third argument accepts the previous official engine executable; it seeds actual threads with that version, then resumes the same threads concurrently with the new version and checks their history and migration ledger. Use a previous engine binary with its original adjacent runtime resources. No real user data or external model requests are used.
