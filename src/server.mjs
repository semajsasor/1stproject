#!/usr/bin/env node

import { spawn } from "node:child_process";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import process from "node:process";
import { createPromptModelPlan } from "./prompt-model.mjs";

const SERVER_INFO = {
  name: "blender-local-mcp",
  version: "0.1.0"
};

const DEBUG_LOG_PATH = path.join(process.cwd(), ".mcp-debug.log");
let outputMode = "content-length";
let negotiatedProtocolVersion = "2025-11-25";

const TOOLS = [
  {
    name: "apply_prompt_model",
    description: "Converts a constrained natural-language prompt into Blender geometry, writes it into a target collection, and saves the .blend file.",
    inputSchema: {
      type: "object",
      additionalProperties: false,
      required: ["prompt"],
      properties: {
        prompt: {
          type: "string",
          description: "Natural-language prompt. Best results come from primitive-oriented requests like 'a red box 2x1x3m at 0 0 1; a blue sphere radius 0.5m at 3 0 1'."
        },
        blend_file: {
          type: "string",
          description: "Optional target .blend file. If omitted, the server uses Blender's bundled startup scene and saves to that path."
        },
        collection_name: {
          type: "string",
          description: "Optional target collection. Defaults to AI_Generated."
        },
        replace_collection: {
          type: "boolean",
          description: "Whether to clear the target collection before creating new objects. Defaults to true."
        },
        save_after: {
          type: "boolean",
          description: "Whether to save the .blend file after applying the prompt. Defaults to true."
        },
        timeout_ms: {
          type: "integer",
          minimum: 1,
          description: "Optional timeout in milliseconds. Defaults to 120000."
        }
      }
    }
  },
  {
    name: "run_blender_test",
    description: "Runs a lightweight Blender background test to verify Blender can launch and execute Python.",
    inputSchema: {
      type: "object",
      additionalProperties: false,
      properties: {
        blend_file: {
          type: "string",
          description: "Optional path to a .blend file to open before running the test."
        },
        timeout_ms: {
          type: "integer",
          minimum: 1,
          description: "Optional timeout in milliseconds. Defaults to 60000."
        },
        extra_args: {
          type: "array",
          items: { type: "string" },
          description: "Optional extra Blender CLI arguments."
        }
      }
    }
  },
  {
    name: "install_addon_zip",
    description: "Installs a Blender addon from a zip file and optionally enables a module.",
    inputSchema: {
      type: "object",
      additionalProperties: false,
      required: ["zip_path"],
      properties: {
        zip_path: {
          type: "string",
          description: "Path to the addon zip file."
        },
        module_name: {
          type: "string",
          description: "Addon module name to enable after install. If omitted, the zip is installed but not enabled."
        },
        timeout_ms: {
          type: "integer",
          minimum: 1,
          description: "Optional timeout in milliseconds. Defaults to 120000."
        }
      }
    }
  },
  {
    name: "open_blend_and_execute_script",
    description: "Opens a .blend file in background mode and executes a Python script within Blender.",
    inputSchema: {
      type: "object",
      additionalProperties: false,
      required: ["blend_file"],
      properties: {
        blend_file: {
          type: "string",
          description: "Path to the .blend file."
        },
        script_path: {
          type: "string",
          description: "Path to a Python script to execute."
        },
        script_text: {
          type: "string",
          description: "Inline Python script content to execute. Used when script_path is not provided."
        },
        timeout_ms: {
          type: "integer",
          minimum: 1,
          description: "Optional timeout in milliseconds. Defaults to 120000."
        },
        extra_args: {
          type: "array",
          items: { type: "string" },
          description: "Optional extra Blender CLI arguments."
        }
      }
    }
  },
  {
    name: "export_scene_report",
    description: "Opens a .blend file and exports a JSON scene summary.",
    inputSchema: {
      type: "object",
      additionalProperties: false,
      required: ["blend_file"],
      properties: {
        blend_file: {
          type: "string",
          description: "Path to the .blend file."
        },
        output_path: {
          type: "string",
          description: "Optional destination path for the JSON report."
        },
        timeout_ms: {
          type: "integer",
          minimum: 1,
          description: "Optional timeout in milliseconds. Defaults to 120000."
        }
      }
    }
  }
];

let buffer = Buffer.alloc(0);

