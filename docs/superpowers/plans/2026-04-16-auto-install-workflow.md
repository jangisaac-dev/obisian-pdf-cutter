# Auto-install Workflow Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Add a skills.sh-style external `npx` installer and updater for this Obsidian plugin, automate tag-driven GitHub releases, and document quick-install/manual-install/update flows in `README.md`.

**Architecture:** Keep the plugin runtime unchanged and add a separate Node CLI layer that installs canonical release assets (`main.js`, `manifest.json`, `styles.css`, `versions.json`) into a user-specified vault. The CLI should be a thin entrypoint over small reusable modules for GitHub release lookup, vault validation, asset download, and install-state tracking, while GitHub Actions publishes the same canonical assets on tag pushes.

**Tech Stack:** Node.js ESM scripts, GitHub Releases API, GitHub Actions, existing Node test runner (`node --test`), CommonJS Obsidian plugin runtime files.

---

## File structure and responsibilities

- Create: `package.json` — define the `npx` entrypoint and local verification scripts.
- Create: `bin/pdf-slide-image-inserter-installer.mjs` — process entrypoint that forwards `process.argv` to the CLI dispatcher and exits with the returned status code.
- Create: `scripts/installer-cli.mjs` — parse `install` / `update` commands, validate `--vault`, print help, and dispatch to the command modules.
- Create: `scripts/install-plugin.mjs` — install the latest GitHub release into `<vault>/.obsidian/plugins/pdf-slide-image-inserter/`.
- Create: `scripts/update-plugin.mjs` — update an existing tracked installation using `.install-state.json`.
- Create: `scripts/github-release-client.mjs` — fetch release metadata, select required assets, and download asset contents.
- Create: `scripts/vault-paths.mjs` — validate vault roots and compute plugin directory/state file paths.
- Create: `scripts/install-state.mjs` — read/write `.install-state.json`.
- Create: `scripts/verify-release-assets.mjs` — fail fast if canonical release assets are missing or versions are inconsistent.
- Create: `.github/workflows/release.yml` — tag-triggered release automation.
- Modify: `README.md` — add quick install, manual install, update, and policy note sections.
- Test: `test/installer-cli.test.js` — argument parsing / CLI behavior.
- Test: `test/install-plugin.test.js` — install flow behavior with mocked release and filesystem boundaries.
- Test: `test/update-plugin.test.js` — update flow behavior and install-state edge cases.
- Test: `test/release-assets.test.js` — release asset verification and version coherence.

---

### Task 1: Add the package entrypoint and CLI dispatcher

**Files:**
- Create: `package.json`
- Create: `bin/pdf-slide-image-inserter-installer.mjs`
- Create: `scripts/installer-cli.mjs`
- Test: `test/installer-cli.test.js`

- [ ] **Step 1: Write the failing CLI tests**

```js
import test from "node:test";
import assert from "node:assert/strict";
import { runCli } from "../scripts/installer-cli.mjs";

test("runCli rejects unknown subcommands", async () => {
  const writes = [];
  const exitCode = await runCli(["remove"], {
    stdout: { write: (value) => writes.push(["out", value]) },
    stderr: { write: (value) => writes.push(["err", value]) }
  });

  assert.equal(exitCode, 1);
  assert.match(writes.map(([, value]) => value).join(""), /Unknown command/);
});

test("runCli requires --vault for install", async () => {
  const writes = [];
  const exitCode = await runCli(["install"], {
    stdout: { write: (value) => writes.push(["out", value]) },
    stderr: { write: (value) => writes.push(["err", value]) }
  });

  assert.equal(exitCode, 1);
  assert.match(writes.map(([, value]) => value).join(""), /--vault/);
});

test("runCli forwards a parsed vault path to install", async () => {
  const calls = [];
  const exitCode = await runCli([
    "install",
    "--vault",
    "/tmp/demo-vault"
  ], {
    installCommand: async (options) => {
      calls.push(options);
      return { ok: true, installedVersion: "1.0.0" };
    },
    updateCommand: async () => {
      throw new Error("should not run update");
    },
    stdout: { write() {} },
    stderr: { write() {} }
  });

  assert.equal(exitCode, 0);
  assert.deepEqual(calls, [{ vaultPath: "/tmp/demo-vault" }]);
});
```

