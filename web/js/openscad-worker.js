/* Dedicated OpenSCAD WASM worker (web build).
 * Uses the vendored ESM wrapper and wasm binary served from the same origin.
 * One fresh worker and one fresh OpenSCAD WASM instance per compile.
 */
import { render } from "../vendor/openscad/openscad.mjs";

const WASM_URL = new URL("../vendor/openscad/openscad-core.wasm", import.meta.url).href;

function serializeError(error) {
  const stderr = Array.isArray(error && error.stderr) ? error.stderr : [];
  const diagnostics = error && error.diagnostics && typeof error.diagnostics === "object" ? error.diagnostics : null;
  return {
    name: (error && error.name) || "Error",
    message: String((error && error.message) || error || "OpenSCAD compile failed."),
    rc: error && typeof error.rc === "number" ? error.rc : undefined,
    stderr: stderr.slice(0, 12),
    diagnostics: diagnostics ? { errors: diagnostics.errors || [], warnings: diagnostics.warnings || [] } : undefined,
  };
}

self.onmessage = async (event) => {
  const data = event && event.data ? event.data : {};
  if (data.type !== "compile") return;
  const id = data.id;
  try {
    const source = String(data.scad || "");
    if (!source.trim()) throw new Error("No OpenSCAD source was provided.");
    const result = await render(source, {
      format: "stl",
      backend: "manifold",
      wasmUrl: WASM_URL,
    });
    const raw = result && result.output;
    const output = raw instanceof Uint8Array ? raw : new Uint8Array(raw || 0);
    const stl = output.byteOffset === 0 && output.byteLength === output.buffer.byteLength
      ? output.buffer
      : output.slice().buffer;
    const diagnostics = result && result.diagnostics ? result.diagnostics : null;
    self.postMessage(
      {
        type: "done",
        id,
        ok: true,
        stl,
        format: result && result.format ? result.format : "stl",
        diagnostics: diagnostics ? { errors: diagnostics.errors || [], warnings: diagnostics.warnings || [] } : null,
      },
      [stl],
    );
  } catch (error) {
    self.postMessage({ type: "done", id, ok: false, error: serializeError(error) });
  }
};