process.stdin.on("data", (chunk) => {
  debugLog(`stdin chunk (${chunk.length} bytes): ${JSON.stringify(chunk.toString("utf8"))}`);
  buffer = Buffer.concat([buffer, chunk]);
  drainBuffer().catch((error) => {
    debugLog(`drainBuffer error: ${error.stack || error.message}`);
    writeErrorNotification(error);
  });
});

process.stdin.on("end", () => {
  debugLog("stdin end");
  process.exit(0);
});

async function drainBuffer() {
  while (true) {
    const headerInfo = findHeaderBoundary(buffer);
    if (headerInfo) {
      const { headerEnd, separatorLength } = headerInfo;
      const headerText = buffer.subarray(0, headerEnd).toString("utf8");
      const contentLength = parseContentLength(headerText);
      const messageEnd = headerEnd + separatorLength + contentLength;
      if (buffer.length < messageEnd) {
        return;
      }

      const payload = buffer.subarray(headerEnd + separatorLength, messageEnd).toString("utf8");
      buffer = buffer.subarray(messageEnd);
      await processPayload(payload);
      continue;
    }

    const lineEnd = buffer.indexOf("\n");
    if (lineEnd === -1) {
      return;
    }

    const payload = buffer.subarray(0, lineEnd).toString("utf8").trim();
    buffer = buffer.subarray(lineEnd + 1);
    if (!payload) {
      continue;
    }
    await processPayload(payload);
  }
}

async function processPayload(payload) {
  outputMode = "newline";
  let message;
  try {
    message = JSON.parse(payload);
    debugLog(`received message: ${payload}`);
  } catch (error) {
    debugLog(`json parse error: ${error.message}; payload=${JSON.stringify(payload)}`);
    writeErrorResponse(null, -32700, `Invalid JSON: ${error.message}`);
    return;
  }

  handleMessage(message).catch((error) => {
    const id = Object.prototype.hasOwnProperty.call(message, "id") ? message.id : null;
    writeErrorResponse(id, -32603, error.message);
  });
}

function findHeaderBoundary(currentBuffer) {
  const crlfIndex = currentBuffer.indexOf("\r\n\r\n");
  const lfIndex = currentBuffer.indexOf("\n\n");

  if (crlfIndex === -1 && lfIndex === -1) {
    return null;
  }

  if (crlfIndex !== -1 && (lfIndex === -1 || crlfIndex <= lfIndex)) {
    return {
      headerEnd: crlfIndex,
      separatorLength: 4
    };
  }

  return {
    headerEnd: lfIndex,
    separatorLength: 2
  };
}

function parseContentLength(headerText) {
  const lines = headerText.split("\r\n");
  for (const line of lines) {
    const separator = line.indexOf(":");
    if (separator === -1) {
      continue;
    }
    const key = line.slice(0, separator).trim().toLowerCase();
    const value = line.slice(separator + 1).trim();
    if (key === "content-length") {
      const parsed = Number.parseInt(value, 10);
      if (!Number.isFinite(parsed) || parsed < 0) {
        throw new Error(`Invalid Content-Length header: ${value}`);
      }
      return parsed;
    }
  }
  throw new Error("Missing Content-Length header");
}

async function handleMessage(message) {
  debugLog(`handleMessage method=${message?.method ?? "<none>"} id=${message?.id ?? "<none>"}`);
  if (!message || typeof message !== "object") {
    writeErrorResponse(null, -32600, "Invalid request");
    return;
  }

  if (!Object.prototype.hasOwnProperty.call(message, "method")) {
    return;
  }

  const { id, method, params } = message;

  if (method === "initialize") {
    negotiatedProtocolVersion = typeof params?.protocolVersion === "string" ? params.protocolVersion : negotiatedProtocolVersion;
    writeResponse(id, {
      protocolVersion: negotiatedProtocolVersion,
      capabilities: {
        tools: {
          listChanged: false
        }
      },
      serverInfo: SERVER_INFO
    });
    return;
  }

  if (method === "notifications/initialized") {
    return;
  }

  if (method === "tools/list") {
    writeResponse(id, { tools: TOOLS });
    return;
  }

  if (method === "tools/call") {
    let result;
    try {
      result = await callTool(params);
    } catch (error) {
      result = formatToolError(error);
    }
    writeResponse(id, result);
    return;
  }

  writeErrorResponse(id ?? null, -32601, `Method not found: ${method}`);
}

