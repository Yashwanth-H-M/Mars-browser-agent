<img src="public/mars.svg" width="44" height="44" alt="Mars" />

# Mars privacy guide

Mars v0.12.29 runs as a browser extension. It does not require a Mars account. The model or transcription service you select can receive data from your browser. Review your provider’s retention and training terms before using a private page.

## What leaves the browser

| When you use | What can be sent | Destination |
| --- | --- | --- |
| Chat | Your question, conversation text, page title, page address without its query or fragment, and a masked page excerpt. A vision model can also receive a masked viewport image. | The selected model endpoint |
| Agent or Turbo | Your task, relevant history, settings that shape the prompt, tool results, page content, addresses, screenshots and relevant attachments | The selected model endpoint |
| Browser actions | Search terms, form entries, messages, published content or attached files used in the task | The website receiving the action |
| Voice input | Recorded audio for transcription when you use that feature | The configured transcription service |
| Model discovery and tests | Authenticated model-list or test requests, depending on the provider | The endpoint being configured |

A cloud provider can receive data outside your device. Ollama and LM Studio integrations use loopback addresses. Check the local server’s configuration because it may forward requests. A remote OpenAI-compatible endpoint can also receive your data. Ordinary site traffic and separately configured voice services remain independent of the model selection.

## How Chat reads a page

Each message can trigger a fresh capture from the active web tab associated with the panel. Mars checks the site policy and document identity. If the tab is unavailable, blocked, busy or changes during capture, Chat can answer from the conversation alone.

The excerpt is limited to **32,000 characters** and may be shorter for a small model context. The screenshot, when available, covers the viewport. Captures are attached to the current request in memory. Mars does not append these raw captures to saved Chat messages, but an answer can quote the page and become part of history.

Masking can miss private information in ordinary text, titles, URL paths and images. Switching pages changes what the next message can share. Use **Settings → Permissions → Block** for sensitive sites. Blocking future access cannot recall data already transmitted.

## What stays in the browser

- **New API keys** use extension session storage, scoped to the provider configuration. Reconnect after the browser session ends. Older builds may have left keys in persistent storage. **Settings → Data → Remove old keys** removes that legacy entry independently of current session keys. Revoke exposed credentials with the provider.
- **Conversation history and attachments** persist locally. Browser tasks can record page details, tool results and task progress. Selecting another model for an existing conversation can forward prior content to a different service. Start a new conversation to keep histories separate.
- **Preferences and site rules** persist across sessions. Review the deletion controls under **Settings → Data**. Removing local data does not delete files already downloaded, site changes or copies held by a provider.
- **Diagnostic exports** can include prompts, page text, URLs and action details. Inspect and redact them before sharing. Do not attach raw exports to public issues.

## Permissions and optional reporting

The product requests broad host access, debugger access and other [manifest permissions](src/ui/manifest-permissions.ts). Optional permissions cover tab groups, notifications, downloads and opening downloads. Microphone access is separate. Turbo can act without a Mars review card. See [Security](SECURITY.md) before enabling it.

The [default settings](src/store/settings.ts) turn daily activity reporting and usage counts off. Upgrades may retain an earlier choice. Review both switches under **Settings → Data → Privacy**. In a production build configured with a PostHog destination, enabled reporting can send daily activity flags, environment information and aggregate usage or error counts. The [payload definitions](src/extension/analytics-payload.ts) and [worker](src/extension/analytics.ts) describe the fields and sending conditions. The build needs a configured destination to send production analytics.

[Back to setup](README.md) · [Report a vulnerability](SECURITY.md#report-a-vulnerability)
