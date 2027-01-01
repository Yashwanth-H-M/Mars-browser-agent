<img src="public/mars.svg" width="44" height="44" alt="Mars" />

# Mars security policy

## Report a vulnerability

Report sensitive findings privately through the repository’s [Security page](https://github.com/Yashwanth-H-M/Mars-browser-agent/security) if private reporting is available, or contact the maintainer directly. Keep suspected leaks, unauthorized actions and prompt-injection demonstrations out of public issues.

Include the Mars version or commit, browser version, operating system, mode, site rule and minimal steps on a disposable test page. Describe what the browser actually changed. Remove keys, account identifiers, cookies, private URLs, conversation content and screenshots of personal information.

## How actions are handled

These are the intended decisions in **v0.12.27** on an unrestricted site. The classifier uses accessible names, field metadata and page structure. A site can attach unexpected behavior to an ordinary control.

| Action | Chat | Agent | Turbo |
| --- | --- | --- | --- |
| Read current page | Fresh observation per message when available | Allowed in scope | Allowed in scope |
| Navigate or use a routine control | Unavailable | Usually automatic | Automatic |
| Activate an uncertain control | Unavailable | Requests review | Can run automatically if the target passes checks |
| Submit, send, publish, delete or upload a conversation attachment | Unavailable | Review when classified | Can run automatically |
| Save a generated file | Unavailable | Save card and Chrome permission | Automatic with Chrome permission |
| Grant website access or accept an ordinary confirmation | Unavailable | User handles the decision | Can run automatically |
| Recognized payment, password, card details or one-time code | No actions | User takes over | User takes over |

A website access grant can authorize a third-party application. Turbo can grant that access without a review card. Chrome’s own extension permissions remain under browser control. Use Agent when you need a review step. Avoid sensitive accounts, saved cards and real transactions while testing.

## Site rules and safeguards

- **Block** excludes a site from browser tasks and current-page Chat capture. It does not remove earlier conversation content.
- **Ask** requires review for covered actions in Agent. Turbo skips those actions. Legacy Allow entries are treated as Ask. Routine reads can still occur on an Ask site.
- Site keys use the lowercase host without a leading `www.` or trailing dot and retain a non-default port. Other subdomains can need separate rules. See [site keys](src/browser-control/core/site.ts) and [URL policy](src/browser-control/core/url-policy.ts).
- The model receives page and file content as untrusted data. Prompt boundaries and masking reduce exposure but cannot guarantee detection. Never paste credentials into a task.
- The extension restricts uploads to conversation attachments. The browser tool list excludes arbitrary page evaluation and developer tools.

## If something goes wrong

1. Press **Stop** or focus the panel and press **Escape**. A dispatched action or provider request may still complete.
2. Inspect the destination before resuming. Check for a sent message, a new file, a changed permission or a submitted form. Avoid resending if delivery is uncertain.
3. Remove unexpected website grants at the service. Revoke a potentially exposed key with its issuer, then update the provider settings. Deleting a local copy cannot revoke it.
4. Keep a redacted record of the incident for a private report. Avoid sharing a raw task log.

See [Privacy](PRIVACY.md) for session keys and data flow, [Architecture](BLUEPRINT.md) for enforcement points and [Verification](README_IMPROVEMENTS.md) for outstanding tests.
