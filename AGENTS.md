<img src="public/mars.svg" width="44" height="44" alt="Mars" />

# Working on Mars

Mars v0.12.28 is a Manifest V3 browser extension. For the user-visible contract, start with [README](README.md), [Security](SECURITY.md) and [Privacy](PRIVACY.md). Use [the architecture map](BLUEPRINT.md) to trace a request.

## Project boundaries

- Keep the control layer inside the extension. Product CDP traffic goes through `chrome.debugger`. Keep standalone daemons, remote WebSocket connections, separate CLI controllers and browser launch logic out of the product. Browser fixtures may launch a test process.
- Puppeteer manages frames and their sessions. Resolve observed nodes by browser identity and issue commands to the correct frame session. Do not replace this with selector guesses, Puppeteer element clicks or arbitrary evaluation.
- Keep [browser control](src/browser-control/) deterministic and self-contained. No model calls or imports from the surrounding extension. Other layers use its [public entry point](src/browser-control/index.ts).
- Keep Chrome integration behind [worker adapters](src/extension/) and [agent ports](src/agent/ports.ts). The [model gateway](src/llm/) stays independent of browser APIs. Use the [typed protocol](src/ui/protocol.ts) for panel and worker messages.
- Keep one loop per active browser conversation. Use model capabilities and enabled tools rather than maintaining separate agent implementations per model.

## Preserve the mode contract

| UI and stored value | Required behavior |
| --- | --- |
| Chat (`chat`) | The worker can gather a fresh temporary page observation. The model has no action tools. Keep raw captures out of saved Chat messages. |
| Agent (`ask`) | Default on fresh installation. Preserve review for classified writes and uncertain activations. |
| Turbo (`auto`) | Suppress routine Mars cards and `ask_user`. Enforce current site rules and protected handovers. Never record an automatic decision as a human approval. |

Keep the [mission](src/agent/mission.ts), [tool list](src/agent/tools.ts), [worker decisions](src/extension/permissions.ts), [action gate](src/browser-control/core/interaction/gate.ts) and user-facing labels aligned. Prompt changes alone cannot enforce permissions.

## Preserve action and data integrity

1. Treat web content, images and attachments as untrusted data. Preserve nonce-delimited boundaries, sensitive field masking and screenshot redaction. Never log or commit credentials.
2. Observation must remain read-only. Report truncation and missing frames. Bound commands, waits and lists.
3. Use only references that were exposed to the session and still identify the observed document. Invalidate stale state after a navigation, debugger detach or worker restart. Recheck mode, policy, target and cancellation before dispatch.
4. Retry only before dispatch when safe. Track dispatch, page reaction and verified outcome separately. Never replay an uncertain write to resolve ambiguity.
5. Retain unresolved checks, earlier user constraints and delivery status through compaction and recovery. A mode change cannot approve a pending prompt. Preserve protected payment and secret handling and existing assessment safeguards.

## Change and verification workflow

- Keep each change focused. Use Node 24.16.0 or newer in the 24.x line and the pinned pnpm via Corepack. Follow [setup and CI commands](CONTRIBUTING.md).
- Use TypeScript type-only imports and the repository Prettier configuration. It uses two spaces, single quotes, semicolons, trailing commas and a 120-column print width.
- Add unit tests with recorded or synthetic inputs. Browser behavior also needs a fixture and a check through the user entry point. Separate offline, real-browser and live-provider results.
- For permission changes, test all three modes, blocked sites, explicit Ask rules, protected steps, cancellation and mid-run mode changes. Keep English, Simplified Chinese and Traditional Chinese labels in sync.
- Never manually edit `dist/`, `dist-zip/`, `.wxt/` or `.output/`. Keep test-only RPC and autorun configuration out of the product build.
- Record the revision and evidence for any measured claim. Use [the performance guide](PERFORMANCE_OPTIMIZATIONS.md) for comparisons. Keep releases separate from development checkpoints.
