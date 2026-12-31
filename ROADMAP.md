# Mars development roadmap · v0.12.27 to v0.13.0

**Status — Proposed.** The baseline is [v0.12.27](https://github.com/Yashwanth-H-M/Mars-browser-agent/releases/tag/v0.12.27). The 22 development milestones below are planned work. The first is **v0.12.28**, which establishes the baseline measurements. The release target is **v0.13.0**, subject to validation.

## Goal

Complete browser tasks end to end while using fewer model calls and tokens per verified result. A high-capacity endpoint should not have to wait for a delay designed for a lower-capacity one. A temporary rate limit should preserve the task so it can resume safely.

Use observed capacity, provider instructions and user settings to schedule work. A chatbot subscription alone does not establish an API quota. Token optimization should never silently discard a requirement or end an otherwise viable task.

## Version plan

### Phase 1 — Measurement and token use

| Version | Focus | Planned result |
| --- | --- | --- |
| v0.12.28 | Performance monitoring | Record task success, elapsed time, model calls, tokens, retries and cost where known. Establish a repeatable v0.12.27 baseline. |
| v0.12.29 | Context selection | Prioritize the objective, user constraints, relevant page elements and unresolved checks. Keep omitted information available for retrieval. |
| v0.12.30 | Page changes | Send changed elements when sufficient. Refresh the full observation after navigation, stale references or uncertain changes. |
| v0.12.31 | Context and memory | Improve compaction, duplicate removal, retrieval and provider-supported prompt caching. Preserve corrections and verified progress. |

### Phase 2 — Faster execution

| Version | Focus | Planned result |
| --- | --- | --- |
| v0.12.32 | Adaptive API scheduling | Replace the fixed 1.2-second cloud delay with scheduling based on observed capacity, response headers and throttling. |
| v0.12.33 | Dynamic concurrency | Adjust independent reads to browser capacity instead of fixed groups of three in Agent or six in Turbo. Keep writes ordered. |
| v0.12.34 | Conditional action sequences | Execute dependent steps locally when each prerequisite is verified. Interrupt the sequence if the page or target changes. |
| v0.12.35 | Local execution | Handle predictable waits, scrolling, field checks and duplicate observations without unnecessary model calls. |

### Phase 3 — Continuous execution and recovery

| Version | Focus | Planned result |
| --- | --- | --- |
| v0.12.36 | Error-specific retries | Distinguish transient failures from permanent errors and uncertain delivery. Bound retries by error type and observed progress. |
| v0.12.37 | Pause and resume | Preserve progress during rate limits, network loss and provider outages. Respect provider cooldowns, including waits longer than 30 seconds. |
| v0.12.38 | Persistent checkpoints | Restore completed steps and remaining work after a worker or browser restart. Revalidate the tab, document, permissions and model destination before resuming. |
| v0.12.39 | Progress detection | Replace the fixed eight-turn inactivity cutoff with evidence of progress, repeated actions and recurring failures. Retain a safeguard against runaway loops. |
| v0.12.40 | Replanning | Try a materially different route when a step fails. Preserve completed work, task scope and the latest user instructions. |

### Phase 4 — Page understanding and model capabilities

| Version | Focus | Planned result |
| --- | --- | --- |
| v0.12.41 | Adaptive vision | Prefer structured text when sufficient. Use masked screenshots for visual tasks, charts and ambiguous layouts when the model supports images. |
| v0.12.42 | Large-page Chat | Retrieve relevant sections beyond the initial 32,000-character excerpt in bounded requests. Keep Chat read-only and tied to the current page. |
| v0.12.43 | Model adaptation | Adjust context size, tool descriptions and execution strategy to model capabilities while keeping permission checks consistent. |
| v0.12.44 | Provider resource management | Track available quota signals, latency and optional user spending limits. Treat missing quota information as unknown. |

### Phase 5 — Testing and release

| Version | Focus | Planned result |
| --- | --- | --- |
| v0.12.45 | Regression testing | Exercise all modes, site restrictions, Stop, protected steps, stale targets and recovery paths. |
| v0.12.46 | Real-browser testing | Load the extension in Chrome and exercise long tasks, interruptions, restarts and complex pages from the side panel. Verify the resulting page state. |
| v0.12.47 | Model benchmarks | Run equivalent tasks on free-tier, paid, high-capacity and local endpoints. Report failures, throttling and skipped checks. |
| v0.12.48 | Optimization and fixes | Address measured bottlenecks and regressions. Repeat affected benchmarks against v0.12.27. |
| v0.12.49 | Release candidate | Review security, privacy, compatibility, documentation, package contents and remaining limitations. |
| **v0.13.0** | **Stable release** | Publish the verified extension and release notes after the acceptance criteria pass and release approval is given. |

## Expected behavior

| Area | v0.12.27 baseline | v0.13.0 target |
| --- | --- | --- |
| Cloud scheduling | Fixed minimum interval between browser-agent model turns | Use available capacity while honoring provider limits |
| Page context | Bounded excerpts, compaction and shared reads | Select relevant content, send changes and retrieve omitted details when needed |
| Browser work | Fixed read groups and ordered actions | Adapt read concurrency and verify each dependent action locally |
| Recovery | Limited retry waits and manual continuation after interruptions | Checkpoint, pause and resume safe work automatically |
| Long tasks | Eight-turn inactivity safeguard | Continue while progress is verifiable and stop futile retries |
| Permissions | Read-only Chat, reviewed Agent, automatic Turbo | Preserve mode boundaries during execution and recovery |

## Rules for every milestone

- Start from the latest verified source. Keep development work on the development branch until release approval.
- Test each milestone before advancing. Update the relevant guides and record verification results.
- Preserve Stop, blocked sites, explicit review rules and manual handling of recognized payments, card details, passwords and one-time codes.
- Never replay a potentially delivered action just because its response was lost. Check the destination first. If the result cannot be established, preserve the checkpoint and report the uncertainty.
- Keep user-defined spending and safety limits in force. Stop when the user cancels. Pause for a required handover or a temporary outage. Report a genuine blocker when safe recovery is exhausted.

## How to judge the result

Compare equivalent tasks with the same model, mode, browser, permissions and starting state. Include failed and interrupted runs so a reduction in completed work cannot appear as an efficiency gain.

- Compare verified completion rate, elapsed time, model calls and tokens per successful task. Report cost only when pricing and usage are available.
- Check that token savings preserve task accuracy and user constraints. Require zero duplicate consequential actions in recovery tests.
- Record offline, real-browser and live-provider results separately. Document untested conditions and unresolved failures before release.

[Performance and measurement](PERFORMANCE_OPTIMIZATIONS.md) · [Architecture](BLUEPRINT.md) · [Security](SECURITY.md) · [Contributing](CONTRIBUTING.md) · [Project overview](README.md)
