# Blender MCP Server

This repo contains a local STDIO MCP server for Blender automation.

It exposes exactly these tools:

- `apply_prompt_model`
- `run_blender_test`
- `install_addon_zip`
- `open_blend_and_execute_script`
- `export_scene_report`

## Requirements

- Node.js 20 or newer
- Blender available on `PATH`, or set `BLENDER_PATH` to the Blender executable

## Run

```powershell
node .\src\server.mjs
```

For the Blender install detected on this PC:

```powershell
.\start-blender-mcp.ps1
```

Example MCP client config:

```json
{
  "mcpServers": {
    "blender-local": {
      "command": "node",
      "args": ["C:/Users/james/OneDrive/Documents/GitHub/1stproject/src/server.mjs"],
      "env": {
        "BLENDER_PATH": "C:/Program Files/Blender Foundation/Blender 5.0/blender.exe"
      }
    }
  }
}
```

## Verify MCP Handshake

```powershell
node .\scripts\check-server.mjs
```

The handshake can be verified without Blender installed. Tool execution requires Blender on `PATH` or `BLENDER_PATH` set to a valid executable.

## Tool Inputs

### `run_blender_test`

Accepts:

- `blend_file` optional string
- `timeout_ms` optional integer
- `extra_args` optional string array

Runs Blender in background mode and confirms Python execution works.

### `apply_prompt_model`

Accepts:

- `prompt` required string
- `blend_file` optional string
- `collection_name` optional string
- `replace_collection` optional boolean
- `save_after` optional boolean
- `timeout_ms` optional integer

This is the first prompt-to-Blender MVP. It parses constrained prompts into primitive geometry and writes the result into a collection, defaulting to `AI_Generated`.

Prompt examples:

- `a red box 2x1x3m at 0 0 1`
- `a blue sphere radius 0.5m at 3 0 1 and a green cylinder 1x1x2m at -3 0 1`
- `a beige plane 6x6m at 0 0 0 rot 0 0 0`

Current limitations:

- Best for primitives and simple parametric scene blocking
- Updates the `.blend` file on disk in background mode
- If Blender already has that file open in the GUI, you still need to reload it to see the change
- If `blend_file` is omitted, the tool opens Blender's bundled startup scene and saves the result to `prompt-model-output.blend` in the repo root

### `install_addon_zip`

Accepts:

- `zip_path` required string
- `module_name` optional string
- `timeout_ms` optional integer

Installs an addon zip. If `module_name` is provided, the server enables it and saves Blender user preferences.

### `open_blend_and_execute_script`

Accepts:

- `blend_file` required string
- `script_path` optional string
- `script_text` optional string
- `timeout_ms` optional integer
- `extra_args` optional string array

Either `script_path` or `script_text` must be supplied.

### `export_scene_report`

Accepts:

- `blend_file` required string
- `output_path` optional string
- `timeout_ms` optional integer

Exports a JSON report containing scenes, objects, collections, materials, and meshes.