- [ ] **Step 2: Run the CLI tests and verify they fail**

Run: `node --test "test/installer-cli.test.js"`

Expected: FAIL with an import error such as `Cannot find module '../scripts/installer-cli.mjs'`.

- [ ] **Step 3: Add `package.json` with an `npx` entrypoint and local scripts**

```json
{
  "name": "@jangisaac-dev/pdf-slide-image-inserter-installer",
  "version": "1.0.0",
  "private": true,
  "type": "module",
  "bin": {
    "pdf-slide-image-inserter-installer": "./bin/pdf-slide-image-inserter-installer.mjs"
  },
  "scripts": {
    "test": "node --test \"test/*.test.js\"",
    "check:installer": "node --check \"bin/pdf-slide-image-inserter-installer.mjs\" && node --check \"scripts/installer-cli.mjs\""
  }
}
```

- [ ] **Step 4: Add the thin bin wrapper**

```js
#!/usr/bin/env node
import { runCli } from "../scripts/installer-cli.mjs";

const exitCode = await runCli(process.argv.slice(2), {
  stdout: process.stdout,
  stderr: process.stderr
});

process.exitCode = exitCode;
```

- [ ] **Step 5: Add the minimal CLI dispatcher**

```js
import { installPlugin } from "./install-plugin.mjs";
import { updatePlugin } from "./update-plugin.mjs";

export async function runCli(argv, {
  installCommand = installPlugin,
  updateCommand = updatePlugin,
  stdout = process.stdout,
  stderr = process.stderr
} = {}) {
  const [command, ...rest] = argv;

  if (command !== "install" && command !== "update") {
    stderr.write(`Unknown command: ${command || "<none>"}\n`);
    stderr.write("Usage: <install|update> --vault /path/to/vault\n");
    return 1;
  }

  const vaultFlagIndex = rest.indexOf("--vault");
  const vaultPath = vaultFlagIndex >= 0 ? rest[vaultFlagIndex + 1] : "";

  if (!vaultPath) {
    stderr.write("The --vault argument is required.\n");
    return 1;
  }

  const runner = command === "install" ? installCommand : updateCommand;
  const result = await runner({ vaultPath });

  stdout.write(`${command} completed for ${result.installedVersion}\n`);
  return 0;
}
```

- [ ] **Step 6: Re-run the CLI tests and verify they pass**

Run: `node --test "test/installer-cli.test.js"`

Expected: PASS with 3 passing tests.

- [ ] **Step 7: Run the new syntax checks**

Run: `node --check "bin/pdf-slide-image-inserter-installer.mjs" && node --check "scripts/installer-cli.mjs"`

Expected: no output and exit code `0`.

- [ ] **Step 8: Commit the CLI scaffold**

```bash
git add package.json bin/pdf-slide-image-inserter-installer.mjs scripts/installer-cli.mjs test/installer-cli.test.js
git commit -m "Add installer CLI scaffold"
```

---

### Task 2: Build release lookup and vault path primitives

**Files:**
- Create: `scripts/github-release-client.mjs`
- Create: `scripts/vault-paths.mjs`
- Test: `test/install-plugin.test.js`

- [ ] **Step 1: Write the failing installer core tests**

