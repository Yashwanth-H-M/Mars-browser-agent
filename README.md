<p align="center">
  <a href="https://mars-website-phi.vercel.app/"><img src="docs/images/mars.jpg" width="100%" alt="Mars — Your browser, on a mission." /></a>
</p>

<div align="center">
  <p><strong>Open-source AI agent for Chrome and Edge</strong><br />Mars reads pages, compares tabs and runs browser tasks with your choice of model.</p>
  <p>
    <a href="https://github.com/Yashwanth-H-M/Mars-browser-agent/releases/download/v0.12.29/Mars-0.12.29-WXT.zip?download=1"><img src="docs/images/download.png" width="150" alt="Download Mars for Chrome and Edge" /></a>&nbsp;
    <a href="https://mars-website-phi.vercel.app/we-asked-mars.mp4"><img src="docs/images/demo.png" width="134" alt="Watch We asked Mars about Mars, a 16-second edit of an earlier Auto mode run" /></a>
  </p>
  <p><a href="https://github.com/Yashwanth-H-M/Mars-browser-agent/releases/tag/v0.12.29"><strong>v0.12.29</strong></a> &nbsp;·&nbsp; <a href="#quick-start">Install</a> &nbsp;·&nbsp; <a href="https://mars-website-phi.vercel.app/#demo">Try it online</a> &nbsp;·&nbsp; <a href="PRIVACY.md">Privacy</a></p>
</div>

<a id="from-intention-to-action"></a>

## Give Mars a task

You have three product tabs open and a $40 budget. Choose a mode in the side panel.

<a id="three-modes-one-workspace"></a>

| Mode | Example and behavior |
| :--- | :--- |
| **Chat** | **“Does this kettle cost less than $40 with delivery?”**<br>Reads a fresh view of the active page when available. Chat can’t change the page. |
| **Agent**<br>Default | **“Compare the three tabs and add the cheapest kettle under $40 to my wishlist.”**<br>Navigates, fills forms and checks the result. Pauses for sensitive changes and uncertain controls. |
| **Turbo** | **“Save every kettle under $40 to my test list and tell me what changed.”**<br>Acts without routine approval cards. Skips actions that require review on sites set to **Ask**. |