async function callTool(params) {
  if (!params || typeof params !== "object") {
    throw new Error("tools/call params must be an object");
  }

  const { name, arguments: args } = params;
  switch (name) {
    case "apply_prompt_model":
      return await applyPromptModel(args ?? {});
    case "run_blender_test":
      return await runBlenderTest(args ?? {});
    case "install_addon_zip":
      return await installAddonZip(args ?? {});
    case "open_blend_and_execute_script":
      return await openBlendAndExecuteScript(args ?? {});
    case "export_scene_report":
      return await exportSceneReport(args ?? {});
    default:
      throw new Error(`Unknown tool: ${name}`);
  }
}

async function applyPromptModel(args) {
  const prompt = optionalString(args.prompt, "prompt");
  const blendFile = optionalString(args.blend_file, "blend_file");
  const collectionName = optionalString(args.collection_name, "collection_name") ?? "AI_Generated";
  const replaceCollection = optionalBoolean(args.replace_collection, "replace_collection", true);
  const saveAfter = optionalBoolean(args.save_after, "save_after", true);
  const timeoutMs = normalizeTimeout(args.timeout_ms, 120000);

  if (blendFile) {
    await assertReadableFile(blendFile, "blend_file");
  }

  const plan = createPromptModelPlan({
    prompt,
    blendFile,
    collectionName,
    replaceCollection,
    saveAfter
  });

  const execution = await runBlender({
    blendFile: plan.sourceBlendFile,
    scriptText: plan.scriptText,
    timeoutMs
  });

  return formatToolResult({
    ...execution,
    summary: `Prompt model applied to ${plan.targetBlendFile}`,
    extraStructured: {
      prompt,
      parsed_prompt: plan.parsedPrompt
    }
  });
}

async function runBlenderTest(args) {
  const timeoutMs = normalizeTimeout(args.timeout_ms, 60000);
  const blendFile = optionalString(args.blend_file, "blend_file");
  const extraArgs = normalizeStringArray(args.extra_args, "extra_args");

  const scriptText = `
import bpy
import json

payload = {
    "version_string": bpy.app.version_string,
    "background": bpy.app.background,
    "file_path": bpy.data.filepath,
    "scene_count": len(bpy.data.scenes),
    "object_count": len(bpy.data.objects),
}
print("BLENDER_TEST_RESULT=" + json.dumps(payload, sort_keys=True))
`;

  const execution = await runBlender({
    blendFile,
    scriptText,
    timeoutMs,
    extraArgs
  });

  return formatToolResult({
    ...execution,
    summary: "Blender background test completed."
  });
}

async function installAddonZip(args) {
  const zipPath = requiredPath(args.zip_path, "zip_path");
  const moduleName = optionalString(args.module_name, "module_name");
  const timeoutMs = normalizeTimeout(args.timeout_ms, 120000);

  await assertReadableFile(zipPath, "zip_path");

  const scriptText = `
import addon_utils
import bpy
import json

zip_path = ${JSON.stringify(zipPath)}
module_name = ${JSON.stringify(moduleName)}

bpy.ops.preferences.addon_install(filepath=zip_path, overwrite=True)
enabled = False
if module_name:
    bpy.ops.preferences.addon_enable(module=module_name)
    bpy.ops.wm.save_userpref()
    enabled = module_name in bpy.context.preferences.addons.keys()

payload = {
    "zip_path": zip_path,
    "module_name": module_name,
    "enabled": enabled,
    "installed_modules": sorted(module.__name__ for module in addon_utils.modules()),
}
print("BLENDER_ADDON_RESULT=" + json.dumps(payload, sort_keys=True))
`;

  const execution = await runBlender({
    scriptText,
    timeoutMs
  });

  return formatToolResult({
    ...execution,
    summary: "Addon installation command completed."
  });
}

async function openBlendAndExecuteScript(args) {
  const blendFile = requiredPath(args.blend_file, "blend_file");
  const scriptPath = optionalString(args.script_path, "script_path");
  const scriptText = optionalString(args.script_text, "script_text");
  const timeoutMs = normalizeTimeout(args.timeout_ms, 120000);
  const extraArgs = normalizeStringArray(args.extra_args, "extra_args");

  await assertReadableFile(blendFile, "blend_file");

  if (!scriptPath && !scriptText) {
    throw new Error("Either script_path or script_text is required");
  }

  if (scriptPath) {
    await assertReadableFile(scriptPath, "script_path");
  }

  const execution = await runBlender({
    blendFile,
    scriptPath,
    scriptText,
    timeoutMs,
    extraArgs
  });

  return formatToolResult({
    ...execution,
    summary: "Blender script execution completed."
  });
}

