# Mars — Autonomous Browser Intelligence

Development checkpoint 0.9.0 (not a production release) based on [Mars-browser-agent](https://github.com/Yashwanth-H-M/Mars-browser-agent) at acfe2390c968b6bbb6d8826b6485ac8c37502d82. The extension uses a model to plan, inspect pages, call browser tools and check outcomes. Use it only on public test pages in a separate Chrome profile without sensitive accounts. This is not a production release.

## Start

1. Extract the **WXT extension ZIP**. In Chrome 125 or newer, go to chrome://extensions, enable Developer mode and use Load unpacked on the folder containing manifest.json. The source ZIP is for development.
2. Follow Welcome → Model. Choose a provider, enter your own API key or start a local tool-calling model. Use Find models, select your model and test tool calling. Cloud tests can use multiple API requests and incur charges. Never paste credentials into the chat. Use Settings → Providers to reconnect when the browser session ends.
3. Review Access. Allow tab grouping, notifications or downloads only if useful. Open a public test page, open Mars from the toolbar and enter a task. Attach other tabs explicitly. Test a simple summary with source citations first.
4. Agent handles routine work directly. Turbo permits wider independent read batches. Both require approval for classified submissions, deletions, file saves and uploads. Take over payments, consent and sign-in. Stop with the stop button or Escape when the panel has focus. Stop cannot undo a dispatched action.

## Data and limits

OpenAI, Anthropic, Gemini, OpenRouter, custom OpenAI-compatible servers, Ollama and LM Studio are supported by the code. Use HTTPS for trusted custom services. Local model addresses are limited to loopback, with the usual Ollama or LM Studio API path. Endpoints must support structured calls. A tool test is a compatibility check, not an assurance of accurate actions. A remote provider receives prompts and relevant page data, including images or attachments when used. Local servers may themselves forward requests. New keys use extension session storage, scoped by provider and endpoint. Previous versions' local records are not securely erased by upgrading. History, settings and attachments persist locally. Settings → Data includes deletion controls.

The extension requests broad site access and debugger control. Classification and prompt defenses are fallible. Review actions and sources. Pages can change or contain hostile instructions. Avoid confidential or consequential tasks. Only browser workflows are supported. No native Excel control. No vendor performance comparison has been established.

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

Load dist/ unpacked. Do not enable WXT_AUTORUN_URL. Production excludes the developer RPC and test panel. Historical design notes and fixtures in the upstream repository do not describe this build. This development branch contains the provider reliability and interface redesign checkpoint. Reported verification: 852 offline tests passed, four live-provider tests skipped; TypeScript and WXT build passed. Native Chromium, actual browser worker/CDP behavior, live model inference, remaining dialog/accessibility checks, and competitive benchmarks are not verified. The current stable release and website download are unchanged.
