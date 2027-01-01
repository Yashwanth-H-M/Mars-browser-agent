<img src="public/mars.svg" width="44" height="44" alt="Mars" />

# Performance and resource limits

Mars v0.12.29 limits concurrent reads, reduces repeated page content and queues requests to local models. The values below are implementation limits. There is no verified latency, token-saving percentage or comparison against another browser agent for this build.

## How work is scheduled

| Path | Current behavior | What to measure |
| --- | --- | --- |
| Browser reads | [AgentLoop](src/agent/loop.ts) groups consecutive independent reads. A group holds at most three calls in Agent or six in Turbo. | Group size, wall time and distinct browser calls |
| Repeated observations | Identical `snapshot`, `find` or `read` arguments in a group can share work. Each call retains a result. | Requested calls, actual reads and returned content size |
| Page changes | Writes remain ordered. Intermediate actions can omit an observation, and the last action can request a difference view. The loop still checks outcomes. | Time to verified result, missing observations and duplicate dispatches |
| Chat | [Page capture](src/extension/chat-page.ts) requests a text excerpt capped at 32,000 characters. Vision adds an optional viewport capture with a separate size check. | Capture time, characters sent, image size and truncation |
| Model calls | [Streaming](src/llm/stream.ts) uses a [queue](src/llm/limiter.ts) for a configured concurrency limit, keyed by provider kind and endpoint. | Queue wait, provider latency, attempts and rate-limit delays |

A larger group helps only if the reads are independent. In the browser-task loop, cloud turns wait until at least 1,200 ms have elapsed since the previous model turn ended. Local and scripted models skip this delay. A provider can still throttle requests. Mars honors a provider’s retry delay and can stop if the delay exceeds the automatic retry budget. Stop can cancel a queued request. A provider may finish work it has already received.

## Context management

[Elision](src/agent/elision.ts) can replace superseded observations with short references. The model’s context window sets the starting threshold.

| Context window in tokens | Fraction used for the threshold |
| --- | --- |
| Up to 32,768 | 65% |
| 32,769–65,536 | 70% |
| 65,537–131,072 | 75% |
| Above 131,072 | 80% |

The effective threshold is the smaller of that fraction, rounded down, and the window minus the reserved output allowance. The reserve is capped at one quarter of the window. These are estimates, and a provider may count tokens differently.

[Compaction](src/agent/compaction.ts) can combine an action ledger and a model summary for older turns. Earlier user messages and question exchanges remain in order. The loop records context edits so a restart can reconstruct the request. [Completion checks](src/agent/completion.ts) keep unresolved work visible.

## Reproduce the offline checks

From the source directory after [setup](CONTRIBUTING.md), run the focused tests.

```sh
corepack pnpm exec vitest run src/agent/__tests__/elision.test.ts src/agent/__tests__/compaction.test.ts src/agent/__tests__/overflow-recovery.test.ts
corepack pnpm exec vitest run src/agent/__tests__/loop.test.ts src/llm/__tests__/stream.test.ts src/extension/__tests__/chat.test.ts
```

## Compare two builds

1. Pin both commits and record the browser, machine, model, provider, mode, permissions, fixture and requested outcome. Use synthetic data.
2. Run identical tasks with fresh state for each attempt. Separate cold starts from warm runs and text requests from vision requests.
3. Measure from panel submission until the expected state is verified. Track missing outcomes, duplicate writes, model calls, actual token usage when available and time spent waiting for retries.
4. Publish the number of attempts, completion rate and timing distribution for each build. Include failures and the procedure. Keep offline test duration separate from browser-task timing.

See [verification status](README_IMPROVEMENTS.md) for the evidence available today.

## Turn limits

New installs have no fixed turn cap by default. Turbo also ignores the old unmarked default of eight and any stale remaining count when running without a cap. Agent preserves the old limit on those installations. Explicit Custom limits still apply. Choose **Settings → General → Turn limit → None** to remove a custom cap. The separate safeguard pauses after eight turns without a verified step or new task evidence.