async function exportSceneReport(args) {
  const blendFile = requiredPath(args.blend_file, "blend_file");
  const outputPath = optionalString(args.output_path, "output_path");
  const timeoutMs = normalizeTimeout(args.timeout_ms, 120000);

  await assertReadableFile(blendFile, "blend_file");

  const targetPath = outputPath ? path.resolve(outputPath) : path.join(os.tmpdir(), `scene-report-${Date.now()}.json`);

  const scriptText = `
import bpy
import json
from pathlib import Path

target_path = Path(${JSON.stringify(targetPath)})

payload = {
    "file_path": bpy.data.filepath,
    "scenes": [
        {
            "name": scene.name,
            "object_count": len(scene.objects),
            "frame_start": scene.frame_start,
            "frame_end": scene.frame_end,
            "render_engine": scene.render.engine,
        }
        for scene in bpy.data.scenes
    ],
    "objects": [
        {
            "name": obj.name,
            "type": obj.type,
            "data_name": obj.data.name if obj.data else None,
            "collection_names": sorted(collection.name for collection in obj.users_collection),
        }
        for obj in bpy.data.objects
    ],
    "collections": sorted(collection.name for collection in bpy.data.collections),
    "materials": sorted(material.name for material in bpy.data.materials),
    "meshes": sorted(mesh.name for mesh in bpy.data.meshes),
}

target_path.parent.mkdir(parents=True, exist_ok=True)
target_path.write_text(json.dumps(payload, indent=2, sort_keys=True), encoding="utf-8")
print("SCENE_REPORT_PATH=" + str(target_path))
print("SCENE_REPORT_JSON=" + json.dumps(payload, sort_keys=True))
`;

  const execution = await runBlender({
    blendFile,
    scriptText,
    timeoutMs
  });

  return formatToolResult({
    ...execution,
    summary: `Scene report exported to ${targetPath}`,
    extraStructured: {
      output_path: targetPath
    }
  });
}

async function runBlender({ blendFile, scriptPath, scriptText, timeoutMs, extraArgs = [] }) {
  const blenderPath = resolveBlenderExecutable();
  const tempScript = scriptPath ? null : await writeTempScript(scriptText);
  const finalScriptPath = scriptPath ?? tempScript.scriptPath;

  const args = ["--background"];
  if (blendFile) {
    args.push(path.resolve(blendFile));
  }
  args.push(...extraArgs);
  args.push("--python", finalScriptPath);

  try {
    const result = await spawnProcess(blenderPath, args, timeoutMs);
    return {
      command: blenderPath,
      args,
      ...result
    };
  } finally {
    if (tempScript) {
      await fs.rm(tempScript.tempDir, { recursive: true, force: true });
    }
  }
}

function resolveBlenderExecutable() {
  const configured = process.env.BLENDER_PATH || process.env.BLENDER_EXECUTABLE;
  if (configured && configured.trim()) {
    return configured.trim();
  }
  return "blender";
}

async function writeTempScript(scriptText) {
  if (!scriptText || typeof scriptText !== "string") {
    throw new Error("scriptText must be a non-empty string");
  }

  const tempDir = await fs.mkdtemp(path.join(os.tmpdir(), "blender-mcp-"));
  const scriptPath = path.join(tempDir, "script.py");
  await fs.writeFile(scriptPath, scriptText, "utf8");
  return { tempDir, scriptPath };
}

async function spawnProcess(command, args, timeoutMs) {
  return await new Promise((resolve, reject) => {
    const child = spawn(command, args, {
      windowsHide: true,
      stdio: ["ignore", "pipe", "pipe"]
    });

    let stdout = "";
    let stderr = "";
    let finished = false;

    const timer = setTimeout(() => {
      if (finished) {
        return;
      }
      finished = true;
      child.kill();
      reject(new Error(`Process timed out after ${timeoutMs}ms`));
    }, timeoutMs);

    child.stdout.on("data", (chunk) => {
      stdout += chunk.toString("utf8");
    });

    child.stderr.on("data", (chunk) => {
      stderr += chunk.toString("utf8");
    });

    child.on("error", (error) => {
      if (finished) {
        return;
      }
      finished = true;
      clearTimeout(timer);
      reject(new Error(`Failed to start Blender process: ${error.message}`));
    });

    child.on("close", (code, signal) => {
      if (finished) {
        return;
      }
      finished = true;
      clearTimeout(timer);
      if (code !== 0) {
        reject(new Error(`Blender exited with code ${code}${signal ? ` (signal ${signal})` : ""}\n${stderr || stdout}`.trim()));
        return;
      }
      resolve({
        exitCode: code,
        stdout,
        stderr
      });
    });
  });
}

