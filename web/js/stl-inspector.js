/* Proxima local STL geometry inspector and 3D printing checker.
 *
 * Pure ES module with no DOM or third-party imports. Shared by the web PWA,
 * the Tauri desktop app, and Node tests. STL coordinates are millimetres.
 *
 * Provides:
 *  - binary and ASCII STL parsing into raw triangles
 *  - bounding-box dimensions, estimated volume, surface area
 *  - manifold edge checks, connected shells, thin-wall and floating-part checks
 *  - uniform scaling, "Center on Build Plate" transforms, binary STL export
 */

export const PRINT_CHECK_LIMITS = {
  thinWallMm: 0.8,
  bedToleranceMm: 0.5,
  minScale: 0.01,
  maxScale: 100,
  minPercent: 1,
  maxPercent: 1000,
  raySamples: 48,
  raySampleMin: 4,
  // Cap ray-triangle tests so dense meshes still get a bounded wall estimate.
  raySampleBudget: 4000000,
};

const RAY_EPSILON_MM = 0.01;
const RAY_MIN_HIT_MM = 0.03;

function toBytes(input) {
  if (input instanceof Uint8Array) return input;
  if (typeof ArrayBuffer !== "undefined" && input instanceof ArrayBuffer) return new Uint8Array(input);
  if (typeof ArrayBuffer !== "undefined" && ArrayBuffer.isView(input)) {
    return new Uint8Array(input.buffer, input.byteOffset, input.byteLength);
  }
  if (Array.isArray(input)) return Uint8Array.from(input);
  return new Uint8Array(0);
}

function roundTo(value, digits = 3) {
  if (!Number.isFinite(value)) return 0;
  const factor = Math.pow(10, digits);
  const rounded = Math.round((value + Number.EPSILON) * factor) / factor;
  return Object.is(rounded, -0) ? 0 : rounded;
}

/** Parse binary or ASCII STL bytes. Throws for empty or malformed meshes. */
export function parseStl(input) {
  const bytes = toBytes(input);
  if (!bytes.byteLength) throw new Error("The STL file is empty.");
  if (bytes.byteLength >= 84) {
    const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    const count = view.getUint32(80, true);
    const expected = 84 + count * 50;
    if (count > 0 && bytes.byteLength >= expected) {
      const vertices = new Float32Array(count * 9);
      let cursor = 0;
      for (let i = 0; i < count; i += 1) {
        const base = 84 + i * 50 + 12;
        for (let v = 0; v < 3; v += 1) {
          for (let axis = 0; axis < 3; axis += 1) {
            const value = view.getFloat32(base + v * 12 + axis * 4, true);
            if (!Number.isFinite(value)) {
              throw new Error("The STL mesh contains invalid coordinates.");
            }
            vertices[cursor] = value;
            cursor += 1;
          }
        }
      }
      return { format: "binary", triangleCount: count, vertices };
    }
  }
  let text = "";
  try {
    text = new TextDecoder("utf-8").decode(bytes);
  } catch (error) {
    text = "";
  }
  if (/^\s*solid\b/i.test(text) && /\bfacet\s+normal\b/i.test(text)) {
    const coords = [];
    const vertexRe = /\bvertex\s+(\S+)\s+(\S+)\s+(\S+)/gi;
    let match;
    while ((match = vertexRe.exec(text))) {
      for (let axis = 1; axis <= 3; axis += 1) {
        const value = Number(match[axis]);
        if (!Number.isFinite(value)) throw new Error("The ASCII STL mesh contains invalid coordinates.");
        coords.push(value);
      }
    }
    if (coords.length >= 9 && coords.length % 9 === 0) {
      return {
        format: "ascii",
        triangleCount: coords.length / 9,
        vertices: Float32Array.from(coords),
      };
    }
  }
  throw new Error("The data is not a valid binary or ASCII STL mesh.");
}

