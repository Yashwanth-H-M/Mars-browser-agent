<div align="center">
  <img src="public/mars.svg" width="104" alt="Mars" />
  <h1>Mars</h1>
  <p><strong>Autonomous Browser Intelligence</strong></p>
  <p>Turn a natural-language goal into a browser workflow. Ask about the page, guide an agent, or let Mars work through routine tasks in your own browser.</p>
  <p><a href="https://github.com/Yashwanth-H-M/Mars-browser-agent/releases/download/v0.12.28/Mars-0.12.28-WXT.zip?download=1"><strong>⬇ Download Mars v0.12.28 — Extension ZIP</strong></a></p>
  <p><a href="#quick-start">Quick start</a> · <a href="https://github.com/Yashwanth-H-M/Mars-browser-agent/releases/tag/v0.12.28">Release notes</a> · <a href="SECURITY.md">Security</a> · <a href="PRIVACY.md">Privacy</a> · <a href="LICENSE">Apache-2.0</a></p>
  <p><strong>v0.12.28 · Stable release · Chrome 125+ · Bring your own model</strong></p>
</div>

> [!IMPORTANT]
> **v0.12.28** brings the website logo to the extension and documentation. Turbo can make real changes without routine approval prompts. Review the [security guidance](SECURITY.md) before enabling it.

## From intention to action

Mars is an open-source, extension-first browser agent. It connects your chosen model with the browser side panel, structured browser tools, and an observe–act–verify loop. You stay in the browser rather than running a separate desktop automation service.

| Capability                   | What it means                                                                                              |
| ---------------------------- | ---------------------------------------------------------------------------------------------------------- |
| **Page-aware chat**          | Ask questions about a fresh view of the active page without giving Chat tools to modify it.                |
| **Multi-step browser tasks** | Navigate, inspect pages, interact with controls, and gather evidence across tabs.                          |
| **Visual interactions**      | Use supported gestures, sliders and recognized drawing surfaces when page structure alone is insufficient. |
| **Your choice of AI**        | Connect supported hosted providers or a local model with compatible tool calling.                          |
| **Observable outcomes**      | View task progress, failures and detailed redacted logs; inspect uncertain actions before retrying.        |

## Three modes, one workspace

| Chat                                            | Agent                                                                       | Turbo                                                            |
| ----------------------------------------------- | --------------------------------------------------------------------------- | ---------------------------------------------------------------- |
| Read-only answers about the current page.       | Browser tools with review for classified changes and uncertain controls.    | Autonomous execution without routine Mars approval cards.        |
| Ask “Which plan has the highest storage limit?” | Try “Fill this sample form with fictional details; stop before submitting.” | Try “Filter a disposable sample inventory and save the results.” |

Agent is the initial default. Turbo can send, publish, delete, grant website access, upload attachments and save files. Recognized payments, card details, passwords and one-time codes stay manual, but detection can miss protected controls. Stop or Escape can interrupt a run; neither can undo an already completed action.

## Quick start

