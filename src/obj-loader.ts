import { vec3 } from "./math";
import type { Vec3 } from "./math";

export interface ObjMesh {
  vertices: Float32Array;  
  bbox: { min: Vec3; max: Vec3; center: Vec3; radius: number };
}

export function parseOBJ(text: string): ObjMesh {

  const positions: Vec3[]            = [];
  const fileUVs:   [number,number][] = [];

  type FaceVert = { pi: number; ui: number };
  type Face = [FaceVert, FaceVert, FaceVert];
  const faces: Face[] = [];

  for (const raw of text.split(/\r?\n/)) {
    const line = raw.trim();
    if (!line || line.startsWith("#")) continue;
    const parts = line.split(/\s+/);

    switch (parts[0]) {
      case "v": {

        positions.push([
          parseFloat(parts[1]) || 0,
          parseFloat(parts[2]) || 0,
          parseFloat(parts[3]) || 0,
        ]);
        break;
      }
      case "vt": {
        fileUVs.push([
          parseFloat(parts[1]) || 0,
          parseFloat(parts[2]) || 0,
        ]);
        break;
      }
      case "f": {

        const verts: FaceVert[] = parts.slice(1).map(tok => {
          const segs = tok.split("/");
          const pi = (parseInt(segs[0]) || 1) - 1;
          const ui = segs[1] && segs[1] !== "" ? parseInt(segs[1]) - 1 : -1;
          return { pi, ui };
        });
        for (let i = 1; i < verts.length - 1; i++) {
          faces.push([verts[0], verts[i], verts[i + 1]] as Face);
        }
        break;
      }
    }
  }

  if (positions.length === 0) throw new Error("OBJ has no vertex positions");


  let minX = Infinity,  minY = Infinity,  minZ = Infinity;
  let maxX = -Infinity, maxY = -Infinity, maxZ = -Infinity;
  for (const [x, y, z] of positions) {
    if (x < minX) minX = x;  if (x > maxX) maxX = x;
    if (y < minY) minY = y;  if (y > maxY) maxY = y;
    if (z < minZ) minZ = z;  if (z > maxZ) maxZ = z;
  }
  const center: Vec3 = [
    (minX + maxX) / 2,
    (minY + maxY) / 2,
    (minZ + maxZ) / 2,
  ];

  const radius = Math.max(
    (maxX - minX) / 2,
    (maxY - minY) / 2,
    (maxZ - minZ) / 2,
    0.001  
  );


  const accumulated: Vec3[] = positions.map(() => [0, 0, 0]);

  for (const [fv0, fv1, fv2] of faces) {
    const p0 = positions[fv0.pi];
    const p1 = positions[fv1.pi];
    const p2 = positions[fv2.pi];
    if (!p0 || !p1 || !p2) continue;

    const e1 = vec3.sub(p1, p0);
    const e2 = vec3.sub(p2, p0);
    const faceNorm = vec3.cross(e1, e2);  

    if (Math.hypot(...faceNorm) < 1e-10) continue;  

    for (const fv of [fv0, fv1, fv2]) {
      const acc = accumulated[fv.pi];
      acc[0] += faceNorm[0];
      acc[1] += faceNorm[1];
      acc[2] += faceNorm[2];
    }
  }


  const smoothNormals: Vec3[] = accumulated.map((n, i) => {
    const len = Math.hypot(n[0], n[1], n[2]);
    if (len < 1e-10) return [0, 1, 0] as Vec3;  

    const nx = n[0]/len, ny = n[1]/len, nz = n[2]/len;

    const p   = positions[i];
    const toP = vec3.sub(p, center);
    const d   = nx*toP[0] + ny*toP[1] + nz*toP[2];
    return (d >= 0 ? [nx, ny, nz] : [-nx, -ny, -nz]) as Vec3;
  });


  const data: number[] = [];

  for (const [fv0, fv1, fv2] of faces) {
    for (const fv of [fv0, fv1, fv2]) {
      const p = positions[fv.pi];
      if (!p) continue;

      const n = smoothNormals[fv.pi];

      let u = 0, v = 0;
      if (fv.ui >= 0 && fv.ui < fileUVs.length) {
        [u, v] = fileUVs[fv.ui];
        v = 1.0 - v;  
      } else {
        const np = vec3.normalize(vec3.sub(p, center));
        u = 0.5 + Math.atan2(np[2], np[0]) / (2 * Math.PI);
        v = 0.5 - Math.asin(Math.max(-1, Math.min(1, np[1]))) / Math.PI;
      }

      data.push(p[0], p[1], p[2],  
                n[0], n[1], n[2],   
                u,    v);          
    }
  }

  if (data.length === 0) throw new Error("OBJ produced no renderable triangles");

  return {
    vertices: new Float32Array(data),
    bbox: { min: [minX, minY, minZ], max: [maxX, maxY, maxZ], center, radius },
  };
}
