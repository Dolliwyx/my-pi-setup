# my-pi-setup

Portable snapshot of my machine's [Pi coding agent](https://pi.dev) configuration. The machine is the source of truth; credentials and runtime state are excluded.

## Restore on another machine

Requires Python 3.10+, Git, Node.js 22.19+ and **Pi 1.10.0** (recorded in `snapshot.json`). On a POSIX system, install that Pi version with:

```sh
npm install -g --ignore-scripts @earendil-works/pi-coding-agent@1.10.0
git clone git@github.com:dolliwyx/my-pi-setup.git
cd my-pi-setup
python3 scripts/restore.py          # preview only
python3 scripts/restore.py --apply  # copy configuration files
npm ci --ignore-scripts --prefix "$HOME/.pi/agent/extensions/compact-skills"
pi update --extensions             # install the pinned package declarations
```

If you restored an older snapshot, review `~/.pi/agent/extensions/skill/` and `session-diff/`. Move obsolete copies outside the extensions directory to stop Pi loading them.

Close existing Pi sessions before applying. Changed destination files are backed up to a private temporary directory printed by the script; move that backup somewhere persistent if needed. The restore overwrites snapshot-owned files but never deletes unrelated files or copies credentials. **An existing machine's extra extensions, skills, agents, or instructions can still affect behavior**; review them or use a fresh profile for parity. The script refuses destination paths with symlinked parent directories. WSL/Linux is the reference environment.

Start Pi and use `/login` for the model provider. Shortcut, TeamBrain, Playwright and the three Notion MCP entries are disabled, as on the source machine. Context7 and Executor are configured. Use `/mcp` to inspect connection status and authenticate if needed.

If enabling Shortcut or TeamBrain with token authentication, set `SHORTCUT_TOKEN` and `TEAM_BRAIN_TOKEN` in the shell environment using your secret manager. They contain the raw tokens, without `Bearer `. Pi expands their references in `mcp.json`. Do not put their values in this repo. When enabling Notion entries, sign in to each account separately with `/mcp login notion-smd`, `/mcp login notion-dolliwyx`, or `/mcp login notion-patch`.

### What is restored

| Repo path | Destination |
| --- | --- |
| `agent/` | `~/.pi/agent/` — settings, keybindings, model overrides, sanitized MCP config, extension and subagent preferences, rules, themes, prompts, presets and implementation playbook |
| `extensions/` | `~/.pi/agent/extensions/` — portable custom extensions, including compact-skills, lean-tools, [fx-style](extensions/fx-style/README.md) (active with `fx-color`), assistant-style (disabled), preset and herdr-chat-lock |
| `agent/agents/` | `~/.pi/agent/agents/` — built-in agents enabled with `general-purpose` fallback; `Plan.md` disables Plan |
| `pi-agents/` | `~/.pi/agents/` — additional legacy agent definitions, kept in their original scope |
| `home/AGENTS.md` | `~/AGENTS.md` — restore also links `~/.pi/agent/AGENTS.md` to `../../AGENTS.md` |
| `home/handbook/` | `~/handbook/` — five task guides. Install the `visual-pr` skill separately for pull requests. |
| `settings.json` | `~/.pi/settings.json` — additional UI settings |

Shared and local skills (including `~/.agents/skills/`, `~/.pi/skills/` and `~/.pi/agent/skills/`) are intentionally excluded. Install them separately if needed. Package-provided skills come from their pinned packages. All declared npm packages are pinned to installed versions. The compact-skills extension uses its own npm lockfile. Transitive npm dependencies and external services are not fully locked.

### Machine-specific integrations

- Playwright MCP no longer embeds this machine's Chromium executable path. Install its matching browser on the destination with `npx -y --package=@playwright/mcp@0.0.83 playwright install chromium`. Browser system libraries may also be required.
- Herdr itself is external to this snapshot. Regenerate its installer-owned `herdr-agent-state.ts` separately. The included `herdr-chat-lock.ts` integration requires Herdr Chat in sessions that use it.
- `finish-sound.ts` and `orca-*` extensions are excluded by choice. Restore does not remove existing copies from a destination machine.
- Provider/model availability depends on the destination account. The preserved legacy `pi-agents/Explore.md` uses a model outside the main configured model cycle, as on the source machine.

Auth files, MCP OAuth tokens, device IDs, trust decisions, sessions, caches, usage history, and package installation directories are intentionally excluded. The `pi-usage.json` included here is a preference file (fast mode and status line formatting), not usage history.

## Refreshing the snapshot

Review machine changes before copying them into the matching paths above. Update the Pi version in `snapshot.json`, remove `deviceId` from settings, pin package versions to the installed versions, replace MCP secrets with environment references, and remove machine-local browser paths. Keep shared/local skills, explicit shared skill paths, and the excluded extensions out of the snapshot. The outdated partial sync helper has been removed; refresh this snapshot by reviewing and copying the approved configuration files.

Before committing, inspect the complete diff for credentials and machine state. Never copy all of `~/.pi/agent` wholesale.

## Checks

```sh
python3 -B -m unittest discover -s tests -v
export PI_TEST_PACKAGE=/path/to/node_modules/@earendil-works/pi-coding-agent
npm ci --ignore-scripts --prefix extensions/compact-skills
node --experimental-strip-types --test extensions/compact-skills/test.mjs
node extensions/assistant-style/tests/run.mjs
node extensions/fx-style/tests/run.mjs
```

The restore tests use temporary homes, check preview/idempotency/backups, retain existing credentials and skills, verify excluded files are absent on a fresh restore, and reject symlinked destination parents.