1. **[Download the extension ZIP](https://github.com/Yashwanth-H-M/Mars-browser-agent/releases/download/v0.12.28/Mars-0.12.28-WXT.zip?download=1)**, then extract it. The extension's `manifest.json` is at the extracted folder's root.
2. Open `chrome://extensions` in Chrome 125+, enable **Developer mode**, and select **Load unpacked**.
3. Choose the extracted folder. Confirm Mars shows version **0.12.28** and pin the extension to your toolbar.
4. Open **Welcome → Model** or **Settings → Providers**. Select your provider, enter your own key (or start your local model), choose **Find models**, and select a model.
5. Open a public, non-sensitive page. Start in Chat, then test Agent or Turbo on a disposable browser fixture.

The extension ZIP contains the compiled Manifest V3 build. Verify it against this SHA-256 checksum.

```text
8c249db4572b46f360dfc993aa01aa714a7508b22024a6850c9732b939f68c89
```

## Connect your preferred AI

| Hosted providers                                                                  | Local providers   |
| --------------------------------------------------------------------------------- | ----------------- |
| OpenAI, Anthropic, Google Gemini, OpenRouter, trusted OpenAI-compatible endpoints | Ollama, LM Studio |

Use HTTPS for remote services. Local integrations expect loopback addresses; a local server may forward requests elsewhere. For Agent and Turbo, select a model that supports structured tool calling. Provider pricing, quotas and capabilities depend on your plan; Mars does not supply free API credits.

## What changed in v0.12.28

The toolbar, side panel, welcome screen, settings, notifications and documentation now share the orange Mars mark. Agent behavior and permissions are unchanged. The [release workflow](https://github.com/Yashwanth-H-M/Mars-browser-agent/actions/runs/53078078326) checks formatting, lint, types, offline tests, the ZIP manifest and logo assets. Live providers and native browser acceptance were not retested for this update.

## Previous release v0.12.27

- Page-aware, read-only Chat with fresh snapshots for new requests.
- Automatic Turbo execution for authorized tasks, with explicit site rules and recognized protected-action handling.
- Improvements to provider reliability, agent recovery, structured tool interactions, and the interface from the merged development branch.
- Documentation and issue forms updated to distinguish verified behavior from open tests.

**Verification:** [GitHub CI passed](https://github.com/Yashwanth-H-M/Mars-browser-agent/actions/runs/52961971260), and the packaged build's offline suite passed 1,171 tests. The maintainer confirmed acceptance testing was complete and signed off the release on December 31, 2026. Four live-provider checks were skipped in the recorded CI run; no separate per-provider results or comparative benchmark figures are published here. See [Changes and verification](README_IMPROVEMENTS.md).

## Permissions and privacy

Mars uses browser permissions to inspect and interact with pages. In **Settings → Permissions**, Block excludes a site from browser tasks and Chat captures. An explicit Ask rule makes Turbo skip actions that require review there. Chrome still controls its own permissions.

Chat can send page title, address without query or fragment, a masked text excerpt, and a masked viewport image (when supported) to your selected model. Masking has limits. Use only pages you are comfortable sharing, and review [Privacy](PRIVACY.md) and [Security](SECURITY.md) before enabling automation on sensitive sites.

## Build from source

Use Node.js 24.16.0 or newer in the 24.x series and Corepack with the pinned pnpm 10.34.7.

```sh
git clone https://github.com/Yashwanth-H-M/Mars-browser-agent.git
cd Mars-browser-agent
corepack pnpm install --frozen-lockfile
corepack pnpm build
```

Load `dist/` as an unpacked extension. To produce a distributable archive, run `corepack pnpm zip`. The output is `dist-zip/mars-0.12.28.zip`. Leave `WXT_AUTORUN_URL` unset for both commands.

## Troubleshooting

| Symptom                         | What to check                                                                                                                              |
| ------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------ |
| Chat cannot see the page        | Use a normal web page; keep it active, check Block rules and other tasks.                                                                  |
| Model unavailable after restart | Reconnect the key in Providers and reselect the model. Start a fresh conversation before switching providers if you want separate history. |
| A file was not saved            | Check Chrome's downloads permission.                                                                                                       |
| Provider rate limit             | Wait for the indicated delay, then inspect the page before resuming.                                                                       |
| Unknown action outcome          | Inspect the destination before retrying. Repeating an uncertain click can duplicate an order or message.                                   |

## Project documentation

- [Architecture](BLUEPRINT.md) — request flow, browser control and model calls.
- [Performance](PERFORMANCE_OPTIMIZATIONS.md) — batching, context limits and measurement.
- [Changes and verification](README_IMPROVEMENTS.md) — release evidence and pending checks.
- [Contributing](CONTRIBUTING.md) — setup, CI and fixture tests.
- [Privacy](PRIVACY.md) and [Security](SECURITY.md) — data handling and responsible reporting.
- [Coding guidance](AGENTS.md) — project conventions for contributors.

Mars works inside the browser; it does not control native desktop applications.

Built by [Yashwanth H M](https://github.com/Yashwanth-H-M). Licensed under [Apache-2.0](LICENSE).
