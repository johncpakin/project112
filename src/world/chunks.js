// Spatially chunked InstancedMesh sets. Each chunk is its own InstancedMesh with a tight bounding
// sphere, so three's frustum culling (main + shadow cameras) works per chunk, and we can
// distance-cull / LOD-switch whole chunks cheaply each frame.
import * as THREE from 'three';

export class ChunkedInstances {
  /**
   * @param {object} o
   * @param {string} o.name
   * @param {number} o.extent         world square side covered (centred on origin)
   * @param {number} o.chunkSize
   * @param {Array<{name?, geometry, material, customDepthMaterial?, castShadow?, receiveShadow?, lod?}>} o.parts
   *        Parts share the same instance transforms (e.g. trunk + foliage). A part with `lod`
   *        geometry swaps to it beyond lodDistance.
   * @param {number} [o.drawDistance]
   * @param {number} [o.lodDistance]
   */
  constructor({ name, extent, chunkSize, parts, drawDistance = Infinity, lodDistance = Infinity }) {
    this.name = name;
    this.extent = extent;
    this.chunkSize = chunkSize;
    this.parts = parts;
    this.drawDistance = drawDistance;
    this.lodDistance = lodDistance;
    this.n = Math.ceil(extent / chunkSize);
    this.buckets = new Map();
    this.chunks = [];
    this.count = 0;
    this.group = new THREE.Group();
    this.group.name = name;
  }

  /**
   * @param {THREE.Matrix4} matrix
   * @param {THREE.Color|THREE.Color[]} [colors] one colour for all parts, or one per part
   */
  add(matrix, colors) {
    const x = matrix.elements[12], z = matrix.elements[14];
    const h = this.extent / 2;
    const ci = Math.min(this.n - 1, Math.max(0, Math.floor((x + h) / this.chunkSize)));
    const cj = Math.min(this.n - 1, Math.max(0, Math.floor((z + h) / this.chunkSize)));
    const key = cj * this.n + ci;
    let b = this.buckets.get(key);
    if (!b) { b = { matrices: [], colors: [] }; this.buckets.set(key, b); }
    b.matrices.push(matrix.clone());
    b.colors.push(colors ? (Array.isArray(colors) ? colors.map((c) => c.clone()) : colors.clone()) : null);
    this.count++;
  }

  build(parent) {
    for (const [, b] of this.buckets) {
      const count = b.matrices.length;
      const chunk = { entries: [], center: new THREE.Vector3(), radius: 0, state: 1 };
      let sharedMatrix = null;
      this.parts.forEach((part, pi) => {
        let colorAttr = null;
        if (b.colors[0]) {
          const arr = new Float32Array(count * 3);
          for (let i = 0; i < count; i++) {
            const c = Array.isArray(b.colors[i]) ? b.colors[i][pi] : b.colors[i];
            c.toArray(arr, i * 3);
          }
          colorAttr = new THREE.InstancedBufferAttribute(arr, 3);
        }
        const mk = (geometry) => {
          const mesh = new THREE.InstancedMesh(geometry, part.material, count);
          if (sharedMatrix) mesh.instanceMatrix = sharedMatrix;
          else {
            for (let i = 0; i < count; i++) mesh.setMatrixAt(i, b.matrices[i]);
            sharedMatrix = mesh.instanceMatrix;
          }
          if (colorAttr) mesh.instanceColor = colorAttr;
          mesh.castShadow = !!part.castShadow;
          mesh.receiveShadow = part.receiveShadow !== false;
          if (part.customDepthMaterial) mesh.customDepthMaterial = part.customDepthMaterial;
          mesh.matrixAutoUpdate = false;
          mesh.name = `${this.name}_${part.name || pi}`;
          mesh.computeBoundingSphere();
          this.group.add(mesh);
          return mesh;
        };
        const full = mk(part.geometry);
        const lod = part.lod ? mk(part.lod) : null;
        if (lod) lod.visible = false;
        chunk.entries.push({ full, lod });
      });
      const bs = chunk.entries[0].full.boundingSphere;
      chunk.center.copy(bs.center);
      chunk.radius = bs.radius;
      this.chunks.push(chunk);
    }
    this.buckets.clear();
    parent.add(this.group);
    return this;
  }

  /** Distance cull + LOD swap. Call once per frame with the camera position. */
  update(camPos) {
    // Runs for every chunk set every frame: plain indexed loops, no iterators / temporaries.
    const chunks = this.chunks, cx = camPos.x, cz = camPos.z;
    for (let i = 0; i < chunks.length; i++) {
      const c = chunks[i];
      const d = Math.max(0, Math.hypot(c.center.x - cx, c.center.z - cz) - c.radius);
      const state = d > this.drawDistance ? 0 : d > this.lodDistance ? 2 : 1;
      if (state === c.state) continue;
      c.state = state;
      const entries = c.entries;
      for (let k = 0; k < entries.length; k++) {
        const e = entries[k];
        if (e.lod) { e.full.visible = state === 1; e.lod.visible = state === 2; }
        else e.full.visible = state > 0;
      }
    }
  }

  /** Full-detail meshes of the given part indices (for raycasting — e.g. trunks only). */
  meshesForParts(partIndices) {
    const out = [];
    for (const c of this.chunks) for (const i of partIndices) out.push(c.entries[i].full);
    return out;
  }
}