function boundsOf(vertices) {
  const min = [Infinity, Infinity, Infinity];
  const max = [-Infinity, -Infinity, -Infinity];
  for (let i = 0; i < vertices.length; i += 3) {
    for (let axis = 0; axis < 3; axis += 1) {
      const value = vertices[i + axis];
      if (value < min[axis]) min[axis] = value;
      if (value > max[axis]) max[axis] = value;
    }
  }
  return {
    min,
    max,
    size: [max[0] - min[0], max[1] - min[1], max[2] - min[2]],
  };
}

function weldVertices(vertices, triangleCount) {
  const map = new Map();
  const indices = new Uint32Array(triangleCount * 3);
  let nextId = 0;
  for (let t = 0; t < triangleCount; t += 1) {
    const base = t * 9;
    for (let v = 0; v < 3; v += 1) {
      const offset = base + v * 3;
      const key =
        Math.round(vertices[offset] * 1000) +
        "," +
        Math.round(vertices[offset + 1] * 1000) +
        "," +
        Math.round(vertices[offset + 2] * 1000);
      let id = map.get(key);
      if (id === undefined) {
        id = nextId;
        nextId += 1;
        map.set(key, id);
      }
      indices[t * 3 + v] = id;
    }
  }
  return { indices, uniqueCount: nextId };
}

function rayTriangleHit(ox, oy, oz, dx, dy, dz, vertices, base) {
  const v0x = vertices[base];
  const v0y = vertices[base + 1];
  const v0z = vertices[base + 2];
  const e1x = vertices[base + 3] - v0x;
  const e1y = vertices[base + 4] - v0y;
  const e1z = vertices[base + 5] - v0z;
  const e2x = vertices[base + 6] - v0x;
  const e2y = vertices[base + 7] - v0y;
  const e2z = vertices[base + 8] - v0z;
  const px = dy * e2z - dz * e2y;
  const py = dz * e2x - dx * e2z;
  const pz = dx * e2y - dy * e2x;
  const det = e1x * px + e1y * py + e1z * pz;
  if (Math.abs(det) < 1e-10) return Infinity;
  const inv = 1 / det;
  const tx = ox - v0x;
  const ty = oy - v0y;
  const tz = oz - v0z;
  const u = (tx * px + ty * py + tz * pz) * inv;
  if (u < -1e-6 || u > 1 + 1e-6) return Infinity;
  const qx = ty * e1z - tz * e1y;
  const qy = tz * e1x - tx * e1z;
  const qz = tx * e1y - ty * e1x;
  const v = (dx * qx + dy * qy + dz * qz) * inv;
  if (v < -1e-6 || u + v > 1 + 1e-6) return Infinity;
  const t = (e2x * qx + e2y * qy + e2z * qz) * inv;
  return t > RAY_MIN_HIT_MM ? t : Infinity;
}

function nearestWallHit(vertices, triangleCount, skipTriangle, ox, oy, oz, dx, dy, dz) {
  let nearest = Infinity;
  for (let t = 0; t < triangleCount; t += 1) {
    if (t === skipTriangle) continue;
    const hit = rayTriangleHit(ox, oy, oz, dx, dy, dz, vertices, t * 9);
    if (hit < nearest) nearest = hit;
  }
  return nearest;
}

