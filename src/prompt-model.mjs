import path from "node:path";

const SHAPE_ALIASES = new Map([
  ["box", "box"],
  ["cube", "box"],
  ["rectangular prism", "box"],
  ["sphere", "uv_sphere"],
  ["uv sphere", "uv_sphere"],
  ["ball", "uv_sphere"],
  ["cylinder", "cylinder"],
  ["cone", "cone"],
  ["plane", "plane"],
  ["floor", "plane"],
  ["ground", "plane"],
  ["torus", "torus"],
  ["donut", "torus"],
  ["monkey", "monkey"],
  ["suzanne", "monkey"]
]);

const COLOR_KEYWORDS = {
  red: [0.80, 0.18, 0.14, 1.0],
  orange: [0.90, 0.45, 0.12, 1.0],
  yellow: [0.92, 0.78, 0.16, 1.0],
  green: [0.20, 0.60, 0.24, 1.0],
  blue: [0.18, 0.42, 0.82, 1.0],
  navy: [0.08, 0.15, 0.40, 1.0],
  cyan: [0.18, 0.70, 0.78, 1.0],
  teal: [0.08, 0.55, 0.52, 1.0],
  purple: [0.42, 0.22, 0.65, 1.0],
  pink: [0.88, 0.42, 0.62, 1.0],
  white: [0.90, 0.90, 0.90, 1.0],
  gray: [0.50, 0.50, 0.50, 1.0],
  grey: [0.50, 0.50, 0.50, 1.0],
  black: [0.08, 0.08, 0.08, 1.0],
  brown: [0.36, 0.22, 0.10, 1.0],
  beige: [0.78, 0.70, 0.56, 1.0]
};

const DEFAULT_SIZE = {
  box: [2, 2, 2],
  uv_sphere: [1, 1, 1],
  cylinder: [1, 1, 2],
  cone: [1, 1, 2],
  plane: [2, 2, 0.01],
  torus: [1, 1, 0.35],
  monkey: [1.5, 1.2, 1.2]
};

const DEFAULT_COLOR = [0.72, 0.72, 0.72, 1.0];
const STARTUP_BLEND = "C:\\Program Files\\Blender Foundation\\Blender 5.0\\5.0\\scripts\\startup\\bl_app_templates_system\\Sculpting\\startup.blend";
const DEFAULT_OUTPUT_BLEND = path.resolve("prompt-model-output.blend");

export function createPromptModelPlan({
  prompt,
  blendFile,
  collectionName = "AI_Generated",
  replaceCollection = true,
  saveAfter = true
}) {
  if (typeof prompt !== "string" || !prompt.trim()) {
    throw new Error("prompt must be a non-empty string");
  }

  const sourceBlendFile = blendFile ? path.resolve(blendFile) : STARTUP_BLEND;
  const targetBlendFile = blendFile ? path.resolve(blendFile) : DEFAULT_OUTPUT_BLEND;
  const objects = parsePrompt(prompt);
  const scriptText = buildBlenderScript({
    prompt,
    objects,
    collectionName,
    blendFile: targetBlendFile,
    replaceCollection,
    saveAfter
  });

  return {
    sourceBlendFile,
    targetBlendFile,
    scriptText,
    parsedPrompt: {
      collection_name: collectionName,
      replace_collection: replaceCollection,
      save_after: saveAfter,
      startup_blend_used: !blendFile,
      output_blend_file: targetBlendFile,
      object_count: objects.length,
      objects
    }
  };
}

function parsePrompt(prompt) {
  const segments = prompt
    .split(/[;\n]+|(?:\s+and\s+(?=(?:a|an|\d+)\s+(?:red|orange|yellow|green|blue|navy|cyan|teal|purple|pink|white|gray|grey|black|brown|beige|\w+\s+)?(?:box|cube|rectangular prism|sphere|uv sphere|ball|cylinder|cone|plane|floor|ground|torus|donut|monkey|suzanne)\b))/i)
    .map((segment) => segment.trim())
    .filter(Boolean);

  const objects = [];
  for (const [index, segment] of segments.entries()) {
    const object = parseSegment(segment, index);
    if (object) {
      objects.push(object);
    }
  }

  if (!objects.length) {
    objects.push(createFallbackObject(prompt));
  }

  return objects;
}

function parseSegment(segment, index) {
  const normalized = segment.toLowerCase();
  const shape = detectShape(normalized);
  if (!shape) {
    return null;
  }

  const explicitName = matchName(segment);
  const size = detectSize(normalized, shape);
  const location = detectVector(normalized, /\bat\s*\(?\s*(-?\d+(?:\.\d+)?)\s*,?\s+(-?\d+(?:\.\d+)?)\s*,?\s+(-?\d+(?:\.\d+)?)\s*\)?/i) ?? [index * 3, 0, size[2] / 2];
  const rotationDegrees = detectVector(normalized, /\brot(?:ation)?\s*\(?\s*(-?\d+(?:\.\d+)?)\s*,?\s+(-?\d+(?:\.\d+)?)\s*,?\s+(-?\d+(?:\.\d+)?)\s*\)?/i) ?? [0, 0, 0];
  const color = detectColor(normalized);

  return {
    name: explicitName || `${shape}_${index + 1}`,
    type: shape,
    size,
    location,
    rotation_degrees: rotationDegrees,
    color,
    source_text: segment
  };
}

