# Privacy Policy for Mars

Mars is an open-source browser extension for Chrome and Edge maintained by **Yashwanth H M**. This page explains where its AI requests go, what its browser permissions allow, and what it stores.

## What gets sent to a model

Mars runs in your browser and does not require a Mars account or use a Mars-operated backend for model requests. It connects directly to the endpoint you configure.

- **Cloud models:** Mars sends your prompts and relevant page content, such as text and page outlines, to your chosen provider. If you use a feature that sends screenshots or records voice for transcription, the corresponding image or audio can also be sent to the provider configured for that feature. That provider’s terms and privacy policy apply.
- **Local models:** If you point Mars to a model running on your computer, those model requests stay on your computer. A custom endpoint hosted elsewhere is not on-device, even if it uses an OpenAI-compatible API. Ordinary website traffic and any separately configured cloud features still work independently of the model endpoint you choose.

## Browser permissions

Mars uses Chrome’s debugger and requests broad site access so it can inspect pages, navigate, and perform actions in the tabs involved in a task. Only use it on pages you’re comfortable exposing to the provider you configured. Avoid using a cloud model on pages with sensitive content unless you have permission and understand how the provider handles it.

## Keys and diagnostics

Provider API keys are saved in browser-local extension storage. Mars does not add its own encryption layer. The key is used to authenticate direct requests to the provider you configured.

Diagnostic logs are stored in the browser and can be exported. They may include prompts, page excerpts or outlines, and details of actions. Review an export for private information before sharing it.

See the [Security Policy](SECURITY.md) for reporting instructions.
