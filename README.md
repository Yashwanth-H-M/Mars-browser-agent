# Mars — Autonomous Browser Intelligence

Development version 0.12.9 based on [Mars-browser-agent](https://github.com/Yashwanth-H-M/Mars-browser-agent) at acfe2390c968b6bbb6d8826b6485ac8c37502d82. The extension uses a model to plan, inspect pages, call browser tools and check outcomes. Use it only on public test pages in a separate Chrome profile without sensitive accounts. This is not a production release.

## Start

1. Build this branch with the commands below. In a separate Chrome 125+ test profile, open `chrome://extensions`, enable Developer mode and choose **Load unpacked**. Select `dist/`, the folder containing `manifest.json`. A GitHub source archive cannot be loaded directly.
2. Follow Welcome → Model. Choose a provider, enter your own API key or start a local tool-calling model. Use Find models, select your model and test tool calling. Cloud tests can use multiple API requests and incur charges. Never paste credentials into the chat. Use Settings → Providers to reconnect when the browser session ends.
3. Review Access. Allow tab grouping, notifications or downloads only if useful. Open a public test page, open Mars from the toolbar and enter a task. Attach other tabs explicitly. Test a simple summary with source citations first.
4. Chat sends the conversation text to the configured model without browser tools. Start a new conversation to switch between Chat and a browser task. Agent handles routine work directly. Turbo permits wider independent read batches. Both require approval for classified submissions, deletions, file saves and uploads. Unrecognized control activations also ask once per action. Answer page confirmations yourself. A website can still attach unexpected behavior to a normal link, field or search control. Take over payments, consent and sign-in. Stop with the stop button or Escape when the panel has focus. Stop cannot undo a dispatched action. If delivery is uncertain, verify the change yourself before starting another request.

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

Leave `WXT_AUTORUN_URL` unset. The ordinary build excludes the developer RPC and test panel. Historical design notes and fixtures describe earlier experiments.

## Verification status

The 0.12.9 source passed 951 offline tests. Four live-provider tests were skipped. TypeScript and the normal WXT build passed. Tests use scripted model responses and simulated browser events where indicated.

An unrelated page read cannot verify a pending write. For forms, a submit click alone leaves submission unverified. A matching page condition can show a visible change. Server acceptance requires separate evidence. If an action is uncertain, inspect the page before retrying. Stop can arrive while an input is in flight.

Native Chrome and Edge behavior, worker restart, live providers, keyboard and screen reader workflows, and performance against other browser agents still require validation. Use this development version for evaluation on disposable test data only.
