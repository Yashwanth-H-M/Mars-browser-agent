# Privacy Policy for Mars

Mars is an open-source browser extension for Chrome and Edge maintained by **Yashwanth H M**. This page explains where its AI requests go, what its browser permissions allow, and what it stores.

## What gets sent to a model

Mars runs in your browser and does not require a Mars account or use a Mars-operated backend for model requests. It connects directly to the endpoint you configure.

- **Cloud models:** Mars sends your prompts and relevant page content, such as text and page outlines, to your chosen provider. If you use a feature that sends screenshots or records voice for transcription, the corresponding image or audio can also be sent to the provider configured for that feature. That provider’s terms and privacy policy apply.
- **Local models:** Mars sends local requests to a loopback address. Server software can forward those requests elsewhere. A custom endpoint hosted elsewhere is not on-device, even if it uses an OpenAI-compatible API. Ordinary website traffic and any separately configured cloud features still work independently of the model endpoint you choose.

### Page-aware Chat and automatic Turbo

Each Chat message can send a current-page excerpt, title, URL without the query or fragment, and a masked viewport image for vision models. Captures stay out of saved Chat messages, though answers can quote the page. Switching pages can change what the next request shares. Masking is imperfect. Only use Chat on pages you are comfortable sharing with the chosen provider. Block sensitive sites in Settings → Permissions.

Turbo can submit, send, grant website access, delete, upload conversation attachments and save files without asking. Use Agent when you want review. Chrome still controls extension permissions.

## Browser permissions

Mars uses Chrome’s debugger and requests broad site access so it can inspect pages, navigate, and perform actions in the tabs involved in a task. Only use it on pages you’re comfortable exposing to the provider you configured. Avoid using a cloud model on pages with sensitive content unless you have permission and understand how the provider handles it.

## Keys and diagnostics

New keys use extension session storage and expire when the browser session ends. Each is scoped to its provider profile, type and address. Keys from earlier builds may remain in local storage. Settings → Data → Remove old keys deletes that legacy entry without reading the values or clearing current session keys. This does not revoke credentials or guarantee forensic erasure. Revoke at the provider if exposure is suspected. Choosing a new model for an existing conversation can forward earlier messages, page details and attachments to that model. Use a new conversation to keep this history separate.

Diagnostic logs are stored in the browser and can be exported. They may include prompts, page excerpts or outlines, and details of actions. Review an export for private information before sharing it.

See the [Security Policy](SECURITY.md) for reporting instructions.