function estimateMinWall(vertices, triangleCount) {
  const limits = PRINT_CHECK_LIMITS;
  let minWall = Infinity;
  let sampled = 0;
  let hits = 0;
  if (triangleCount > 0) {
    const budgetSamples = Math.floor(limits.raySampleBudget / Math.max(1, triangleCount * 2));
    const maxSamples = Math.max(limits.raySampleMin, Math.min(limits.raySamples, budgetSamples));
    const stride = Math.max(1, Math.floor(triangleCount / maxSamples));
    for (let t = 0; t < triangleCount && sampled < maxSamples; t += stride) {
      sampled += 1;
      const base = t * 9;
      const v0x = vertices[base];
      const v0y = vertices[base + 1];
      const v0z = vertices[base + 2];
      const e1x = vertices[base + 3] - v0x;
      const e1y = vertices[base + 4] - v0y;
      const e1z = vertices[base + 5] - v0z;
      const e2x = vertices[base + 6] - v0x;
      const e2y = vertices[base + 7] - v0y;
      const e2z = vertices[base + 8] - v0z;
      const nx = e1y * e2z - e1z * e2y;
      const ny = e1z * e2x - e1x * e2z;
      const nz = e1x * e2y - e1y * e2x;
      const len = Math.sqrt(nx * nx + ny * ny + nz * nz);
      if (!(len > 1e-9)) continue;
      const ux = nx / len;
      const uy = ny / len;
      const uz = nz / len;
      const cx = (v0x + vertices[base + 3] + vertices[base + 6]) / 3;
      const cy = (v0y + vertices[base + 4] + vertices[base + 7]) / 3;
      const cz = (v0z + vertices[base + 5] + vertices[base + 8]) / 3;
      // Probe just inside both sides of the triangle so flipped normals still work.
      const hitA = nearestWallHit(
        vertices,
        triangleCount,
        t,
        cx - ux * RAY_EPSILON_MM,
        cy - uy * RAY_EPSILON_MM,
        cz - uz * RAY_EPSILON_MM,
        -ux,
        -uy,
        -uz,
      );
      const hitB = nearestWallHit(
        vertices,
        triangleCount,
        t,
        cx + ux * RAY_EPSILON_MM,
        cy + uy * RAY_EPSILON_MM,
        cz + uz * RAY_EPSILON_MM,
        ux,
        uy,
        uz,
      );
      const hit = Math.min(hitA, hitB);
      if (Number.isFinite(hit)) {
        hits += 1;
        const thickness = hit + RAY_EPSILON_MM;
        if (thickness > 0 && thickness < minWall) minWall = thickness;
      }
    }
  }
  const estimated = hits > 0 && Number.isFinite(minWall) && minWall > 0;
  const minWallMm = estimated ? roundTo(minWall, 3) : 0;
  return {
    minWallMm,
    wallCheck: {
      estimated,
      minWallMm: estimated ? minWallMm : null,
      sampledTriangles: sampled,
      hits,
      status: !estimated ? "not-estimated" : minWallMm < limits.thinWallMm ? "thin" : "ok",
    },
  };
}

function buildWarnings(options) {
  const { bounds, minWallMm, wallCheck, manifold, components } = options;
  const warnings = [];
  const limits = PRINT_CHECK_LIMITS;
  if (manifold.boundaryEdges > 0) {
    warnings.push({
      code: "open-mesh",
      severity: "warning",
      title: "Open mesh",
      text: `Mesh is not watertight: ${manifold.boundaryEdges} open edge${manifold.boundaryEdges === 1 ? "" : "s"}. Slicers may reject it.`,
    });
  }
  if (manifold.nonManifoldEdges > 0) {
    warnings.push({
      code: "non-manifold",
      severity: "warning",
      title: "Non-manifold edges",
      text: `Non-manifold mesh: ${manifold.nonManifoldEdges} edge${manifold.nonManifoldEdges === 1 ? " is" : "s are"} shared by more than two triangles.`,
    });
  }
  if (manifold.flippedEdges > 0) {
    warnings.push({
      code: "inconsistent-winding",
      severity: "warning",
      title: "Inconsistent normals",
      text: `Inconsistent triangle winding on ${manifold.flippedEdges} edge${manifold.flippedEdges === 1 ? "" : "s"}. Re-export the solid to fix inside-out faces.`,
    });
  }
  if (manifold.degenerateTriangles > 0) {
    warnings.push({
      code: "degenerate-triangles",
      severity: "warning",
      title: "Zero-area triangles",
      text: `Mesh has ${manifold.degenerateTriangles} zero-area triangle${manifold.degenerateTriangles === 1 ? "" : "s"}. Simplify or repair the model.`,
    });
  }
  const minZ = bounds.min[2];
  // Connected shells above Z=0 are floating parts only when some shell reaches the build plate.
  // A model floating wholly above the plate is covered by the single bed-offset warning instead.
  const touchesPlate = components.filter(
    (component) => component.min[2] <= limits.bedToleranceMm && component.max[2] >= -limits.bedToleranceMm,
  ).length;
  const abovePlate = components.filter((component) => component.min[2] > limits.bedToleranceMm).length;
  const floating = touchesPlate > 0 ? abovePlate : 0;
  if (floating > 0) {
    warnings.push({
      code: "floating-parts",
      severity: "warning",
      title: "Ungrounded floating parts",
      text: `Ungrounded floating parts: ${floating} disconnected shell${floating === 1 ? " does" : "s do"} not touch the build plate.`,
    });
  }
  if (wallCheck && wallCheck.estimated && minWallMm > 0 && minWallMm < limits.thinWallMm) {
    warnings.push({
      code: "thin-wall",
      severity: "warning",
      title: "Thin wall",
      text: `Thin wall: about ${formatNumber(minWallMm)} mm is below the ${limits.thinWallMm} mm minimum for a 0.4 mm nozzle.`,
    });
  }
  if (Math.abs(minZ) > limits.bedToleranceMm) {
    const offset = formatNumber(Math.abs(minZ));
    warnings.push({
      code: "bed-offset",
      severity: "warning",
      title: "Off the build plate",
      text:
        minZ > 0
          ? `Model starts ${offset} mm above Z=0. Use Center on Build Plate before slicing.`
          : `Model extends ${offset} mm below Z=0. Use Center on Build Plate before slicing.`,
    });
  }
  return { warnings, floatingShells: floating };
}