function formatToolResult({ summary, command, args, exitCode, stdout, stderr, extraStructured = {} }) {
  return {
    content: [
      {
        type: "text",
        text: [
          summary,
          `Command: ${[command, ...args].join(" ")}`,
          `Exit code: ${exitCode}`,
          stdout ? `STDOUT:\n${stdout.trim()}` : "STDOUT:\n<empty>",
          stderr ? `STDERR:\n${stderr.trim()}` : "STDERR:\n<empty>"
        ].join("\n\n")
      }
    ],
    structuredContent: {
      summary,
      command,
      args,
      exit_code: exitCode,
      stdout,
      stderr,
      ...extraStructured
    },
    isError: false
  };
}

function formatToolError(error) {
  const message = error instanceof Error ? error.message : String(error);
  return {
    content: [
      {
        type: "text",
        text: message
      }
    ],
    structuredContent: {
      error: message
    },
    isError: true
  };
}

function writeResponse(id, result) {
  debugLog(`writeResponse id=${id}`);
  writeMessage({
    jsonrpc: "2.0",
    id,
    result
  });
}

function writeErrorResponse(id, code, message) {
  debugLog(`writeErrorResponse id=${id} code=${code} message=${message}`);
  writeMessage({
    jsonrpc: "2.0",
    id,
    error: {
      code,
      message
    }
  });
}

function writeErrorNotification(error) {
  debugLog(`writeErrorNotification message=${error.message}`);
  writeMessage({
    jsonrpc: "2.0",
    method: "notifications/message",
    params: {
      level: "error",
      data: error.message
    }
  });
}

function writeMessage(message) {
  const payload = Buffer.from(JSON.stringify(message), "utf8");
  debugLog(`stdout message (${payload.length} bytes): ${JSON.stringify(payload.toString("utf8"))}`);
  if (outputMode === "newline") {
    process.stdout.write(payload);
    process.stdout.write("\n");
    return;
  }
  process.stdout.write(`Content-Length: ${payload.length}\r\n\r\n`);
  process.stdout.write(payload);
}

function debugLog(message) {
  const line = `[${new Date().toISOString()}] ${message}\n`;
  fs.appendFile(DEBUG_LOG_PATH, line, "utf8").catch(() => {});
}

function normalizeTimeout(value, fallback) {
  if (value === undefined) {
    return fallback;
  }
  if (!Number.isInteger(value) || value < 1) {
    throw new Error("timeout_ms must be a positive integer");
  }
  return value;
}

function normalizeStringArray(value, fieldName) {
  if (value === undefined) {
    return [];
  }
  if (!Array.isArray(value) || !value.every((item) => typeof item === "string")) {
    throw new Error(`${fieldName} must be an array of strings`);
  }
  return value;
}

function optionalString(value, fieldName) {
  if (value === undefined || value === null) {
    return undefined;
  }
  if (typeof value !== "string" || !value.trim()) {
    throw new Error(`${fieldName} must be a non-empty string when provided`);
  }
  return value;
}

function optionalBoolean(value, fieldName, fallback) {
  if (value === undefined || value === null) {
    return fallback;
  }
  if (typeof value !== "boolean") {
    throw new Error(`${fieldName} must be a boolean when provided`);
  }
  return value;
}

function requiredPath(value, fieldName) {
  const result = optionalString(value, fieldName);
  if (!result) {
    throw new Error(`${fieldName} is required`);
  }
  return path.resolve(result);
}

async function assertReadableFile(filePath, fieldName) {
  try {
    const stats = await fs.stat(filePath);
    if (!stats.isFile()) {
      throw new Error(`${fieldName} must point to a file`);
    }
  } catch (error) {
    throw new Error(`${fieldName} is not readable: ${filePath}`);
  }
}
