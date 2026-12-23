/* Proxima local STL compiler helpers (OpenSCAD WASM, zero install).
 *
 * Shared by the web UI and the Tauri desktop app. No imports so it also runs
 * in Node tests. The actual WASM compile happens inside a fresh module worker
 * per job (OpenSCAD WASM instances are single-use); this module enforces the
 * hard timeout, abort/cancel path, worker disposal, and STL validation.
 */

export const MODEL_LIMITS = {
  width: [30, 400],
  depth: [50, 400],
  height: [30, 400],
  thickness: [2, 30],
  lip_height: [3, 80],
  lean: [0, 45],
};

export const MIN_SEAT_CLEARANCE = 12.0;
export const MAX_SCAD_CHARS = 16000;
export const DEFAULT_STL_TIMEOUT_MS = 60000;

const FORBIDDEN_SCAD = /\b(include|use|import|surface)\b/i;

function stripScadNoise(source) {
  return String(source || "")
    .replace(/\/\*[\s\S]*?\*\//g, " ")
    .replace(/\/\/[^\n]*/g, " ")
    .replace(/"(?:\\.|[^"\\])*"/g, '""');
}

export function validateScadSource(source) {
  const text = String(source == null ? "" : source).replace(/\r\n?/g, "\n").trim();
  if (!text) throw new Error("Add OpenSCAD source before compiling.");
  if (text.length > MAX_SCAD_CHARS) {
    throw new Error(`The OpenSCAD script is too long. Keep it under ${MAX_SCAD_CHARS.toLocaleString("en-US")} characters.`);
  }
  const match = FORBIDDEN_SCAD.exec(stripScadNoise(text));
  if (match) {
    throw new Error(`This local compiler blocks the OpenSCAD feature "${match[1]}". Use a self-contained script.`);
  }
  return `${text}\n`;
}

/** Pull OpenSCAD source out of raw text, a fenced block, or {"scad": "..."}. */
export function normalizeScadSource(input) {
  let text = String(input == null ? "" : input).trim();
  if (!text) return "";
  if (text.startsWith("{")) {
    try {
      const parsed = JSON.parse(text);
      if (parsed && typeof parsed.scad === "string") text = parsed.scad;
    } catch {
      /* not JSON; continue as plain source */
    }
  }
  const fence = /```(?:scad|openscad)?\s*\n([\s\S]*?)```/i.exec(text);
  if (fence) text = fence[1];
  return text.trim();
}

function checkDimension(name, value) {
  const limits = MODEL_LIMITS[name];
  const numeric = Number(value);
  if (!limits || !Number.isFinite(numeric) || numeric < limits[0] || numeric > limits[1]) {
    throw new Error(`${name.replace(/_/g, " ")} must be between ${limits[0]} and ${limits[1]}.`);
  }
  return numeric;
}

/** Port of the backend's parametric phone stand. Runs offline in WASM. */
export function generateStandScad(dimensions = {}) {
  const width = checkDimension("width", dimensions.width ?? 100);
  const depth = checkDimension("depth", dimensions.depth ?? 120);
  const height = checkDimension("height", dimensions.height ?? 150);
  const thickness = checkDimension("thickness", dimensions.thickness ?? 6);
  const lipHeight = checkDimension("lip_height", dimensions.lipHeight ?? dimensions.lip_height ?? 18);
  const lean = checkDimension("lean", dimensions.lean ?? 15);
  const angle = (lean * Math.PI) / 180;
  const hingeY = depth - thickness * Math.cos(angle) - height * Math.sin(angle);
  if (hingeY - thickness < MIN_SEAT_CLEARANCE) {
    throw new Error("These dimensions leave too little room for a device. Increase depth, or reduce height or lean.");
  }
  return `// Proxima - parametric phone stand (compiled locally with OpenSCAD WASM)
// Units: mm and degrees. Base sits on z = 0.
// Print settings: base flat on the bed, 0.2 mm layers, 3 walls, 20% infill.
// Supports are normally not needed.

$fn = 64;

width = ${width.toFixed(3)};        // overall width, mm
depth = ${depth.toFixed(3)};        // base depth, mm
height = ${height.toFixed(3)};       // back rest length, mm
thickness = ${thickness.toFixed(3)};     // base, lip, and back wall thickness, mm
lip_height = ${lipHeight.toFixed(3)};    // front lip height above the base, mm
lean = ${lean.toFixed(3)};         // back rest tilt from vertical, deg
hinge_y = ${hingeY.toFixed(3)};       // calculated hinge position, mm

assert(width >= 30 && width <= 400, "width must be 30 to 400 mm");
assert(depth >= 50 && depth <= 400, "depth must be 50 to 400 mm");
assert(height >= 30 && height <= 400, "height must be 30 to 400 mm");
assert(thickness >= 2 && thickness <= 30, "thickness must be 2 to 30 mm");
assert(lip_height >= 3 && lip_height <= 80, "lip height must be 3 to 80 mm");
assert(lean >= 0 && lean <= 45, "lean must be 0 to 45 degrees");
assert(hinge_y >= thickness + ${MIN_SEAT_CLEARANCE.toFixed(1)}, "dimensions leave too little seat clearance");

module stand() {
    union() {
        // Base plate
        cube([width, depth, thickness]);
        // Front lip that keeps the device in place
        translate([0, 0, thickness])
            cube([width, thickness, lip_height]);
        // Angled back rest
        translate([0, hinge_y, thickness])
            rotate([-lean, 0, 0])
                cube([width, thickness, height]);
    }
}

stand();
`;
}