```js
import test from "node:test";
import assert from "node:assert/strict";
import {
  assertVaultPath,
  getInstalledPluginPaths
} from "../scripts/vault-paths.mjs";
import {
  getLatestReleaseAssets,
  REQUIRED_ASSET_NAMES
} from "../scripts/github-release-client.mjs";

test("assertVaultPath rejects paths without .obsidian", async () => {
  await assert.rejects(
    () => assertVaultPath("/tmp/not-a-vault", {
      pathExists: async (target) => target === "/tmp/not-a-vault",
      statPath: async () => ({ isDirectory: () => true })
    }),
    /\.obsidian/
  );
});

test("getInstalledPluginPaths resolves the plugin directory and state file", () => {
  assert.deepEqual(getInstalledPluginPaths("/vault"), {
    vaultPath: "/vault",
    obsidianPath: "/vault/.obsidian",
    pluginsPath: "/vault/.obsidian/plugins",
    pluginPath: "/vault/.obsidian/plugins/pdf-slide-image-inserter",
    statePath: "/vault/.obsidian/plugins/pdf-slide-image-inserter/.install-state.json"
  });
});

test("getLatestReleaseAssets returns the canonical asset set", async () => {
  const assets = await getLatestReleaseAssets({
    repo: "jangisaac-dev/obisian-pdf-cutter",
    fetchJson: async () => ({
      tag_name: "1.0.0",
      assets: [
        { name: "main.js", browser_download_url: "https://example/main.js" },
        { name: "manifest.json", browser_download_url: "https://example/manifest.json" },
        { name: "styles.css", browser_download_url: "https://example/styles.css" },
        { name: "versions.json", browser_download_url: "https://example/versions.json" }
      ]
    })
  });

  assert.deepEqual(assets.assetNames, REQUIRED_ASSET_NAMES);
  assert.equal(assets.version, "1.0.0");
});
```

- [ ] **Step 2: Run the installer core tests and verify they fail**

Run: `node --test "test/install-plugin.test.js"`

Expected: FAIL because `scripts/vault-paths.mjs` and `scripts/github-release-client.mjs` do not exist yet.

- [ ] **Step 3: Add vault path helpers**

```js
import path from "node:path";
import fs from "node:fs/promises";

export function getInstalledPluginPaths(vaultPath) {
  const obsidianPath = path.join(vaultPath, ".obsidian");
  const pluginsPath = path.join(obsidianPath, "plugins");
  const pluginPath = path.join(pluginsPath, "pdf-slide-image-inserter");
  const statePath = path.join(pluginPath, ".install-state.json");

  return { vaultPath, obsidianPath, pluginsPath, pluginPath, statePath };
}

export async function assertVaultPath(vaultPath, {
  pathExists = async (target) => {
    try {
      await fs.access(target);
      return true;
    } catch {
      return false;
    }
  },
  statPath = (target) => fs.stat(target)
} = {}) {
  if (!vaultPath) throw new Error("A vault path is required.");
  if (!(await pathExists(vaultPath))) throw new Error(`Vault path does not exist: ${vaultPath}`);
  if (!(await statPath(vaultPath)).isDirectory()) throw new Error(`Vault path is not a directory: ${vaultPath}`);

  const { obsidianPath } = getInstalledPluginPaths(vaultPath);
  if (!(await pathExists(obsidianPath))) throw new Error(`Vault is missing .obsidian: ${obsidianPath}`);

  return getInstalledPluginPaths(vaultPath);
}
```

- [ ] **Step 4: Add GitHub release asset selection helpers**

