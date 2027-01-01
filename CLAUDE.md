<img src="public/mars.svg" width="44" height="44" alt="Mars" />

# Mars guidance for Claude Code

@AGENTS.md

Use [AGENTS.md](AGENTS.md) as the shared project guidance. It covers browser control, mode permissions, data handling and verification. Follow the [contributor workflow](CONTRIBUTING.md) for setup and tests.

For **v0.12.28**, trace Chat from the [worker](src/extension/run-manager.ts) through [page capture](src/extension/chat-page.ts). For Agent and Turbo, trace the [agent loop](src/agent/loop.ts) through the [permission gate](src/browser-control/core/interaction/gate.ts). Check [the mode table](SECURITY.md#how-actions-are-handled) before changing behavior.

When reporting results, separate offline tests, real browser checks and live model calls. See [current verification status](README_IMPROVEMENTS.md).