function createFallbackObject(prompt) {
  return {
    name: "box_1",
    type: "box",
    size: [2, 2, 2],
    location: [0, 0, 1],
    rotation_degrees: [0, 0, 0],
    color: DEFAULT_COLOR,
    source_text: prompt
  };
}

function detectShape(text) {
  for (const [phrase, shape] of SHAPE_ALIASES.entries()) {
    if (text.includes(phrase)) {
      return shape;
    }
  }
  return null;
}

function matchName(text) {
  const namedAs = text.match(/\bnamed\s+([a-z][\w-]*)/i);
  if (namedAs) {
    return sanitizeName(namedAs[1]);
  }
  const called = text.match(/\bcalled\s+([a-z][\w-]*)/i);
  if (called) {
    return sanitizeName(called[1]);
  }
  return null;
}

function sanitizeName(value) {
  return value.replace(/[^\w-]+/g, "_");
}

function detectSize(text, shape) {
  const xyzMatch = text.match(/(\d+(?:\.\d+)?)\s*[x×]\s*(\d+(?:\.\d+)?)\s*[x×]\s*(\d+(?:\.\d+)?)(?:\s*(mm|cm|m|in|ft))?/i);
  if (xyzMatch) {
    const unit = xyzMatch[4] || "m";
    return [
      convertToMeters(Number(xyzMatch[1]), unit),
      convertToMeters(Number(xyzMatch[2]), unit),
      convertToMeters(Number(xyzMatch[3]), unit)
    ];
  }

  const xyMatch = text.match(/(\d+(?:\.\d+)?)\s*[x×]\s*(\d+(?:\.\d+)?)(?:\s*(mm|cm|m|in|ft))?/i);
  if (xyMatch && shape === "plane") {
    const unit = xyMatch[3] || "m";
    return [
      convertToMeters(Number(xyMatch[1]), unit),
      convertToMeters(Number(xyMatch[2]), unit),
      0.01
    ];
  }

  if (shape === "uv_sphere") {
    const radiusMatch = text.match(/\bradius\s+(\d+(?:\.\d+)?)(?:\s*(mm|cm|m|in|ft))?/i);
    if (radiusMatch) {
      const radius = convertToMeters(Number(radiusMatch[1]), radiusMatch[2] || "m");
      return [radius * 2, radius * 2, radius * 2];
    }
  }

  const singleSizeMatch = text.match(/\b(?:size|width|height|diameter)\s+(\d+(?:\.\d+)?)(?:\s*(mm|cm|m|in|ft))?/i);
  if (singleSizeMatch) {
    const size = convertToMeters(Number(singleSizeMatch[1]), singleSizeMatch[2] || "m");
    if (shape === "plane") {
      return [size, size, 0.01];
    }
    if (shape === "uv_sphere") {
      return [size, size, size];
    }
    return [size, size, size];
  }

  return [...DEFAULT_SIZE[shape]];
}

function convertToMeters(value, unit) {
  switch ((unit || "m").toLowerCase()) {
    case "mm":
      return value / 1000;
    case "cm":
      return value / 100;
    case "m":
      return value;
    case "in":
      return value * 0.0254;
    case "ft":
      return value * 0.3048;
    default:
      return value;
  }
}

function detectVector(text, regex) {
  const match = text.match(regex);
  if (!match) {
    return null;
  }
  return [Number(match[1]), Number(match[2]), Number(match[3])];
}