```js
export const REQUIRED_ASSET_NAMES = [
  "main.js",
  "manifest.json",
  "styles.css",
  "versions.json"
];

export async function getLatestReleaseAssets({
  repo,
  fetchJson = async (url) => {
    const response = await fetch(url, {
      headers: { "User-Agent": "pdf-slide-image-inserter-installer" }
    });
    if (!response.ok) throw new Error(`Failed to fetch release metadata: ${response.status}`);
    return response.json();
  }
}) {
  const release = await fetchJson(`https://api.github.com/repos/${repo}/releases/latest`);
  const assetsByName = new Map(release.assets.map((asset) => [asset.name, asset]));

  for (const assetName of REQUIRED_ASSET_NAMES) {
    if (!assetsByName.has(assetName)) {
      throw new Error(`Required release asset is missing: ${assetName}`);
    }
  }

  return {
    version: release.tag_name,
    assetNames: REQUIRED_ASSET_NAMES,
    assets: REQUIRED_ASSET_NAMES.map((assetName) => assetsByName.get(assetName))
  };
}
```

- [ ] **Step 5: Re-run the installer core tests and verify they pass**

Run: `node --test "test/install-plugin.test.js"`

Expected: PASS with 3 passing tests.

- [ ] **Step 6: Run syntax checks for the new helpers**

Run: `node --check "scripts/vault-paths.mjs" && node --check "scripts/github-release-client.mjs"`

Expected: no output and exit code `0`.

- [ ] **Step 7: Commit the installer primitives**

```bash
git add scripts/vault-paths.mjs scripts/github-release-client.mjs test/install-plugin.test.js
git commit -m "Add installer release and vault helpers"
```

---

### Task 3: Implement install-state tracking and install/update commands

**Files:**
- Create: `scripts/install-state.mjs`
- Create: `scripts/install-plugin.mjs`
- Create: `scripts/update-plugin.mjs`
- Test: `test/update-plugin.test.js`
- Modify: `scripts/installer-cli.mjs`

- [ ] **Step 1: Write the failing install/update tests**

```js
import test from "node:test";
import assert from "node:assert/strict";
import { installPlugin } from "../scripts/install-plugin.mjs";
import { updatePlugin } from "../scripts/update-plugin.mjs";

test("installPlugin writes canonical assets and install state", async () => {
  const writes = [];
  const result = await installPlugin({
    vaultPath: "/vault",
    releaseClient: {
      getLatestReleaseAssets: async () => ({
        version: "1.0.0",
        assets: [
          { name: "main.js", browser_download_url: "main" },
          { name: "manifest.json", browser_download_url: "manifest" },
          { name: "styles.css", browser_download_url: "styles" },
          { name: "versions.json", browser_download_url: "versions" }
        ]
      }),
      downloadAssetText: async (asset) => `${asset.name} content`
    },
    vaultApi: {
      assertVaultPath: async () => ({
        pluginPath: "/vault/.obsidian/plugins/pdf-slide-image-inserter",
        statePath: "/vault/.obsidian/plugins/pdf-slide-image-inserter/.install-state.json"
      }),
      ensureDir: async () => {},
      writeFile: async (target, value) => writes.push({ target, value })
    },
    stateApi: {
      writeInstallState: async (target, state) => writes.push({ target, value: JSON.stringify(state) })
    }
  });

  assert.equal(result.installedVersion, "1.0.0");
  assert.equal(writes.length, 5);
});

test("updatePlugin fails when install state is missing", async () => {
  await assert.rejects(
    () => updatePlugin({
      vaultPath: "/vault",
      vaultApi: {
        assertVaultPath: async () => ({ statePath: "/missing/.install-state.json" })
      },
      stateApi: {
        readInstallState: async () => null
      }
    }),
    /tracked installation/
  );
});
```

- [ ] **Step 2: Run the install/update tests and verify they fail**

Run: `node --test "test/update-plugin.test.js"`

Expected: FAIL because the install/update modules and state helpers do not exist yet.

- [ ] **Step 3: Add install-state read/write helpers**

```js
import fs from "node:fs/promises";

export async function readInstallState(statePath, {
  readFile = (target) => fs.readFile(target, "utf8")
} = {}) {
  try {
    return JSON.parse(await readFile(statePath));
  } catch (error) {
    if (error.code === "ENOENT") return null;
    throw error;
  }
}

export async function writeInstallState(statePath, state, {
  writeFile = (target, value) => fs.writeFile(target, value, "utf8")
} = {}) {
  await writeFile(statePath, JSON.stringify(state, null, 2));
}
```

- [ ] **Step 4: Add the install command**

```js
import fs from "node:fs/promises";
import path from "node:path";
import { getLatestReleaseAssets, downloadAssetText } from "./github-release-client.mjs";
import { assertVaultPath } from "./vault-paths.mjs";
import { writeInstallState } from "./install-state.mjs";

