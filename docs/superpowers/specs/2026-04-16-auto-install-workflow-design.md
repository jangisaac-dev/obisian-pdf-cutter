# Auto-install workflow design

## Goal

Add an external installer experience for `pdf-slide-image-inserter` that feels closer to skills.sh-style distribution:

- users install from a repository/release source with a single `npx` command,
- maintainers publish through an automated GitHub release workflow,
- the plugin itself does **not** include an in-app self-updater.

This design must preserve Obsidian community-plugin constraints while improving convenience for manual users.

## Current project context

- Runtime assets already ship as canonical Obsidian plugin files: `main.js`, `manifest.json`, `styles.css`, `versions.json`.
- The plugin is desktop-only (`manifest.json` has `isDesktopOnly: true`).
- The current README documents manual installation from GitHub Releases.
- The repository already has GitHub Releases configured for version `1.0.0`.
- There is currently **no** `.github/workflows/` automation in the repository.
- There is currently **no** installer CLI layer or install-state tracking file.
- There is currently **no** `package.json` or npm-style CLI entrypoint in the repository.

## External constraints

### Obsidian policy and ecosystem

- Community plugins are not silently auto-updated inside Obsidian.
- A community-listed plugin must not ship its own in-app self-update mechanism.
- GitHub release automation is a normal and recommended maintainer workflow.
- Manual installation still revolves around placing `main.js`, `manifest.json`, and `styles.css` under:
  - `<vault>/.obsidian/plugins/pdf-slide-image-inserter/`

### skills.sh-inspired UX findings

- skills.sh uses a **one-line CLI command** experience, centered on repo-based installation.
- Its public UX is closer to `npx ... add owner/repo` than to `curl | bash`.
- It also exposes an update flow and lock/state concepts.

## Approved direction

Use **Approach A**:

1. add a Node-based external installer CLI,
2. add GitHub Actions automation for release publishing,
3. update `README.md` so users see both quick-install and manual-install paths.

This keeps the plugin payload canonical while adding a repo-oriented install UX similar in spirit to skills.sh.

## Scope

### In scope

1. **Installer CLI**
   - Node-based executable CLI shipped from the same repository.
   - Install the latest release assets into a chosen Obsidian vault.
   - Support an explicit vault argument.
   - Support explicit `install` and `update` commands using lightweight install-state metadata.

2. **Release automation**
   - Add a GitHub Actions workflow triggered by version-tag pushes.
   - Validate the repository before publishing release assets.
   - Publish canonical release assets automatically.
   - Publish installer-related assets needed by the quick-install flow.

3. **README updates**
   - Add a quick-install section using the external installer CLI.
   - Keep the manual-install section.
   - Add a short update section.
   - Clearly state that the plugin does not self-update inside Obsidian.

### Out of scope

- In-app self-updating behavior inside the plugin runtime.
- Marketplace submission changes for `obsidianmd/obsidian-releases`.
- BRAT/beta-channel support.
- Full multi-channel version management.
- Complex cross-project/global lock management like skills.sh.
- Automatic vault discovery as the primary install mode.

## Proposed architecture

### 1. Installer CLI layer

#### File shape

Required initial files:

- `package.json`
- `bin/pdf-slide-image-inserter-installer.mjs`
- `scripts/install-plugin.mjs`
- `scripts/update-plugin.mjs`

The first implementation will expose one CLI entrypoint with `install` and `update` subcommands.

#### Responsibilities

The installer layer will:

1. resolve the source repository and target version,
2. fetch GitHub release metadata,
3. download `main.js`, `manifest.json`, and `styles.css`,
4. create the target plugin directory if needed,
5. write the files into:
   - `<vault>/.obsidian/plugins/pdf-slide-image-inserter/`
6. persist a small install-state file,
7. print user-facing completion or error messages.

#### CLI behavior

Initial command behavior will support:

- install latest version
- update an existing installation
- explicit vault path selection

Command shapes for README and implementation alignment:

- `npx github:jangisaac-dev/obisian-pdf-cutter install --vault "/path/to/vault"`
- `npx github:jangisaac-dev/obisian-pdf-cutter update --vault "/path/to/vault"`

The CLI will resolve the latest stable GitHub release by default. Version pinning is not part of the first implementation.

#### Vault targeting

`--vault` is required in the first version.

Rationale:

- avoids ambiguous installation into the wrong vault,
- keeps the first implementation deterministic,
- reduces risky path inference.

The installer should validate:

- the path exists,
- `.obsidian/` exists under the vault root,
- the target plugin directory is writable or creatable.

### 2. Install-state tracking

Add a lightweight state file inside the installed plugin directory, for example:

- `<vault>/.obsidian/plugins/pdf-slide-image-inserter/.install-state.json`

Minimum stored fields:

- `pluginId`
- `sourceRepo`
- `sourceType`
- `installedVersion`
- `installedAt`

This file supports `update` by letting the updater compare the installed version with the latest published version before replacing assets.

### 3. Release automation workflow

#### Workflow location

- `.github/workflows/release.yml`

#### Trigger

- push of version tags such as `1.0.1`, `1.1.0`, etc.

#### Workflow responsibilities

1. check out the repository,
2. run repository verification,
3. ensure release assets exist and are coherent,
4. create or update the GitHub release,
5. upload canonical plugin assets.

#### Required release assets

Canonical assets:

- `main.js`
- `manifest.json`
- `styles.css`
- `versions.json`

Optional later additions:

- checksum file
- zip bundle

### 4. README information architecture

README should be reorganized so installation paths are clearly separated.

Recommended sections:

1. `## 빠른 설치`
   - one-command installer usage
   - explicit note that users must provide a vault path

2. `## 수동 설치`
   - current GitHub Releases copy-based instructions

3. `## 업데이트`
   - updater command usage
   - note that this is an external tool-driven update path

4. brief policy note
   - the plugin itself does not self-update inside Obsidian
   - Obsidian/community-plugin update behavior remains separate

## Error handling design

The installer and updater should fail with clear, user-oriented messages for these cases:

1. vault path missing
2. vault path exists but has no `.obsidian/`
3. GitHub release not found
4. required asset missing from release
5. download/network failure
6. file write permission failure
7. update called before a tracked installation exists

Each failure should explain:

- what went wrong,
- which path or asset was involved,
- what the user should do next.

## Verification plan

### Repository verification before release

At minimum:

- `node --test "test/extraction-concurrency.test.js"`
- `node --check "main.js"`
- syntax or execution checks for any new installer scripts

### Installer verification

Implementation should include a testable unit boundary for:

- release metadata parsing
- asset selection
- vault path validation
- install-state serialization/deserialization

If end-to-end automation is too heavy for the first pass, the design still requires a dry-run-friendly core that can be tested without actually modifying a real user vault.

## Implementation notes

### Why Node-based scripts

- consistent with the project’s existing JavaScript environment,
- easier cross-platform logic reuse than bash-only scripts,
- closer in spirit to the repo-driven CLI model observed in skills.sh.

### Why explicit release assets remain canonical

- aligns with Obsidian plugin distribution norms,
- keeps manual install and automated install pointed at the same payload,
- reduces the chance of drift between installer behavior and release contents.

### Why no self-updater inside plugin code

- avoids conflict with Obsidian developer policy,
- keeps runtime logic focused on PDF extraction behavior,
- makes publication/review safer.

## Acceptance criteria

The feature is complete when all of the following are true:

1. The repository contains a documented, external quick-install path.
2. A user can install the latest plugin release into a specified vault with one command.
3. A user can update that installation with a one-command updater.
4. Release publishing for new tags is automated through GitHub Actions.
5. The release workflow publishes canonical plugin assets reliably.
6. `README.md` clearly documents quick install, manual install, and update behavior.
7. The implementation does not add any in-app self-update mechanism to the plugin itself.

## Recommended implementation sequence

1. define installer script interfaces and state-file contract
2. implement reusable installer core
3. add release workflow
4. update README
5. verify locally
6. publish through the next tag-driven release cycle
