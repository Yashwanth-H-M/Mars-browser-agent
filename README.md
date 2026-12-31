# Mars browser agent

Mars is an open-source Chrome extension for asking questions about a page and carrying out browser tasks from the side panel. You choose the model and decide how much review you want.

**v0.12.27 is on the main branch for testing.** The [code checks passed](https://github.com/Yashwanth-H-M/Mars-browser-agent/actions/runs/52939321736). Real-browser and live-provider validation remain open. The ZIPs in [releases](releases/) are older builds. Check the version in [package.json](package.json) before installing.

[Choose a mode](#choose-a-mode) · [Install](#install) · [Privacy](PRIVACY.md) · [Security](SECURITY.md) · [What changed](README_IMPROVEMENTS.md)

## Choose a mode

| Mode | What Mars can do | Try it on a public test page |
| --- | --- | --- |
| **Chat** | Answer questions using a fresh view of the current page. It has no tools to change the page. | “Which plan has the highest storage limit? Quote the row.” |
| **Agent** | Browse and use ordinary controls. Ask for review on classified changes and uncertain controls. This is the initial default. | “Fill in this sample form with fictional details. Stop before submitting.” |
| **Turbo** | Carry out a task without routine Mars approval cards. It can send, publish, delete, grant website access, upload attachments and save files. | “Filter the sample inventory to in-stock rows and save them as a CSV.” |

**Before using Turbo**, check the selected tab and use a disposable browser profile. You handle recognized payments, card details, passwords and one-time codes. Mars can miss a protected action, especially on an unfamiliar or poorly labelled page. **Stop** or **Escape** with the panel focused can interrupt a run. They cannot undo an action already sent.

In **Settings → Permissions**, Block excludes a site from browser tasks and Chat captures. An explicit Ask rule makes Turbo skip actions that require review there. Chrome still controls its own permissions. See the [permission guide](SECURITY.md#how-actions-are-handled) for details.

## Install

Use Chrome 125 or newer in a separate profile without sensitive accounts or saved cards.

### From a built extension ZIP

1. Extract the v0.12.27 extension ZIP. Locate the folder containing `manifest.json`. GitHub’s **Download ZIP** contains source files and requires the build steps below.
2. Open `chrome://extensions`, enable **Developer mode**, choose **Load unpacked** and select that folder.
3. Check that the Mars card shows **0.12.27**. After rebuilding in the same folder, click **Reload**.

### From source

Use Node.js 24.16.0 or later in the 24.x series and Corepack with the pinned pnpm 10.34.7.

```sh
git clone https://github.com/Yashwanth-H-M/Mars-browser-agent.git
cd Mars-browser-agent
corepack pnpm install --frozen-lockfile
corepack pnpm build
```

Load `dist/` unpacked. To produce a distributable archive, run `corepack pnpm zip`. The output is `dist-zip/mars-0.12.27.zip`. Leave `WXT_AUTORUN_URL` unset for both commands.

## Connect a model

1. Open **Welcome → Model** or **Settings → Providers**. Choose OpenAI, Anthropic, Google Gemini, OpenRouter, a trusted OpenAI-compatible endpoint, Ollama or LM Studio.
2. Enter a provider key in settings or start your local model server. Use HTTPS for remote services. The local integrations expect a loopback address. A local server can forward requests elsewhere.
3. Choose **Find models** and select a model. For Agent and Turbo, test structured tool calling. A cloud test can make billable requests.
4. Open a public page and click the Mars toolbar icon. Try Chat first. Switching between Chat and a browser task starts a new conversation.

Chat can send the page title, address without query or fragment, and a masked text excerpt to the selected model. A vision model can also receive a masked image of the visible area. Masking has limits. Only send a message on a page you are comfortable sharing. See [what Mars stores and sends](PRIVACY.md).

## If a task stops

| Symptom | What to check |
| --- | --- |
| Chat cannot see the page | Use a normal web page. Keep the tab active during capture. Check Block rules, other active tasks and whether the page changed. Long pages can be truncated. |
| The model is unavailable after a restart | Reconnect the key in Providers and reselect the model. Start a fresh conversation before changing providers if you want to keep history separate. |
| A file was not saved | Check Chrome’s downloads permission. Turbo reports a failed save when permission is missing. |
| A provider limits requests | Wait for the indicated delay. Check the page before resuming an interrupted action. |
| A change has an unknown outcome | Inspect the destination before retrying. A second click could duplicate an order or message. |

## Project guides

- [Development roadmap](ROADMAP.md) lists the proposed milestones from v0.12.27 to v0.13.0.
- [Changes and verification](README_IMPROVEMENTS.md) covers what was tested and what is pending.
- [Architecture](BLUEPRINT.md) traces a request from the panel to the browser and model.
- [Performance](PERFORMANCE_OPTIMIZATIONS.md) explains batching, context limits and measurement.
- [Contributing](CONTRIBUTING.md) includes development, CI and browser fixture commands.
- [Coding guidance](AGENTS.md) and [Claude Code entry point](CLAUDE.md) describe project conventions.

Mars operates inside the browser. It cannot drive native desktop applications. The source is licensed under [Apache 2.0](LICENSE).