function formatNumber(value) {
  if (!Number.isFinite(value)) return "0";
  const abs = Math.abs(value);
  if (abs >= 100) return value.toFixed(1).replace(/\.0$/, "");
  if (abs >= 10) return value.toFixed(2).replace(/0+$/, "").replace(/\.$/, "");
  return value.toFixed(3).replace(/0+$/, "").replace(/\.$/, "");
}

/** Analyze parsed or raw triangle geometry. */
export function analyzeStl(input) {
  const mesh =
    input && input.vertices instanceof Float32Array && Number.isInteger(input.triangleCount) && input.triangleCount > 0
      ? { format: input.format || "binary", triangleCount: input.triangleCount, vertices: input.vertices }
      : parseStl(input);
  const { triangleCount, vertices, format } = mesh;
  const bounds = boundsOf(vertices);
  if (!(bounds.size[0] + bounds.size[1] + bounds.size[2] > 0)) {
    throw new Error("The STL mesh has zero size.");
  }
  const center = [
    (bounds.min[0] + bounds.max[0]) / 2,
    (bounds.min[1] + bounds.max[1]) / 2,
    (bounds.min[2] + bounds.max[2]) / 2,
  ];
  const { indices, uniqueCount } = weldVertices(vertices, triangleCount);
  const edgeMap = new Map();
  let degenerateTriangles = 0;
  let area2Sum = 0;
  let volume6 = 0;
  const parent = new Int32Array(uniqueCount);
  for (let i = 0; i < uniqueCount; i += 1) parent[i] = i;
  function find(x) {
    let node = x;
    while (parent[node] !== node) {
      parent[node] = parent[parent[node]];
      node = parent[node];
    }
    return node;
  }
  function union(a, b) {
    const ra = find(a);
    const rb = find(b);
    if (ra !== rb) parent[rb] = ra;
  }

  for (let t = 0; t < triangleCount; t += 1) {
    const base = t * 9;
    const v0x = vertices[base];
    const v0y = vertices[base + 1];
    const v0z = vertices[base + 2];
    const v1x = vertices[base + 3];
    const v1y = vertices[base + 4];
    const v1z = vertices[base + 5];
    const v2x = vertices[base + 6];
    const v2y = vertices[base + 7];
    const v2z = vertices[base + 8];
    const e1x = v1x - v0x;
    const e1y = v1y - v0y;
    const e1z = v1z - v0z;
    const e2x = v2x - v0x;
    const e2y = v2y - v0y;
    const e2z = v2z - v0z;
    const nx = e1y * e2z - e1z * e2y;
    const ny = e1z * e2x - e1x * e2z;
    const nz = e1x * e2y - e1y * e2x;
    const area2 = Math.sqrt(nx * nx + ny * ny + nz * nz);
    if (area2 <= 1e-12) {
      degenerateTriangles += 1;
    } else {
      area2Sum += area2;
    }
    const a0x = v0x - center[0];
    const a0y = v0y - center[1];
    const a0z = v0z - center[2];
    const a1x = v1x - center[0];
    const a1y = v1y - center[1];
    const a1z = v1z - center[2];
    const a2x = v2x - center[0];
    const a2y = v2y - center[1];
    const a2z = v2z - center[2];
    volume6 += a0x * (a1y * a2z - a1z * a2y) + a0y * (a1z * a2x - a1x * a2z) + a0z * (a1x * a2y - a1y * a2x);

    const triIndex = [indices[t * 3], indices[t * 3 + 1], indices[t * 3 + 2]];
    union(triIndex[0], triIndex[1]);
    union(triIndex[1], triIndex[2]);
    for (let edge = 0; edge < 3; edge += 1) {
      const from = triIndex[edge];
      const to = triIndex[(edge + 1) % 3];
      if (from === to) continue;
      const low = Math.min(from, to);
      const high = Math.max(from, to);
      const key = low + ":" + high;
      let record = edgeMap.get(key);
      if (!record) {
        record = { count: 0, orientation: 0 };
        edgeMap.set(key, record);
      }
      record.count += 1;
      record.orientation += from === low ? 1 : -1;
    }
  }

  let boundaryEdges = 0;
  let nonManifoldEdges = 0;
  let flippedEdges = 0;
  edgeMap.forEach((record) => {
    if (record.count === 1) boundaryEdges += 1;
    else if (record.count > 2) nonManifoldEdges += 1;
    else if (record.count === 2 && record.orientation !== 0) flippedEdges += 1;
  });

  const componentMap = new Map();
  for (let t = 0; t < triangleCount; t += 1) {
    const root = find(indices[t * 3]);
    let record = componentMap.get(root);
    if (!record) {
      record = { triangles: 0, min: [Infinity, Infinity, Infinity], max: [-Infinity, -Infinity, -Infinity] };
      componentMap.set(root, record);
    }
    record.triangles += 1;
    const base = t * 9;
    for (let v = 0; v < 3; v += 1) {
      for (let axis = 0; axis < 3; axis += 1) {
        const value = vertices[base + v * 3 + axis];
        if (value < record.min[axis]) record.min[axis] = value;
        if (value > record.max[axis]) record.max[axis] = value;
      }
    }
  }
  const components = Array.from(componentMap.values());
  const manifold = {
    isManifold: boundaryEdges === 0 && nonManifoldEdges === 0 && flippedEdges === 0 && triangleCount > 0,
    boundaryEdges,
    nonManifoldEdges,
    flippedEdges,
    degenerateTriangles,
  };
  const dimensions = bounds.size.slice();
  const { minWallMm, wallCheck } = estimateMinWall(vertices, triangleCount);
  const { warnings, floatingShells } = buildWarnings({
    bounds,
    minWallMm,
    wallCheck,
    manifold,
    components,
  });
  const volumeMm3 = Math.abs(volume6) / 6;
  return {
    format,
    triangleCount,
    bounds: { min: bounds.min.slice(), max: bounds.max.slice(), size: dimensions.slice() },
    dimensionsMm: {
      values: dimensions.slice(),
      width: dimensions[0],
      depth: dimensions[1],
      height: dimensions[2],
      x: dimensions[0],
      y: dimensions[1],
      z: dimensions[2],
      min: bounds.min.slice(),
      max: bounds.max.slice(),
    },
    volumeMm3,
    volumeCm3: volumeMm3 / 1000,
    surfaceAreaMm2: area2Sum / 2,
    surfaceAreaCm2: area2Sum / 200,
    minWallMm,
    wallCheck,
    manifold,
    components: components.map((component) => ({
      triangles: component.triangles,
      min: component.min.slice(),
      max: component.max.slice(),
    })),
    shells: components.length,
    floatingShells,
    warnings,
    transform: { scale: 1, centerOnBuildPlate: false, offset: [0, 0, 0] },
  };
}