function detectColor(text) {
  const hexMatch = text.match(/#([0-9a-f]{6})\b/i);
  if (hexMatch) {
    return hexToRgba(hexMatch[1]);
  }

  for (const [keyword, rgba] of Object.entries(COLOR_KEYWORDS)) {
    if (text.includes(keyword)) {
      return rgba;
    }
  }

  return DEFAULT_COLOR;
}

function hexToRgba(hex) {
  const value = Number.parseInt(hex, 16);
  return [
    ((value >> 16) & 255) / 255,
    ((value >> 8) & 255) / 255,
    (value & 255) / 255,
    1.0
  ];
}

function buildBlenderScript({ prompt, objects, collectionName, blendFile, replaceCollection, saveAfter }) {
  const promptJson = JSON.stringify(prompt);
  const collectionNameJson = JSON.stringify(collectionName);
  const targetBlendJson = JSON.stringify(blendFile);
  const replaceCollectionJson = JSON.stringify(replaceCollection);
  const saveAfterJson = JSON.stringify(saveAfter);
  const objectsJson = JSON.stringify(objects);
  return `
import bpy
import json
import math
from math import radians

PROMPT = json.loads(${JSON.stringify(promptJson)})
COLLECTION_NAME = json.loads(${JSON.stringify(collectionNameJson)})
TARGET_BLEND = json.loads(${JSON.stringify(targetBlendJson)})
REPLACE_COLLECTION = json.loads(${JSON.stringify(replaceCollectionJson)})
SAVE_AFTER = json.loads(${JSON.stringify(saveAfterJson)})
OBJECTS = json.loads(${JSON.stringify(objectsJson)})

def ensure_collection(name):
    collection = bpy.data.collections.get(name)
    if collection is None:
        collection = bpy.data.collections.new(name)
        bpy.context.scene.collection.children.link(collection)
    return collection

def clear_collection(collection):
    for obj in list(collection.objects):
        bpy.data.objects.remove(obj, do_unlink=True)

def remove_from_other_collections(obj, target_collection):
    for existing_collection in list(obj.users_collection):
        if existing_collection != target_collection:
            existing_collection.objects.unlink(obj)

def apply_material(obj, rgba):
    material_name = f"AI_Material_{obj.name}"
    material = bpy.data.materials.get(material_name)
    if material is None:
        material = bpy.data.materials.new(name=material_name)
        material.use_nodes = True
    bsdf = material.node_tree.nodes.get("Principled BSDF")
    if bsdf is not None:
        bsdf.inputs["Base Color"].default_value = rgba
        bsdf.inputs["Roughness"].default_value = 0.45
    if obj.data and hasattr(obj.data, "materials"):
        obj.data.materials.clear()
        obj.data.materials.append(material)

def create_object(spec):
    obj_type = spec["type"]
    size = spec["size"]
    location = spec["location"]
    rotation = tuple(radians(value) for value in spec["rotation_degrees"])
    if obj_type == "box":
        bpy.ops.mesh.primitive_cube_add(size=1.0, location=location, rotation=rotation)
        obj = bpy.context.active_object
        obj.scale = (size[0] / 2.0, size[1] / 2.0, size[2] / 2.0)
    elif obj_type == "uv_sphere":
        bpy.ops.mesh.primitive_uv_sphere_add(radius=size[0] / 2.0, location=location, rotation=rotation)
        obj = bpy.context.active_object
        obj.scale = (1.0, size[1] / size[0], size[2] / size[0])
    elif obj_type == "cylinder":
        bpy.ops.mesh.primitive_cylinder_add(radius=size[0] / 2.0, depth=size[2], location=location, rotation=rotation)
        obj = bpy.context.active_object
        obj.scale = (1.0, size[1] / size[0], 1.0)
    elif obj_type == "cone":
        bpy.ops.mesh.primitive_cone_add(radius1=size[0] / 2.0, depth=size[2], location=location, rotation=rotation)
        obj = bpy.context.active_object
        obj.scale = (1.0, size[1] / size[0], 1.0)
    elif obj_type == "plane":
        bpy.ops.mesh.primitive_plane_add(size=1.0, location=location, rotation=rotation)
        obj = bpy.context.active_object
        obj.scale = (size[0] / 2.0, size[1] / 2.0, 1.0)
    elif obj_type == "torus":
        bpy.ops.mesh.primitive_torus_add(location=location, rotation=rotation, major_radius=max(size[0], size[1]) / 2.0, minor_radius=max(size[2], 0.05) / 2.0)
        obj = bpy.context.active_object
    elif obj_type == "monkey":
        bpy.ops.mesh.primitive_monkey_add(size=max(size), location=location, rotation=rotation)
        obj = bpy.context.active_object
        obj.scale = (size[0] / max(size), size[1] / max(size), size[2] / max(size))
    else:
        raise ValueError(f"Unsupported object type: {obj_type}")

    obj.name = spec["name"]
    obj["ai_generated"] = True
    obj["ai_prompt"] = PROMPT
    obj["ai_source_text"] = spec["source_text"]
    apply_material(obj, spec["color"])
    return obj

collection = ensure_collection(COLLECTION_NAME)
if REPLACE_COLLECTION:
    clear_collection(collection)

created_names = []
for spec in OBJECTS:
    obj = create_object(spec)
    remove_from_other_collections(obj, collection)
    if obj.name not in collection.objects:
        collection.objects.link(obj)
    created_names.append(obj.name)

view_layer = bpy.context.view_layer
for obj in bpy.data.objects:
    obj.select_set(False)
for name in created_names:
    found = bpy.data.objects.get(name)
    if found is not None:
        found.select_set(True)
        view_layer.objects.active = found

if SAVE_AFTER:
    bpy.ops.wm.save_as_mainfile(filepath=TARGET_BLEND)

payload = {
    "prompt": PROMPT,
    "blend_file": TARGET_BLEND,
    "collection_name": COLLECTION_NAME,
    "replace_collection": REPLACE_COLLECTION,
    "save_after": SAVE_AFTER,
    "created_objects": created_names,
}
print("PROMPT_MODEL_RESULT=" + json.dumps(payload, sort_keys=True))
`.trimStart();
}