[Try all three modes in a sample store →](https://mars-website-phi.vercel.app/#demo) No installation, API key or purchase needed.

> [!WARNING]
> **Turbo can send messages, publish, delete, upload, save files and grant website access.** Recognized payments, card details, passwords and one-time codes require you to take over. Detection can miss risky controls. Click **Stop** or press **Esc** with the panel focused to interrupt a run. Completed actions stay in effect. [Review the permission rules](SECURITY.md#how-actions-are-handled).

<a id="install"></a>

## Quick start

1. **[Download the v0.12.29 extension ZIP](https://github.com/Yashwanth-H-M/Mars-browser-agent/releases/download/v0.12.29/Mars-0.12.29-WXT.zip?download=1)** and extract it. Use the folder containing `manifest.json`.
2. **Open your extensions page.** Enter `chrome://extensions` in Chrome 125+ or `edge://extensions` in Edge. Enable **Developer mode** and select **Load unpacked**.
3. **Choose the extracted folder.** Confirm the Mars card shows **0.12.29**, then pin Mars to the toolbar.
4. **Connect a model.** Open **Welcome → Model** or **Settings → Providers**. Enter your API key or start your local server. Select **Find models** and choose a model.
5. **Try Chat on this README.** Open the Mars side panel, switch to **Chat** and ask the question below. Check the answer against the table above.

```text
Which mode pauses for sensitive changes, and what does Turbo do on sites set to Ask?
```

<details>
<summary><strong>Verify the ZIP or update an existing installation</strong></summary>

Use the compiled `Mars-0.12.29-WXT.zip` asset from the [release page](https://github.com/Yashwanth-H-M/Mars-browser-agent/releases/tag/v0.12.29). GitHub’s source archives require a build. Compare the ZIP’s SHA-256 with the [published checksum](https://github.com/Yashwanth-H-M/Mars-browser-agent/releases/download/v0.12.29/SHA256SUMS.txt).

```text
15100aff2f25b391a6355139ebbae287adb959192dd967a4dcd49776f0317407
```

To update an unpacked installation, extract the new build into your existing extension folder. Select **Reload** on the Mars card and check the version.

</details>

## See Mars at work

**How much longer does a single rotation take on Mars than on Earth?** Mars read NASA’s Earth page, switched to the Mars tab and opened the “Orbit and Rotation” section.

<p align="center">
  <a href="https://mars-website-phi.vercel.app/we-asked-mars.mp4"><img src="docs/images/we-asked-mars.webp" width="416" alt="We asked Mars about Mars. Play the NASA comparison." /></a><br />
  <a href="https://mars-website-phi.vercel.app/we-asked-mars.mp4"><strong>▶ Watch “We asked Mars about Mars”</strong></a> &nbsp;·&nbsp; 0:16 &nbsp;·&nbsp; <a href="docs/media/we-asked-mars.mp4">MP4 on GitHub</a><br />
  <sub>Recorded in Auto mode on an earlier build · 48-second run edited to 16 seconds</sub>
</p>

**About 42 minutes.** NASA’s rounded figures give 24.6 hours for Mars and 23.9 hours for Earth. Mars converted the 0.7-hour difference to minutes.

You can follow each step in the side panel and inspect a redacted log if a step fails. Mars checks which controls it can use and verifies the result after each action. Its browser controls also support sliders, gestures and drawing on selected surfaces.

[Follow a request through the code →](BLUEPRINT.md)

## Connect your preferred AI

| Where it runs | Options |
| :--- | :--- |
| **Cloud** | OpenAI, Anthropic, Google Gemini, OpenRouter or a trusted OpenAI-compatible HTTPS endpoint |
| **Local** | Ollama or LM Studio on a loopback address |

Choose a model with **structured tool calling** for Agent and Turbo. For questions about what’s visible on screen, choose a model with vision support. Mars is free and open source. Your provider sets API prices and usage limits. Mars includes no API credits.

## Permissions and privacy

- **Choose the sites Mars can use.** In **Settings → Permissions**, use **Block** to exclude a site from tasks and Chat captures. Chrome controls extension permissions separately.
- **Check what you share.** Chat can send the page title, address without query or fragment, masked text and a masked viewport image to your model. Masking can miss private details. A local server can forward requests elsewhere.
- **Start with public pages.** Mars uses broad site access and the browser debugger. Try automation in a separate profile with disposable data before using a real account.

[Privacy guide](PRIVACY.md) · [Security policy](SECURITY.md) · [Report a vulnerability](SECURITY.md#report-a-vulnerability)

## Troubleshooting

<details>
<summary><strong>Chat can’t see the page</strong></summary>

Keep a regular web page active, check whether the site is blocked and wait for any task using the tab to finish. Send a new message to capture a fresh view.

</details>

<details>
<summary><strong>My model is missing or rate-limited</strong></summary>

After a restart, reconnect your key in **Settings → Providers** and select the model again. Start a new conversation if you want separate history when switching providers. For a rate limit, wait for the provider’s indicated delay and inspect the page before resuming.

</details>

<details>
<summary><strong>A file is missing or an action has an uncertain result</strong></summary>

Check the browser’s downloads permission and download history. Inspect the destination before trying again. Repeating a click can send a second message or place a duplicate order.

</details>

## Build from source

Use Node.js **24.16.0 or later in the 24.x line** and Corepack with the pinned **pnpm 10.34.7**.

```sh
git clone https://github.com/Yashwanth-H-M/Mars-browser-agent.git
cd Mars-browser-agent
corepack pnpm install --frozen-lockfile
corepack pnpm build
```

Load `dist/` as an unpacked extension. Run `corepack pnpm zip` to create `dist-zip/mars-0.12.29.zip`. Leave `WXT_AUTORUN_URL` unset for both builds.

## Project documentation

| For | Start here |
| :--- | :--- |
| Understanding the code | [Architecture](BLUEPRINT.md) · [Performance and resource limits](PERFORMANCE_OPTIMIZATIONS.md) |
| Contributing | [Setup and testing](CONTRIBUTING.md) · [Coding guidance](AGENTS.md) · [Issues](https://github.com/Yashwanth-H-M/Mars-browser-agent/issues) |
| Checking a release | [v0.12.29 verification](README_IMPROVEMENTS.md) · [Release notes](releases/v0.12.29-notes.md) · [CI results](https://github.com/Yashwanth-H-M/Mars-browser-agent/actions/runs/53108534623) · [Release history](https://github.com/Yashwanth-H-M/Mars-browser-agent/releases) |

<details>
<summary><strong>What changed in v0.12.29</strong></summary>

**One panel per window.** Open Mars once. Switching between tabs assigned to the same task follows its conversation and status. Other tabs show their own context. Switching can clear an unsent draft. Closing the panel keeps it closed until you open it again.

**Longer Turbo runs.** Turbo no longer inherits the old unmarked eight-turn cap. Resumed runs without a fixed limit ignore stale counters. Explicit custom limits still apply. Set **Settings → General → Turn limit → None** to remove one. Mars still pauses after eight turns without verified progress or new evidence.

The [release workflow](https://github.com/Yashwanth-H-M/Mars-browser-agent/actions/runs/53108534684) checked the ZIP, side panel manifest, icons and public download. Native tab switching and live model calls were outside those automated checks.

[Previous release v0.12.28](https://github.com/Yashwanth-H-M/Mars-browser-agent/releases/tag/v0.12.28) · [v0.12.27 verification](README_IMPROVEMENTS.md#mars-v01227-changes-and-verification)

</details>

---

<p align="center">
  <a href="https://mars-website-phi.vercel.app/"><img src="public/mars.svg" width="38" alt="Mars" /></a><br />
  Built by <a href="https://github.com/Yashwanth-H-M"><strong>Yashwanth H M</strong></a> · <a href="LICENSE">Apache 2.0</a> · <a href="https://mars-website-phi.vercel.app/">Mars website</a><br />
  <sub>Planet relief data from <a href="https://svs.gsfc.nasa.gov/4436/">NASA’s Scientific Visualization Studio</a></sub>
</p>