export async function installPlugin({
  vaultPath,
  repo = "jangisaac-dev/obisian-pdf-cutter",
  releaseClient = { getLatestReleaseAssets, downloadAssetText },
  vaultApi = {
    assertVaultPath,
    ensureDir: (target) => fs.mkdir(target, { recursive: true }),
    writeFile: (target, value) => fs.writeFile(target, value, "utf8")
  },
  stateApi = { writeInstallState }
}) {
  const paths = await vaultApi.assertVaultPath(vaultPath);
  const release = await releaseClient.getLatestReleaseAssets({ repo });

  await vaultApi.ensureDir(paths.pluginPath);

  for (const asset of release.assets) {
    const content = await releaseClient.downloadAssetText(asset);
    await vaultApi.writeFile(path.join(paths.pluginPath, asset.name), content);
  }

  await stateApi.writeInstallState(paths.statePath, {
    pluginId: "pdf-slide-image-inserter",
    sourceRepo: repo,
    sourceType: "github-release",
    installedVersion: release.version,
    installedAt: new Date().toISOString()
  });

  return { installedVersion: release.version, pluginPath: paths.pluginPath };
}
```

- [ ] **Step 5: Add the update command**

```js
import { installPlugin } from "./install-plugin.mjs";
import { assertVaultPath } from "./vault-paths.mjs";
import { readInstallState } from "./install-state.mjs";

export async function updatePlugin({
  vaultPath,
  vaultApi = { assertVaultPath },
  stateApi = { readInstallState },
  installer = installPlugin
}) {
  const paths = await vaultApi.assertVaultPath(vaultPath);
  const currentState = await stateApi.readInstallState(paths.statePath);

  if (!currentState) {
    throw new Error("Cannot update because no tracked installation was found.");
  }

  return installer({ vaultPath, repo: currentState.sourceRepo || "jangisaac-dev/obisian-pdf-cutter" });
}
```

- [ ] **Step 6: Wire human-readable success output into the CLI dispatcher**

```js
const actionLabel = command === "install" ? "Installed" : "Updated";
stdout.write(`${actionLabel} pdf-slide-image-inserter ${result.installedVersion} in ${result.pluginPath}\n`);
```

- [ ] **Step 7: Re-run the install/update tests and verify they pass**

Run: `node --test "test/update-plugin.test.js"`

Expected: PASS with the install/write and missing-state behaviors covered.

- [ ] **Step 8: Run the full local test suite and syntax checks**

Run: `node --test "test/*.test.js" && node --check "scripts/install-plugin.mjs" && node --check "scripts/update-plugin.mjs" && node --check "scripts/install-state.mjs"`

Expected: PASS with no syntax output.

- [ ] **Step 9: Commit the installer commands**

```bash
git add scripts/install-state.mjs scripts/install-plugin.mjs scripts/update-plugin.mjs scripts/installer-cli.mjs test/update-plugin.test.js
git commit -m "Add installer install and update commands"
```

---

### Task 4: Add release-asset verification and the GitHub Actions workflow

**Files:**
- Create: `scripts/verify-release-assets.mjs`
- Create: `test/release-assets.test.js`
- Create: `.github/workflows/release.yml`
- Modify: `package.json`

- [ ] **Step 1: Write the failing release verification tests**

```js
import test from "node:test";
import assert from "node:assert/strict";
import { verifyReleaseAssets } from "../scripts/verify-release-assets.mjs";

test("verifyReleaseAssets rejects when canonical assets are missing", async () => {
  await assert.rejects(
    () => verifyReleaseAssets({
      readJson: async () => ({ version: "1.0.0" }),
      pathExists: async (target) => target !== "styles.css"
    }),
    /styles\.css/
  );
});