function normalizeScale(scale) {
  const value = Number(scale == null ? 1 : scale);
  if (!Number.isFinite(value) || value <= 0) throw new Error("Scale must be a positive number.");
  if (value < PRINT_CHECK_LIMITS.minScale || value > PRINT_CHECK_LIMITS.maxScale) {
    throw new Error(
      `Scale must be between ${PRINT_CHECK_LIMITS.minScale}× and ${PRINT_CHECK_LIMITS.maxScale}× the original size.`,
    );
  }
  return value;
}

function transformSpec(bounds, options = {}) {
  const scale = normalizeScale(options.scale);
  const centered = Boolean(options.centerOnBuildPlate);
  const offset = [0, 0, 0];
  if (centered) {
    offset[0] = -((bounds.min[0] + bounds.max[0]) / 2) * scale;
    offset[1] = -((bounds.min[1] + bounds.max[1]) / 2) * scale;
    offset[2] = -bounds.min[2] * scale;
  }
  return { scale, centerOnBuildPlate: centered, offset };
}

/** Convert a percent or target-height value into a scale factor. */
export function resolveScale(analysis, mode, value) {
  const raw = Number(value);
  if (!Number.isFinite(raw) || raw <= 0) throw new Error("Enter a positive scale value.");
  if (mode === "height") {
    const height = analysis && analysis.dimensionsMm ? analysis.dimensionsMm.height : 0;
    if (!(height > 0)) throw new Error("This mesh has no height to scale against.");
    const factor = raw / height;
    if (factor < PRINT_CHECK_LIMITS.minScale || factor > PRINT_CHECK_LIMITS.maxScale) {
      const minHeight = roundTo(height * PRINT_CHECK_LIMITS.minScale, 3);
      const maxHeight = roundTo(height * PRINT_CHECK_LIMITS.maxScale, 2);
      throw new Error(
        `Target height must be between ${minHeight} mm and ${maxHeight} mm (0.01× to 100× the original ${roundTo(height, 3)} mm height).`,
      );
    }
    return { mode: "height", value: raw, scale: factor, targetHeightMm: raw };
  }
  if (raw < PRINT_CHECK_LIMITS.minPercent || raw > PRINT_CHECK_LIMITS.maxPercent) {
    throw new Error(
      `Scale percent must be between ${PRINT_CHECK_LIMITS.minPercent}% and ${PRINT_CHECK_LIMITS.maxPercent}%.`,
    );
  }
  return { mode: "percent", value: raw, percent: raw, scale: raw / 100 };
}

