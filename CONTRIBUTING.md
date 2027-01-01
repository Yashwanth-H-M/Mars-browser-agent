<img src="public/mars.svg" width="44" height="44" alt="Mars" />

# Contributing to Mars

Start with the [architecture](BLUEPRINT.md), [project conventions](AGENTS.md) and [security policy](SECURITY.md). Keep one behavior change per pull request and include a test that demonstrates the result.

## Set up a checkout

Use Node.js 24.x at least 24.16.0 and Corepack. [package.json](package.json) pins pnpm 10.34.7. Use pnpm throughout and keep the lockfile reproducible.

```sh
git clone https://github.com/Yashwanth-H-M/Mars-browser-agent.git
cd Mars-browser-agent
corepack pnpm install --frozen-lockfile
corepack pnpm dev
```

The install prepares WXT types. Use a separate browser profile with synthetic data. Keep keys out of Git, fixtures, logs and screenshots. Use [the example environment file](.env.example) only as a reference for optional build configuration.

## Run the checks

The [CI workflow](.github/workflows/ci.yml) runs these checks for pushes and pull requests.

```sh
corepack pnpm exec prettier --check .
corepack pnpm lint
corepack pnpm type-check
corepack pnpm test
corepack pnpm build
```

The default test run uses Vitest. Leave `NB_LIVE` unset for offline work. The [live suite](src/llm/__tests__/live.test.ts) uses actual endpoints when explicitly enabled and configured. Those calls can incur charges. Report skipped checks separately.

For documentation changes, check relative links, shell commands, mode labels, the version in `package.json` and any modified issue forms. Markdown is excluded by [.prettierignore](.prettierignore).

## Test the browser path

For a user-facing change, load the ordinary `dist/` build in Chrome using [the setup guide](README.md#install). Start from the side panel and check what changed in the page, the task record and the final response.

For fixture checks, install Chrome for Testing or set `CHROME_PATH` to a suitable executable. Run the named checks separately.

```sh
corepack pnpm install-chrome
corepack pnpm autorun panel-tabs
corepack pnpm autorun panel-save
corepack pnpm autorun without-permissions --product-permissions
```

The [fixture runner](fixtures/autorun.mjs) builds a test extension and starts a local server. Its default build grants optional permissions at install. The last command retains the product’s optional permission lists. Never distribute an autorun build. Leave `WXT_AUTORUN_URL` unset when building the ordinary extension. Run `corepack pnpm zip` to package it under `dist-zip/`.

## Submit a change

- Keep the browser layer deterministic. Use the public entry point and the [typed UI protocol](src/ui/protocol.ts).
- Cover pure logic with unit tests. Add a fixture and browser checks for page behavior. Check Stop, stale targets, site rules and unexpected worker restarts when relevant.
- Follow the existing TypeScript and Prettier conventions. Avoid edits to generated output, historical ZIPs or unrelated files.
- Describe the user-visible result, affected modes, checks run and what you could not verify. Include only redacted evidence. Route suspected vulnerabilities privately through [Security](SECURITY.md).
- Contributions use the repository’s [Apache 2.0 license](LICENSE).