test("verifyReleaseAssets rejects when versions.json lacks the manifest version", async () => {
  await assert.rejects(
    () => verifyReleaseAssets({
      readJson: async (target) => target === "manifest.json"
        ? { version: "1.0.0", minAppVersion: "1.5.0" }
        : { "0.9.0": "1.5.0" },
      pathExists: async () => true
    }),
    /versions\.json/
  );
});
```

- [ ] **Step 2: Run the release verification tests and verify they fail**

Run: `node --test "test/release-assets.test.js"`

Expected: FAIL because the verification module does not exist yet.

- [ ] **Step 3: Add release-asset verification**

```js
import fs from "node:fs/promises";

const REQUIRED_FILES = ["main.js", "manifest.json", "styles.css", "versions.json"];

export async function verifyReleaseAssets({
  pathExists = async (target) => {
    try {
      await fs.access(target);
      return true;
    } catch {
      return false;
    }
  },
  readJson = async (target) => JSON.parse(await fs.readFile(target, "utf8"))
} = {}) {
  for (const filePath of REQUIRED_FILES) {
    if (!(await pathExists(filePath))) {
      throw new Error(`Required release asset is missing: ${filePath}`);
    }
  }

  const manifest = await readJson("manifest.json");
  const versions = await readJson("versions.json");

  if (!versions[manifest.version]) {
    throw new Error(`versions.json does not include manifest version ${manifest.version}`);
  }

  return { version: manifest.version, requiredFiles: REQUIRED_FILES };
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const result = await verifyReleaseAssets();
  process.stdout.write(`Release assets verified for ${result.version}\n`);
}
```

- [ ] **Step 4: Add package scripts for release verification**

```json
{
  "scripts": {
    "test": "node --test \"test/*.test.js\"",
    "check:installer": "node --check \"bin/pdf-slide-image-inserter-installer.mjs\" && node --check \"scripts/installer-cli.mjs\"",
    "verify:release-assets": "node scripts/verify-release-assets.mjs"
  }
}
```

- [ ] **Step 5: Add the tag-driven GitHub Actions workflow**

```yaml
name: Release

on:
  push:
    tags:
      - "[0-9]+.[0-9]+.[0-9]+"

jobs:
  release:
    runs-on: ubuntu-latest

    steps:
      - uses: actions/checkout@v4

      - uses: actions/setup-node@v4
        with:
          node-version: 20

      - name: Verify plugin files
        run: |
          node --test "test/*.test.js"
          node --check "main.js"
          node --check "test/extraction-concurrency.test.js"
          node --check "bin/pdf-slide-image-inserter-installer.mjs"
          node --check "scripts/installer-cli.mjs"
          node --check "scripts/install-plugin.mjs"
          node --check "scripts/update-plugin.mjs"
          node scripts/verify-release-assets.mjs

      - name: Publish GitHub release
        env:
          GITHUB_TOKEN: ${{ secrets.GITHUB_TOKEN }}
        run: |
          tag_name="${GITHUB_REF_NAME}"
          gh release create "$tag_name" \
            main.js manifest.json styles.css versions.json \
            --verify-tag \
            --title "$tag_name" \
            --notes "Automated release for $tag_name"
```

- [ ] **Step 6: Re-run release verification locally**

Run: `node --test "test/release-assets.test.js" && node scripts/verify-release-assets.mjs`

Expected: PASS and the CLI should print `Release assets verified for 1.0.0`.

- [ ] **Step 7: Commit the workflow automation**

```bash
git add package.json scripts/verify-release-assets.mjs test/release-assets.test.js .github/workflows/release.yml
git commit -m "Add automated release workflow"
```

---

### Task 5: Update README for quick install, manual install, and update flows

**Files:**
- Modify: `README.md`
- Reference: `docs/superpowers/specs/2026-04-16-auto-install-workflow-design.md`

- [ ] **Step 1: Write the README acceptance checks as grep-based assertions**

```bash
grep -n "빠른 설치" README.md
grep -n "npx github:jangisaac-dev/obisian-pdf-cutter install --vault" README.md
grep -n "수동 설치" README.md
grep -n "업데이트" README.md
grep -n "자체적으로 자동 업데이트하지 않습니다" README.md
```

Expected: these commands FAIL before the README rewrite because the quick-install and updater sections are missing.

- [ ] **Step 2: Rewrite the installation section to separate quick install, manual install, and update**

```md
## 빠른 설치