/** Recompute stats and printability warnings for a scaled/centered analysis. */
export function transformAnalysis(analysis, options = {}) {
  if (!analysis || !analysis.bounds || !Array.isArray(analysis.components)) {
    throw new Error("A base mesh analysis is needed before transforming a model.");
  }
  const spec = transformSpec(analysis.bounds, options);
  const { scale, offset, centerOnBuildPlate } = spec;
  const mapPoint = (point) => [point[0] * scale + offset[0], point[1] * scale + offset[1], point[2] * scale + offset[2]];
  const min = mapPoint(analysis.bounds.min);
  const max = mapPoint(analysis.bounds.max);
  const dimensions = [max[0] - min[0], max[1] - min[1], max[2] - min[2]];
  const bounds = { min, max, size: dimensions.slice() };
  const components = analysis.components.map((component) => ({
    triangles: component.triangles,
    min: mapPoint(component.min),
    max: mapPoint(component.max),
  }));
  const wallEstimated = Boolean(analysis.wallCheck && analysis.wallCheck.estimated);
  const minWallMm = wallEstimated ? roundTo(analysis.minWallMm * scale, 3) : 0;
  const wallCheck = {
    estimated: wallEstimated,
    minWallMm: wallEstimated ? minWallMm : null,
    sampledTriangles: analysis.wallCheck ? analysis.wallCheck.sampledTriangles || 0 : 0,
    hits: analysis.wallCheck ? analysis.wallCheck.hits || 0 : 0,
    status: !wallEstimated
      ? "not-estimated"
      : minWallMm < PRINT_CHECK_LIMITS.thinWallMm
        ? "thin"
        : "ok",
  };
  const volumeMm3 = analysis.volumeMm3 * scale * scale * scale;
  const { warnings, floatingShells } = buildWarnings({
    bounds,
    minWallMm,
    wallCheck,
    manifold: analysis.manifold,
    components,
  });
  return {
    ...analysis,
    bounds,
    dimensionsMm: {
      values: dimensions.slice(),
      width: dimensions[0],
      depth: dimensions[1],
      height: dimensions[2],
      x: dimensions[0],
      y: dimensions[1],
      z: dimensions[2],
      min: min.slice(),
      max: max.slice(),
    },
    volumeMm3,
    volumeCm3: volumeMm3 / 1000,
    surfaceAreaMm2: analysis.surfaceAreaMm2 * scale * scale,
    surfaceAreaCm2: analysis.surfaceAreaCm2 * scale * scale,
    minWallMm,
    wallCheck,
    components,
    floatingShells,
    warnings,
    transform: { scale, centerOnBuildPlate, offset },
  };
}

