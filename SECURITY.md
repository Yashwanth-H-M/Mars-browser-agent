# Security Policy for Mars

## Report a vulnerability

Please report vulnerabilities privately through GitHub’s security advisory form or contact the maintainer directly. Do not include API keys, passwords, or unredacted logs in a report.

## Security boundaries

- **Page content:** Mars separates page content from agent instructions to reduce the risk of prompt injection. This does not guarantee that every unsafe instruction will be blocked.
- **Browser access:** Mars requests Chrome debugger and broad site permissions for browser automation. Use it only where you’re comfortable granting that access. Use Ask Mode when you want confirmation on supported actions, and check sensitive submissions and changes yourself.
- **Provider requests and credentials:** Model requests go directly to the provider or endpoint you configure. Prompts and relevant page content may leave your device with cloud models. Keys are saved in browser-local extension storage without a separate Mars encryption layer and are used to authenticate requests to the selected provider.
- **Diagnostics:** Logs can contain prompts, page content, or action details. Redact sensitive information before sharing them.

See the [Privacy Policy](PRIVACY.md) for details about what data can be sent to a configured model.
