# Project Pilot

## What it does
Project Pilot is a project-progress dashboard for VS Code / Antigravity. It reads your project's goal (from `CLAUDE.md`), uses AI to split it into steps, and scores each step from the **real code**, not from commit messages. You get a dashboard (overall progress, per-step scores, timeline, next actions, risks), a sidebar view and a status bar percentage.

## Status
A personal project: usable, but young. There is no automated test suite for the extension itself yet. Expect rough edges, and treat the scores as estimates.

## Demo video


https://github.com/user-attachments/assets/1e951df9-d452-472c-9587-defd427f1228


Music: "4am" by KaizanBlu (CC BY), https://youtu.be/6VM9-HW-8dI, trimmed.

## How scores are computed

| | Local (free, deterministic) | AI (costs tokens, can vary slightly) |
|---|---|---|
| What | Files exist, keywords in code, TODOs/stubs, IDE errors, results of tests **you** run | Builds the step list from your goal, refines a step's score, judges if a step needs tests, writes summary / next actions / risks |
| When | Every analysis | Steps whose code changed; all steps on the first analysis, after the plan is rebuilt, or with **Re-score everything** |
| Limit | Does not understand the code | Cannot move a score more than ±25 points away from the local measure |

No analysis runs in the background: it starts only when you click a button or run a command.

The plan is built on the first analysis. It is rebuilt (an AI call that re-scores every step) when the goal text it came from changes, or when you ask for it. If the source is `GOAL.md` or `README.md`, any edit to that file counts. A plan inferred from the code stays fixed until you rebuild it.

### Caps
- **70%**: the step is not proven to work (no passing test), or TODOs / stubs remain.
- **50%**: one of the step's tests or test commands is failing.
- Steps the AI judges untestable (docs, design, config…) don't need tests to pass 70%, but stay capped while they have TODOs / stubs or a failing check.

### Tests
The extension never runs tests on its own. You click **Run tests for capped steps** (or **Run this step's tests**): it runs `pytest` or `npm test` on those test files in a visible terminal that you can interrupt.

While the extension is active, it also captures the results of recognized test commands (pytest, jest, vitest, `npm test`, `go test`, `cargo test`…) that you type in a terminal of the workspace. Capture needs the IDE's terminal shell integration. Environment errors (missing module, Ctrl+C) are not counted as failures. A result is ignored once the step's code changes after the run.

### Cost control
Each step gets a fingerprint (content of its files). Same fingerprint as last analysis = the AI estimate is reused with no AI call (the caps are still re-applied from the latest local results). Running tests never triggers an AI call.

## What leaves your machine
Nothing is sent by the extension unless an analysis needs the AI.

**To build the plan:**
- the goal / roadmap sections of `CLAUDE.md`; if it has none, `GOAL.md` or `README.md` (up to 12,000 characters); if neither exists, excerpts of a few key source and manifest files;
- up to 300 file paths, the `scripts` of `package.json`, and the step names of the previous plan.

**To score steps:** the goal summary and, for each step being scored, its name and criterion, scores, check results (including the test summary line), and a code excerpt: the `git diff` of the step's files since the last analyzed commit, or the beginning of some of those files.

The extension does not filter secrets out of these excerpts.

Provider order with `projectPilot.provider = auto`: IDE models (`vscode.lm`, which may not be Claude) → `claude -p` CLI → Anthropic API (key stored in the IDE's secure storage). If a provider fails or returns invalid JSON, the same content goes to the next one.

## Files
The extension stores its data in `.projectpilot/` in your project: `state.json` (plan + history) and `tests.json` (last 30 test runs). Add `.projectpilot/` to your project's `.gitignore`.

## Architecture
```
CLAUDE.md goal · code/git · your test terminal
                     │
          extension.ts (orchestrator)
   ┌─────────┬───────────┬──────────┬──────────┐
 ai.ts    checks.ts    tests.ts   util.ts    ui.ts
 (IDE/    (local       (terminal  (git/      (dashboard and
 CLI/API) measures)    capture)   files)      sidebar HTML)
                     │
     .projectpilot/state.json · tests.json
                     │
        Dashboard · sidebar · status bar
```

## Install
Download `project-pilot-1.0.0.vsix` from the [v1.0.0 release](https://github.com/SamuelNky/project-pilot/releases/tag/v1.0.0), or [build it from source](#build-from-source). Then, in VS Code / Antigravity: Extensions → `…` → **Install from VSIX…** → reload the window.

## Build from source
Requires Node 20+ and VS Code 1.93+ (or a compatible IDE).
```bash
git clone https://github.com/SamuelNky/project-pilot.git
cd project-pilot
npm install
npm run compile      # TypeScript → out/
npm run package      # builds project-pilot-<version>.vsix
```

## Usage
1. Open a project, ideally with a `CLAUDE.md` that has a goal / roadmap section. Without one, `GOAL.md` or `README.md` is used; without those, the AI infers the goal from the code.
2. Click the Project Pilot icon in the activity bar → **Open dashboard** → **Generate plan and analyze**. After that, use **Analyze**.
3. Click **Run tests for capped steps** to prove steps work, then **Analyze** again to update the scores.

## Buttons
| Button | Effect |
|---|---|
| **Analyze** | Measures locally; asks the AI only about changed steps (or rebuilds the plan if the goal changed) |
| **More → Re-score everything** | Re-scores every step with AI |
| **More → Rebuild steps from goal** | Rebuilds the plan, then re-scores every step |
| **Run tests for capped steps** / **Run this step's tests** | Runs the related test files in a terminal; shown when a capped step has test files |

## Commands
All commands start with **Project Pilot:** in the Command Palette.

| Command | Effect |
|---|---|
| **Open dashboard** | Opens the dashboard |
| **Analyze (changed steps)** | Same as **Analyze** |
| **Full analysis** | Same as **Re-score everything** |
| **Regenerate plan** | Same as **Rebuild steps from goal** |
| **Run tests for capped steps** | Same as the button |
| **Set Anthropic API key** | Saves the key in the IDE's secure storage |

## Settings
| Setting | Default | Meaning |
|---|---|---|
| `projectPilot.provider` | `auto` | `auto`, `lm` (IDE models), `cli` (`claude`) or `api` |
| `projectPilot.claudePath` | empty | Path to the `claude` binary, if it is not found |
| `projectPilot.planModel` | `claude-sonnet-5-5` | Model that builds the plan (`api` provider only) |
| `projectPilot.scoreModel` | `claude-haiku-5-5` | Model that scores steps (`api` provider only) |

## License
[MIT](LICENSE)