GitHub 릴리스 자산을 기준으로 외부 설치 CLI를 통해 설치할 수 있습니다.

```bash
npx github:jangisaac-dev/obisian-pdf-cutter install --vault "/path/to/vault"
```

- `--vault`에는 Obsidian vault 루트 경로를 넣어야 합니다.
- 설치 대상은 `<vault>/.obsidian/plugins/pdf-slide-image-inserter/`입니다.

## 수동 설치

1. Vault 안에서 `.obsidian/plugins/pdf-slide-image-inserter/` 폴더를 만듭니다.
2. [GitHub Releases](https://github.com/jangisaac-dev/obisian-pdf-cutter/releases)에서 `main.js`, `manifest.json`, `styles.css`를 내려받습니다.
3. 파일을 위 폴더에 복사합니다.
4. Obsidian에서 커뮤니티 플러그인으로 활성화합니다.

## 업데이트

외부 설치 CLI로 설치한 경우에는 아래 명령으로 최신 릴리스로 업데이트할 수 있습니다.

```bash
npx github:jangisaac-dev/obisian-pdf-cutter update --vault "/path/to/vault"
```

이 플러그인은 Obsidian 안에서 자체적으로 자동 업데이트하지 않습니다.
```

- [ ] **Step 3: Re-run the README acceptance checks**

Run:

```bash
grep -n "빠른 설치" README.md
grep -n "npx github:jangisaac-dev/obisian-pdf-cutter install --vault" README.md
grep -n "수동 설치" README.md
grep -n "업데이트" README.md
grep -n "자체적으로 자동 업데이트하지 않습니다" README.md
```

Expected: all five commands print matching lines.

- [ ] **Step 4: Run the full verification suite before the final commit**

Run:

```bash
node --test "test/*.test.js"
node --check "main.js"
node --check "test/extraction-concurrency.test.js"
node --check "bin/pdf-slide-image-inserter-installer.mjs"
node --check "scripts/installer-cli.mjs"
node --check "scripts/install-plugin.mjs"
node --check "scripts/update-plugin.mjs"
node --check "scripts/github-release-client.mjs"
node --check "scripts/vault-paths.mjs"
node --check "scripts/install-state.mjs"
node --check "scripts/verify-release-assets.mjs"
node scripts/verify-release-assets.mjs
```

Expected: every command exits `0`.

- [ ] **Step 5: Commit the README update**

```bash
git add README.md
git commit -m "Document quick install and update workflow"
```

---

## Spec coverage self-check

- Installer CLI with `install` / `update`, required `--vault`, and a repo-based `npx` command: covered by Tasks 1 and 3.
- Lightweight install-state tracking: covered by Task 3.
- Tag-driven GitHub Actions release automation: covered by Task 4.
- README quick-install/manual-install/update documentation and policy note: covered by Task 5.
- Canonical asset verification and local checks before release: covered by Tasks 4 and 5.
- No in-app self-updater added to plugin runtime: preserved by limiting all changes to new installer/workflow/docs files and leaving `main.js` behavior untouched.

## Placeholder and consistency self-check

- No `TODO`, `TBD`, or deferred placeholders remain in this plan.
- All installer command examples consistently use `npx github:jangisaac-dev/obisian-pdf-cutter <install|update> --vault "/path/to/vault"`.
- All paths consistently target `<vault>/.obsidian/plugins/pdf-slide-image-inserter/` and `.install-state.json` inside that directory.