/** Build a fresh binary STL with the chosen scale and build-plate centering. */
export function exportBinaryStl(input, options = {}) {
  const mesh =
    input && input.vertices instanceof Float32Array && Number.isInteger(input.triangleCount) && input.triangleCount > 0
      ? { vertices: input.vertices, triangleCount: input.triangleCount }
      : parseStl(input);
  const bounds = boundsOf(mesh.vertices);
  const spec = transformSpec(bounds, options);
  const { scale, offset } = spec;
  const triangleCount = mesh.triangleCount;
  const out = new Uint8Array(84 + triangleCount * 50);
  const view = new DataView(out.buffer, out.byteOffset, out.byteLength);
  const header = String(options.header || "Proxima binary STL export").slice(0, 80);
  for (let i = 0; i < header.length; i += 1) {
    const code = header.charCodeAt(i);
    out[i] = code >= 32 && code <= 126 ? code : 32;
  }
  view.setUint32(80, triangleCount, true);
  for (let t = 0; t < triangleCount; t += 1) {
    const src = t * 9;
    const dst = 84 + t * 50;
    const x0 = mesh.vertices[src] * scale + offset[0];
    const y0 = mesh.vertices[src + 1] * scale + offset[1];
    const z0 = mesh.vertices[src + 2] * scale + offset[2];
    const x1 = mesh.vertices[src + 3] * scale + offset[0];
    const y1 = mesh.vertices[src + 4] * scale + offset[1];
    const z1 = mesh.vertices[src + 5] * scale + offset[2];
    const x2 = mesh.vertices[src + 6] * scale + offset[0];
    const y2 = mesh.vertices[src + 7] * scale + offset[1];
    const z2 = mesh.vertices[src + 8] * scale + offset[2];
    const e1x = x1 - x0;
    const e1y = y1 - y0;
    const e1z = z1 - z0;
    const e2x = x2 - x0;
    const e2y = y2 - y0;
    const e2z = z2 - z0;
    let nx = e1y * e2z - e1z * e2y;
    let ny = e1z * e2x - e1x * e2z;
    let nz = e1x * e2y - e1y * e2x;
    const len = Math.sqrt(nx * nx + ny * ny + nz * nz);
    if (len > 1e-12) {
      nx /= len;
      ny /= len;
      nz /= len;
    } else {
      nx = 0;
      ny = 0;
      nz = 0;
    }
    view.setFloat32(dst, nx, true);
    view.setFloat32(dst + 4, ny, true);
    view.setFloat32(dst + 8, nz, true);
    view.setFloat32(dst + 12, x0, true);
    view.setFloat32(dst + 16, y0, true);
    view.setFloat32(dst + 20, z0, true);
    view.setFloat32(dst + 24, x1, true);
    view.setFloat32(dst + 28, y1, true);
    view.setFloat32(dst + 32, z1, true);
    view.setFloat32(dst + 36, x2, true);
    view.setFloat32(dst + 40, y2, true);
    view.setFloat32(dst + 44, z2, true);
    view.setUint16(dst + 48, 0, true);
  }
  return out;
}

export const stlInspector = {
  limits: PRINT_CHECK_LIMITS,
  parseStl,
  analyzeStl,
  resolveScale,
  transformAnalysis,
  exportBinaryStl,
};

export default stlInspector;
