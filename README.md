# Project Pilot

A project-progress dashboard for VS Code / Antigravity. It reads your project's goal (from `CLAUDE.md`), splits it into steps, and scores each step from the **real code**, not from commit messages.

## Demo video

[![Watch the 54-second dashboard tour](https://raw.githubusercontent.com/SamuelNky/project-pilot/main/docs/demo-poster.png)](https://github.com/SamuelNky/project-pilot/blob/main/docs/demo.mp4)

▶ [Watch the 54-second dashboard tour](https://github.com/SamuelNky/project-pilot/blob/main/docs/demo.mp4) (demo data).

Music: "4am" by KaizanBlu (CC BY), https://youtu.be/6VM9-HW-8dI, trimmed.

## How scores are computed

| | Local (free, deterministic) | AI (costs tokens, can vary slightly) |
|---|---|---|
| What | Files exist, keywords in code, TODOs/stubs, IDE errors, results of tests **you** run | Builds the step list from your goal, refines a step's score, judges if a step needs tests, writes summary / next actions / risks |
| When | Every **Analyze** click | Only for steps whose code changed (or **Re-score everything**) |
| Limit | Does not understand the code | Cannot move a score more than ±25 points away from the local measure |

Nothing runs in the background: analysis starts only when you click.

### Caps
- **70%** — code looks done but no test has proven it works. Only passing tests lift the cap.
- **50%** — one of the step's tests is failing.
- Steps the AI judges untestable (docs, design, config…) are not capped.

### Tests
The extension never runs tests by itself. You click **Run tests for capped steps** (or a step's button): it opens a visible terminal, you can interrupt it, and the output is captured. Environment errors (missing module, Ctrl+C) are ignored, they say nothing about your code.

### Cost control
Each step gets a fingerprint (content of its files). Same fingerprint as last analysis = same score, no AI call. Running tests never triggers an AI call.

## What leaves your machine
Only when the AI is called: the goal sections of `CLAUDE.md`, the file list, and short code excerpts of the steps that changed. Provider order (`projectPilot.provider = auto`): IDE models (`vscode.lm`) → `claude -p` CLI → Anthropic API key (stored in the IDE's secure storage).

## Files
Everything is stored in `.projectpilot/` in your project: `state.json` (plan + history) and `tests.json` (last test runs).

## Architecture
```
CLAUDE.md goal · code/git · your test terminal
              │
        extension.ts (orchestrator)
   ┌──────┬────────┬────────┬────────┐
 ai.ts  checks.ts  tests.ts  util.ts
 (IDE/CLI/API) (local measures) (terminal capture) (git/files/json)
              │
     .projectpilot/state.json · tests.json
              │
 Dashboard · sidebar · status bar
```

## Install
Download `project-pilot-1.0.0.vsix`, then in VS Code / Antigravity: Extensions → `…` → **Install from VSIX…** → reload the window.

## Build from source
```bash
npm install
npm run compile      # TypeScript → out/
npm run package      # builds project-pilot-<version>.vsix
```
Requires Node 18+. Press `F5` in VS Code to launch an Extension Development Host.

## Usage
1. Open a project that has a `CLAUDE.md` with a goal / roadmap section (or a `GOAL.md` / `README.md`; otherwise the AI infers the goal from the code).
2. Click the Project Pilot icon in the activity bar → **Analyze**.
3. Run the tests of capped steps (**Run tests for capped steps**) to lift the 70% cap.

## Settings
- `projectPilot.provider`: `auto` (default) | `lm` | `cli` | `api`
- `projectPilot.claudePath`, `projectPilot.planModel`, `projectPilot.scoreModel`
- Command **Project Pilot: Set Anthropic API key** (stored in the IDE's secure storage)
