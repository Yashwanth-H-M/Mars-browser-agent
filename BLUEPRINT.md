<img src="public/mars.svg" width="44" height="44" alt="Mars" />

# Mars v0.12.29 architecture

Mars is a Manifest V3 extension. The side panel displays a conversation. The background service worker owns the run. The model proposes steps, and the browser layer checks and executes supported actions.

## Request paths

```mermaid
flowchart TD
    Panel[Side panel] -->|Typed commands| Worker[RunManager]
    Worker -->|Chat| Capture[Temporary read-only observation]
    Capture -->|Masked page context| Chat[Single Chat request]
    Chat --> Provider[Selected model endpoint]
    Worker -->|Agent or Turbo| Loop[AgentLoop]
    Loop <--> Provider
    Loop -->|Tool calls| Session[Scoped browser session]
    Session --> Gate[Policy and target checks]
    Gate --> Browser[Chrome debugger and tabs]
    Browser -->|Observations and receipts| Loop
    Worker <--> Store[Conversation database and settings]
    Worker -->|Events| Panel
```

The diagram shows the two model paths. Chat uses the same deterministic observation layer in a short-lived session. It exposes no browser tools to the model.

## Panel and tab ownership

Chrome opens one [side panel](src/extension/panel.ts) per window on a user gesture. The [active tab watcher](src/side-panel/active-tab.ts) follows that window. When its active tab changes, the panel subscribes to the conversation that [TabScope](src/extension/bindings.ts) assigns to the tab. Group membership alone grants no access. Switching tabs replaces the composer view, which can clear an unsent draft. Closing the panel leaves the worker in control of the run.

## From the panel to a request

1. [The panel](src/side-panel/App.tsx) sends commands using the [UI protocol](src/ui/protocol.ts). [RunManager](src/extension/run-manager.ts) binds them to the conversation, tab and model destination.
2. For **Chat**, [captureChatPage](src/extension/chat-page.ts) checks activity, site policy, URL and document identity, reads masked Markdown, and optionally captures the viewport. It closes the temporary session and rechecks the page. [runChat](src/agent/run.ts) includes this observation only in the current request.
3. For **Agent and Turbo**, [the session adapter](src/extension/agent-session.ts) restricts file sources and passes a scoped layer to [AgentLoop](src/agent/loop.ts). A conversation has one active loop. Queued user messages remain bound to their conversation.
4. [The model gateway](src/llm/) handles provider configuration, capabilities, streaming, request limits and retries. The loop validates tools before dispatch. It records results and emits progress to the panel.

## Where behavior is decided

| Concern | Source | Responsibility |
| --- | --- | --- |
| Mode selection | [Settings](src/store/settings.ts) and [menu](src/ui/mode-menu.tsx) | Map Chat, Agent and Turbo to `chat`, `ask` and `auto`. Agent is the fresh-install default. |
| Instructions | [Mission](src/agent/mission.ts), [prompt assembly](src/agent/prompt.ts), [worker](src/extension/run-manager.ts) | Compose mode instructions, untrusted-content rules, language and user preferences. The worker supplies the live Chat instructions. |
| Tool availability | [Tools](src/agent/tools.ts) and [loop](src/agent/loop.ts) | Apply capability filters and remove `ask_user` in Turbo. Reject a stale question at dispatch. |
| Site and action policy | [Permissions](src/extension/permissions.ts), [classification](src/browser-control/core/interaction/classify.ts), [gate](src/browser-control/core/interaction/gate.ts) | Match site rules, distinguish protected actions, and revalidate targets and mode before input. |
| Browser input | [Interaction](src/browser-control/core/interaction/) and [tools](src/browser-control/core/tools/) | Resolve a document-bound reference, check actionability, dispatch and collect evidence. |
| Completion | [Completion rules](src/agent/completion.ts) and [guards](src/agent/guards.ts) | Track unverified outcomes and prevent unsupported success claims. |
| Recovery | [Records](src/agent/records.ts), [restore](src/agent/restore.ts) and [database](src/store/db.ts) | Persist intents, results and progress. Mark interrupted calls and avoid replaying uncertain writes. |

## Browser boundary

The extension uses `chrome.debugger` for Chrome DevTools Protocol access. Puppeteer tracks frames and their sessions. Element actions use the browser identity shown in the observation. A stale or missing reference requires a new observation. The control layer has no model client.

The [perception layer](src/browser-control/core/perception/) masks recognized sensitive values. A missing mask location can prevent returning an image. Treat a successful capture as potentially private. See [data flow](PRIVACY.md).

## Example of verification

Suppose a user asks Mars to enter a quantity and submit a test form. The field value must read back correctly. A click receipt records dispatch. A changed page shows a reaction. A matching confirmation establishes the requested result. If the last step is missing, the loop retains an unresolved check. An unrelated page refresh cannot prove that the submission succeeded.

After a worker restart, the restore logic distinguishes reads from actions whose delivery is unknown. It does not automatically resend a write. Turbo interrupts an old question without answering it. Review the [mode table](SECURITY.md#how-actions-are-handled) and [test guide](CONTRIBUTING.md) when changing this path.
