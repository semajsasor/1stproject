# Progress Handoff

## Current Goal

Build a prompt-to-Blender workflow so a user can describe a 3D model in chat and have the result written into Blender automatically.

## What Exists Now

This repo already had a local STDIO MCP server for Blender automation.

Existing tools before this round:

- `run_blender_test`
- `install_addon_zip`
- `open_blend_and_execute_script`
- `export_scene_report`

New tool added in this round:

- `apply_prompt_model`

## Files Changed

- `src/server.mjs`
- `src/prompt-model.mjs`
- `README.md`

## What Was Implemented

### 1. New MCP Tool

Added `apply_prompt_model` to `src/server.mjs`.

Inputs:

- `prompt` required
- `blend_file` optional
- `collection_name` optional, defaults to `AI_Generated`
- `replace_collection` optional, defaults to `true`
- `save_after` optional, defaults to `true`
- `timeout_ms` optional

Behavior:

- parses a constrained natural-language prompt
- generates Blender Python
- opens Blender in background mode
- writes generated objects into a target collection
- saves the target `.blend`

### 2. Prompt Parser / Script Generator

Added `src/prompt-model.mjs`.

Current prompt support is intentionally narrow and reliable:

- primitives: box, sphere, cylinder, cone, plane, torus, monkey
- colors by keyword
- hex color support like `#ff8800`
- dimensions such as `2x1x3m`
- sphere radius like `radius 0.5m`
- location like `at 0 0 1`
- rotation like `rot 0 0 45`
- multiple objects joined with `and`, `;`, or newlines

Generated objects are tagged with custom properties:

- `ai_generated`
- `ai_prompt`
- `ai_source_text`

### 3. Save Behavior

Important detail:

- if `blend_file` is provided, Blender opens and saves that file
- if `blend_file` is omitted, Blender opens a bundled startup scene and saves output to `prompt-model-output.blend` in the repo root

This was changed deliberately to avoid trying to save into Blender's install directory.

## Verification Done

### Syntax / Load Checks

Confirmed both modules load in Node:

- `src/prompt-model.mjs`
- `src/server.mjs`

### Parser Check

Prompt tested:

`a red box 2x1x3m at 0 0 1 and a blue sphere radius 0.5m at 3 0 1`

Parser result:

- object 1: red box
- object 2: blue UV sphere

### Real Blender Execution

Verified with Blender 5.0 at:

- `C:\Program Files\Blender Foundation\Blender 5.0\blender.exe`

Verified against:

- `coconut_tree.blend`

Observed result:

- Blender opened the file in background mode
- saved successfully
- emitted `PROMPT_MODEL_RESULT`
- created objects:
  - `box_1`
  - `uv_sphere_2`

## Known Limitations

### 1. Not Live in an Already-Open Blender Window

This system edits the `.blend` file on disk in background mode.

If the same file is already open in Blender GUI, the user still needs to reload the file to see changes.

This is the main gap between the current MVP and the user's desired experience.

### 2. Prompt Understanding Is Constrained

This is not a general text-to-3D modeler.

It currently handles:

- scene blocking
- primitive-based objects
- simple parametric requests

It does not reliably handle:

- organic models
- detailed topology
- arbitrary artistic interpretation
- complex boolean modeling workflows from free text

### 3. Material API Warning

Blender emitted a deprecation warning related to `Material.use_nodes`, expected to be removed in Blender 6.0.

It did not block execution in Blender 5.0.1, but should be cleaned up before future Blender-version upgrades.

### 4. Sandbox / Spawn Notes

`node scripts/check-server.mjs` failed inside the sandbox with `spawn EPERM`.

Direct Blender verification worked only after requesting escalated execution.

## Recommended Next Steps

### Highest Priority

Build a Blender addon bridge for live updates in the open Blender session.

Target behavior:

- user types prompt here
- local process writes prompt to a queue, socket, or watched file
- Blender addon inside the open GUI session receives it
- addon applies generated objects directly to the current scene
- viewport updates immediately without reopening or reloading

### Practical Implementation Path

1. Create a Blender addon inside this repo.
2. Add a timer or lightweight local socket listener in Blender.
3. Reuse the parsing/generation logic, or move it into a shared format.
4. Apply updates into `AI_Generated` in the current open scene.
5. Add a safe replace mode vs append mode.

### Secondary Improvements

- improve prompt parsing with explicit grammar instead of regex-only extraction
- support materials more robustly
- support object naming and grouping better
- support scaling units more broadly
- support lights and cameras from prompt
- export parser result separately for debugging
- add automated tests for prompt parsing

## Suggested Usage Right Now

Use `apply_prompt_model` for primitive-oriented prompts and treat it as a background `.blend` updater, not a live in-window modeling assistant.

Example prompt:

`a beige plane 6x6m at 0 0 0 and a red box 2x1x3m at 0 0 1.5 and a blue sphere radius 0.5m at 3 0 1`

## User Intent To Preserve

The user explicitly wants this experience:

"if i have 3d model idea i will prompt here and it will automatically reflect in my blender"

So future work should optimize for live reflection in the open Blender app, not just offline file mutation.
