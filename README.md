# Mars — Autonomous Browser Intelligence

Private development checkpoint 0.12.27 built from the private 0.12.26 snapshot based on [Mars-browser-agent](https://github.com/Yashwanth-H-M/Mars-browser-agent) at acfe2390c968b6bbb6d8826b6485ac8c37502d82. The extension uses a model to plan, inspect pages, call browser tools and check outcomes. Use it only on public test pages in a separate Chrome profile without sensitive accounts. This is not a production release.

## Start

1. Extract the **WXT extension ZIP**. In Chrome 125 or newer, go to chrome://extensions, enable Developer mode and use Load unpacked on the folder containing manifest.json. The source ZIP is for development.
2. Follow Welcome → Model. Choose a provider, enter your own API key or start a local tool-calling model. Use Find models, select your model and test tool calling. Cloud tests can use multiple API requests and incur charges. Never paste credentials into the chat. Use Settings → Providers to reconnect when the browser session ends.
3. Review Access. Allow tab grouping, notifications or downloads only if useful. Open a public test page, open Mars from the toolbar and enter a task. Attach other tabs explicitly. Test a simple summary with source citations first.
4. Chat reads the current page when you send a message. Your configured provider receives a masked excerpt and, with a vision model, a masked viewport image when available. Chat has no action tools. Switch to a fresh conversation to use browser actions.
5. Agent remains the default and reviews sensitive changes. Select Turbo for automatic execution. Turbo can submit, send, upload, save, grant website access and delete without an approval card. It skips restricted writes on Ask sites. Blocked sites remain blocked. Chrome may still require browser permissions. Handle payments, card details, passwords and one-time codes yourself. Detection can miss risks. Stop or Escape cannot undo dispatched actions.

## Data and limits

OpenAI, Anthropic, Gemini, OpenRouter, custom OpenAI-compatible servers, Ollama and LM Studio are supported by the code. Use HTTPS for trusted custom services. Local model addresses are limited to loopback, with the usual Ollama or LM Studio API path. Endpoints must support structured calls. A tool test is a compatibility check, not an assurance of accurate actions. A remote provider receives prompts and relevant page data, including images or attachments when used. Local servers may themselves forward requests. New keys use extension session storage, scoped by provider and endpoint. After a restart, key replacement, provider change or endpoint change, select a model before sharing an existing conversation again. Choosing a different destination can send that conversation’s history there. Older builds may have saved keys on disk. Use Settings → Data → Remove old keys to delete that obsolete entry separately. Revoke old keys with your provider if needed. History, settings and attachments persist locally. Settings → Data includes deletion controls.

The extension requests broad site access and debugger control. Classification and prompt defenses are fallible. Review actions and sources. Pages can change or contain hostile instructions. Avoid confidential or consequential tasks. Only browser workflows are supported. No native Excel control. No vendor performance comparison has been established.

## Model limits

Mars groups repeated tool instructions so more page content can fit. The size estimate is approximate. A small model may still run out of context or choose a wrong action. Ollama and LM Studio use a local request queue. Stop cancels pending requests, but a provider may finish work it already received. Automatic cloud pacing and provider retry limits still apply.

## Rebuild

Use Node 24 and the pinned pnpm 10.34.7. From the source directory run the following commands.

```sh
corepack pnpm install --ignore-scripts --frozen-lockfile
corepack pnpm exec wxt prepare
corepack pnpm exec tsc --noEmit
corepack pnpm exec vitest run --maxWorkers=2
corepack pnpm exec vitest run lab/__tests__ --maxWorkers=2
corepack pnpm build
```

Load dist/ unpacked. Do not enable WXT_AUTORUN_URL. Production excludes the developer RPC and test panel. Historical design notes and fixtures in the upstream repository do not describe this build. The public 0.9.0 branch at ea5cc169 passed 852 tests with four live tests skipped. This private checkpoint includes field verification, text-only Chat, scoped follow-ups and additional checks before a click activates. If a provider requests a longer delay than the automatic retry limit, Mars stops and displays how long to wait. Check the page before resuming work. When two calls share a large, successful page read in one batch, the model can receive one full observation and a reference to it. Both original results stay in the journal. During a browser task Mars records unresolved checks alongside tool results. Resume retains those checks and the remaining turn budget. Continue after a turn limit grants another budget. If the page changes or a step remains uncertain, review the returned draft and inspect the page before continuing. Its separate evidence archive records the checks for this version. Native Chromium, actual browser worker/CDP behavior, live model inference, remaining dialog/accessibility checks, and competitive benchmarks are not verified. The current stable release and website download are unchanged.
