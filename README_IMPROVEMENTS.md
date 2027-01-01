<img src="public/mars.svg" width="44" height="44" alt="Mars" />

# Mars release verification

[Install Mars](README.md#quick-start) · [Release notes](releases/v0.12.29-notes.md) · [All releases](https://github.com/Yashwanth-H-M/Mars-browser-agent/releases)

## Mars v0.12.29

[Release v0.12.29](https://github.com/Yashwanth-H-M/Mars-browser-agent/releases/tag/v0.12.29) was built from [`aa5281e`](https://github.com/Yashwanth-H-M/Mars-browser-agent/commit/aa5281eb8fa466c34a7f8c27a679f606c1f5ee7b). This release keeps the side panel connected across task tabs and removes the old implicit eight-turn cap in Turbo. Explicit limits and the no-progress safeguard still apply.

| Check | Evidence |
| --- | --- |
| [Continuous integration](https://github.com/Yashwanth-H-M/Mars-browser-agent/actions/runs/53108534623) | Formatting, lint, type checking, offline tests and the extension build passed. |
| [Release packaging](https://github.com/Yashwanth-H-M/Mars-browser-agent/actions/runs/53108534684) | The workflow verified ZIP integrity, Manifest V3, version 0.12.29, the side panel path and file, and the packaged icons. |
| [Public download](https://github.com/Yashwanth-H-M/Mars-browser-agent/releases/download/v0.12.29/Mars-0.12.29-WXT.zip?download=1) | The workflow downloaded the published ZIP and [checksum file](https://github.com/Yashwanth-H-M/Mars-browser-agent/releases/download/v0.12.29/SHA256SUMS.txt) and compared each with its build output. Both matched. |

**SHA-256 for `Mars-0.12.29-WXT.zip`**

```text
15100aff2f25b391a6355139ebbae287adb959192dd967a4dcd49776f0317407
```

The automated checks did not exercise tab switching in a real browser or call live model providers. See the [browser test guide](CONTRIBUTING.md#test-the-browser-path) to check those paths separately.

### About the demo

[We asked Mars about Mars](README.md#see-mars-at-work) shows an earlier build using Auto mode to compare two NASA pages. The 16-second edit condenses a 48-second run. Neither duration measures v0.12.29 performance.

---

## Mars v0.12.27 changes and verification

[Setup and modes](README.md) · [Source commit](https://github.com/Yashwanth-H-M/Mars-browser-agent/commit/4873ff2964088184108f6314b95b03d12f64c853) · [Merge into main](https://github.com/Yashwanth-H-M/Mars-browser-agent/pull/1)

The maintainer approved [v0.12.27](https://github.com/Yashwanth-H-M/Mars-browser-agent/releases/tag/v0.12.27) as a stable release. The evidence below describes that historical build.

### Changes since v0.12.26

| Area | What changed | Where to verify |
| --- | --- | --- |
| Chat | Each message can use a fresh observation from its panel tab. Vision models can receive a masked viewport. The model has no browser tools. | [Side-panel command tests](src/extension/__tests__/chat.test.ts) |
| Turbo | The loop removes `ask_user` and rejects stale question calls. The action gate can allow writes without recording fictional user approval. | [Request tests](src/agent/__tests__/request.test.ts) and [action tests](src/browser-control/core/__tests__/classify.test.ts) |
| Protected steps | Payment labels cover additional languages. Detected payments and secret fields remain manual. Ordinary page confirmations can be handled in Turbo. | [Classifier](src/browser-control/core/interaction/classify.ts) and [dialogs](src/browser-control/core/tools/dialog.ts) |
| Downloads | Turbo can save generated text files directly when Chrome allows downloads. A missing permission produces a failed save. | [Command tests](src/extension/__tests__/chat.test.ts) |
| Restart and mode changes | Switching to Turbo withdraws pending review cards without approving them. An old question is interrupted on restart in Turbo. | [Restore tests](src/agent/__tests__/restore.test.ts) |
| User interface | The mode menu, onboarding and panel explain page sharing and automatic actions. | [Welcome](src/options/Welcome.tsx) and [panel](src/side-panel/App.tsx) |

The build retains earlier browser work on field readback, target checks, scoped follow-ups, drawing controls and interrupted-run recovery. See the [architecture guide](BLUEPRINT.md).

### Evidence for the source commit

- The offline suite passed **1,171 tests** and skipped **four live-provider tests**. It used scripted model replies and browser substitutes for integration cases.
- [GitHub Actions](https://github.com/Yashwanth-H-M/Mars-browser-agent/actions/runs/52939321736) passed formatting, lint, type checking, tests and the extension build. Local uncached lint reported three warnings and zero errors.
- The packaged extension passed ZIP integrity and manifest checks. Applying the v0.12.27 patch to a clean v0.12.26 source archive reproduced all 518 source files at the source commit.

These results describe the named revision. They do not establish browser reliability, provider compatibility, payment detection coverage or a speed advantage.

### Release acceptance and reproducible checks

On December 31, 2026, the maintainer confirmed acceptance testing was complete and approved the release. The checklist below records how to repeat the checks. The repository does not include individual native-test results for this release. The four live-provider skips above refer to the historical automated run.

Use a disposable profile and synthetic data. Record the browser version, extension revision, model, mode, site rule and observed outcome.

- Ask Chat about a table, navigate, and ask again. Confirm that the next answer uses the new page. Test a blocked site and a page with masked fields.
- Compare Agent and Turbo on the same disposable form. Check the actual saved state and count how many times it changed.
- Exercise simulated payment controls, a password field and an OTP field. Verify that Mars sends no protected input. Include unfamiliar labels and icons.
- Test file saving with and without downloads permission, Stop during a task, and a worker restart during an uncertain write.
- Check keyboard navigation, screen-reader labels and dialog handling in the loaded side panel.
- Test live providers separately with authorized accounts. Record costs and failures separately from offline results.

Use the [contributor guide](CONTRIBUTING.md) to reproduce checks. Report sensitive findings through the [private reporting route](SECURITY.md).