function extractFirstNumber(text, fallback) {
  const match = /(\d+(?:\.\d+)?)\s*(?:mm)?/i.exec(String(text || ""));
  if (!match) return fallback;
  const value = Number(match[1]);
  return Number.isFinite(value) ? value : fallback;
}

/** Offline fallback template for a plain-language 3D part request. */
export function generateLocalPromptScad(prompt) {
  const text = String(prompt || "").trim();
  const lower = text.toLowerCase();
  const size = Math.max(20, Math.min(180, Math.round(extractFirstNumber(text, 60))));
  const safeComment = text.replace(/[\r\n]+/g, " ").replace(/\*\//g, "* /").slice(0, 160);
  if (/\b(box|enclosure|case|holder|tray)\b/.test(lower)) {
    const wall = 3;
    const height = Math.max(20, Math.min(160, Math.round(extractFirstNumber(text.replace(/\d+\s*mm/i, ""), size))));
    const inner = Math.max(10, size - wall * 2);
    return `// Proxima - local parametric box template (offline, zero install)
// Request: ${safeComment}
// Units: mm. Print flat, 0.2 mm layers, 3 walls, 20% infill.

$fn = 48;
outer = ${size}.0;   // outer width and depth, mm
height = ${height}.0;  // outer height, mm
wall = ${wall}.0;    // wall thickness, mm
floor_t = ${wall}.0;   // floor thickness, mm
fit = 0.2;           // clearance, mm

difference() {
    cube([outer, outer, height]);
    translate([wall, wall, floor_t])
        cube([outer - wall*2, outer - wall*2, height]);
}
`;
  }
  if (/\b(ring|washer|coaster|disc|cylinder|wheel)\b/.test(lower)) {
    const hole = /\b(?:hole|bore|id)\b/.test(lower) ? Math.max(4, Math.round(size * 0.28)) : 0;
    return `// Proxima - local parametric cylinder template (offline, zero install)
// Request: ${safeComment}
// Units: mm. Print flat, 0.2 mm layers, 3 walls, 20% infill.

$fn = 64;
diameter = ${size}.0;  // outer diameter, mm
height = ${Math.max(4, Math.round(size * 0.18))}.0;   // thickness, mm
hole_d = ${hole}.0;    // centre hole diameter, mm (0 = solid)

difference() {
    cylinder(h = height, d = diameter);
    ${hole > 0 ? "translate([0, 0, -0.01]) cylinder(h = height + 0.02, d = hole_d);" : "// solid cylinder"}
}
`;
  }
  if (/\b(hook|bracket|mount|clip|arm)\b/.test(lower)) {
    const width = Math.max(20, Math.min(120, size));
    return `// Proxima - local parametric hook bracket template (offline, zero install)
// Request: ${safeComment}
// Units: mm. Print with the flat back on the bed, 0.2 mm layers, 3 walls, 20% infill.

$fn = 48;
width = ${width}.0;   // bracket width, mm
back_h = ${Math.max(40, width)}.0;    // back plate height, mm
thick = 6.0;          // structural wall, mm
hook_len = 34.0;      // hook projection, mm
hook_h = 12.0;        // hook lip height, mm
hole_d = 4.4;         // M4 clearance hole, mm

difference() {
    union() {
        cube([width, thick, back_h]);
        translate([0, thick, back_h - thick])
            cube([width, hook_len, thick]);
        translate([0, thick + hook_len - thick, back_h - thick - hook_h])
            cube([width, thick, hook_h + thick]);
    }
    translate([width/2, -0.01, back_h * 0.38])
        rotate([-90, 0, 0])
            cylinder(h = thick + 0.02, d = hole_d);
}
`;
  }
  const block = Math.max(20, Math.min(200, size));
  return `// Proxima - local parametric calibration block (offline, zero install)
// Request: ${safeComment}
// Units: mm. Print flat, 0.2 mm layers, 3 walls, 20% infill.

$fn = 48;
size = ${block}.0;     // block edge, mm
fillet = 2.0;       // edge inset for a printable chamfer feel, mm
peg_d = ${Math.max(4, Math.round(block * 0.18))}.0;  // alignment peg, mm

union() {
    difference() {
        cube([size, size, size]);
        translate([fillet, fillet, size - fillet])
            cube([size - fillet*2, size - fillet*2, fillet + 0.01]);
    }
    translate([size/2, size/2, size])
        cylinder(h = 8, d = peg_d);
}
`;
}

/** Parse binary or ASCII STL bytes. Throws for empty or malformed meshes. */
export function parseStlBytes(input) {
  const bytes = input instanceof Uint8Array ? input : new Uint8Array(input || 0);
  if (!bytes.byteLength) throw new Error("The compiler returned an empty STL file.");
  if (bytes.byteLength >= 84) {
    const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    const count = view.getUint32(80, true);
    const expected = 84 + count * 50;
    if (count > 0 && bytes.byteLength >= expected) {
      const min = [Infinity, Infinity, Infinity];
      const max = [-Infinity, -Infinity, -Infinity];
      for (let i = 0; i < count; i += 1) {
        const base = 84 + i * 50 + 12;
        for (let v = 0; v < 3; v += 1) {
          const offset = base + v * 12;
          for (let axis = 0; axis < 3; axis += 1) {
            const value = view.getFloat32(offset + axis * 4, true);
            if (value < min[axis]) min[axis] = value;
            if (value > max[axis]) max[axis] = value;
          }
        }
      }
      return {
        format: "binary",
        triangles: count,
        size: bytes.byteLength,
        extents: [max[0] - min[0], max[1] - min[1], max[2] - min[2]].map((value) => Math.round(value * 100) / 100),
        bounds: { min, max },
      };
    }
  }
  const text = new TextDecoder().decode(bytes);
  if (/^\s*solid\b/i.test(text) && /\bfacet\s+normal\b/i.test(text)) {
    const facets = (text.match(/\bfacet\s+normal\b/gi) || []).length;
    if (facets > 0) {
      return { format: "ascii", triangles: facets, size: bytes.byteLength, extents: [], bounds: null };
    }
  }
  throw new Error("The compiler returned data that is not a valid STL mesh. Check the OpenSCAD source and try again.");
}

function scadDiagnostics(error) {
  if (!error) return "";
  const diagnostics = error.diagnostics && typeof error.diagnostics === "object" ? error.diagnostics : null;
  const stderr = Array.isArray(error.stderr) ? error.stderr : Array.isArray(diagnostics && diagnostics.errors) ? diagnostics.errors : [];
  const lines = stderr
    .map((line) => String(line == null ? "" : line).replace(/\s+/g, " ").trim())
    .filter(Boolean);
  if (lines.length) return lines.slice(0, 4).join(" · ").slice(0, 420);
  const message = String(error.message || error || "OpenSCAD compile failed.").replace(/\s+/g, " ").trim();
  return message.slice(0, 420);
}

function abortError() {
  const error = new Error("Local STL compile cancelled.");
  error.name = "AbortError";
  return error;
}

/**
 * Compile `.scad` to binary `.stl` in a fresh dedicated Web Worker.
 * - One worker and one OpenSCAD WASM instance per compile.
 * - Hard timeout via timer + worker.terminate().
 * - Abort via AbortSignal from the Cancel button.
 * - Worker is always terminated and listeners are always released.
 */
export function compileLocalStl(scad, options = {}) {
  const { workerFactory, timeoutMs = DEFAULT_STL_TIMEOUT_MS, signal } = options;
  if (typeof workerFactory !== "function") {
    return Promise.reject(new Error("No Web Worker factory was given for OpenSCAD WASM."));
  }
  let source;
  try {
    source = validateScadSource(scad);
  } catch (error) {
    return Promise.reject(error);
  }
  if (signal && signal.aborted) return Promise.reject(abortError());
  const id = `stl-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
  return new Promise((resolve, reject) => {
    let worker = null;
    let timer = null;
    let settled = false;
    const started = typeof performance !== "undefined" && performance.now ? performance.now() : Date.now();
    const cleanup = () => {
      if (timer) clearTimeout(timer);
      timer = null;
      if (signal && onAbort) signal.removeEventListener("abort", onAbort);
      if (worker) {
        try {
          worker.onmessage = null;
          worker.onerror = null;
          worker.onmessageerror = null;
          worker.terminate();
        } catch {
          /* worker may already be gone */
        }
        worker = null;
      }
    };
    const finish = (fn, value) => {
      if (settled) return;
      settled = true;
      cleanup();
      fn(value);
    };
    const onAbort = () => finish(reject, abortError());
    try {
      worker = workerFactory();
    } catch (error) {
      finish(reject, new Error(`Could not start the OpenSCAD worker: ${scadDiagnostics(error)}`));
      return;
    }
    if (!worker || typeof worker.postMessage !== "function") {
      finish(reject, new Error("The OpenSCAD worker could not be created."));
      return;
    }
    worker.onmessage = (event) => {
      const data = event && event.data ? event.data : {};
      if (data.type === "progress") {
        if (typeof options.onProgress === "function") options.onProgress(data);
        return;
      }
      if (data.id && data.id !== id) return;
      if (data.ok) {
        try {
          if (data.stl instanceof ArrayBuffer) {
            const bytes = new Uint8Array(data.stl);
            const info = parseStlBytes(bytes);
            finish(resolve, { stl: bytes, id, ...info });
          } else if (data.stl instanceof Uint8Array) {
            const info = parseStlBytes(data.stl);
            finish(resolve, { stl: data.stl, id, ...info });
          } else {
            const bytes = new Uint8Array(data.stl || 0);
            const info = parseStlBytes(bytes);
            finish(resolve, { stl: bytes, id, ...info });
          }
        } catch (error) {
          finish(reject, error);
        }
        return;
      }
      finish(reject, new Error(scadDiagnostics(data.error || data)));
    };
    worker.onerror = (event) => {
      const detail = event && event.message ? event.message : "The OpenSCAD worker stopped unexpectedly.";
      finish(reject, new Error(scadDiagnostics({ message: detail })));
    };
    worker.onmessageerror = () => finish(reject, new Error("The OpenSCAD worker returned an unreadable message."));
    if (signal) signal.addEventListener("abort", onAbort, { once: true });
    timer = setTimeout(() => {
      const seconds = Math.max(1, Math.round(timeoutMs / 1000));
      finish(reject, new Error(`Local STL compile timed out after ${seconds} s. Simplify the model, then try again.`));
    }, timeoutMs);
    try {
      worker.postMessage({ type: "compile", id, scad: source, timeoutMs });
    } catch (error) {
      finish(reject, new Error(`Could not send the model to the OpenSCAD worker: ${scadDiagnostics(error)}`));
      return;
    }
    if (typeof options.onProgress === "function") {
      options.onProgress({ stage: "compiling", started });
    }
  });
}

/** Tiny in-memory test seam for abort/timeout tests without a real browser. */
export function createWorkerStub(handler) {
  const listeners = { message: null, error: null };
  return {
    posted: [],
    terminated: false,
    onmessage: null,
    onerror: null,
    onmessageerror: null,
    postMessage(message) {
      this.posted.push(message);
      if (typeof handler === "function") handler(message, this);
    },
    terminate() {
      this.terminated = true;
    },
    emitMessage(data) {
      if (typeof this.onmessage === "function") this.onmessage({ data });
    },
    emitError(message) {
      if (typeof this.onerror === "function") this.onerror({ message });
    },
    listeners,
  };
}

export const localStl = {
  limits: MODEL_LIMITS,
  maxScadChars: MAX_SCAD_CHARS,
  validate: validateScadSource,
  normalize: normalizeScadSource,
  stand: generateStandScad,
  promptTemplate: generateLocalPromptScad,
  parseStl: parseStlBytes,
  compile: compileLocalStl,
};

export default localStl;
