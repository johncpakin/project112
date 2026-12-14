// Analytic hit proxies attached to bones: a head sphere plus capsules for torso, neck and limbs.
// Bullets are tested against these, never against skinned triangles.
import * as THREE from 'three';

/**
 * Proxy layout: [part, limb, boneA, boneB, radius(m, at scale 1)].
 * boneB = null -> sphere (head: special-cased to sit between Head and HeadTop_End).
 */
export const PROXIES = [
  ['head', null, 'Head', 'HeadTop_End', 0],          // radius from template.headRadius
  ['body', null, 'Hips', 'Spine2', 0.17],
  ['body', null, 'Spine2', 'Neck', 0.18],
  ['body', null, 'Neck', 'Head', 0.07],
  ['limb', 'arm', 'LeftArm', 'LeftForeArm', 0.065],
  ['limb', 'arm', 'LeftForeArm', 'LeftHand', 0.055],
  ['limb', 'arm', 'RightArm', 'RightForeArm', 0.065],
  ['limb', 'arm', 'RightForeArm', 'RightHand', 0.055],
  ['limb', 'leg', 'LeftUpLeg', 'LeftLeg', 0.095],
  ['limb', 'leg', 'LeftLeg', 'LeftFoot', 0.075],
  ['limb', 'leg', 'RightUpLeg', 'RightLeg', 0.095],
  ['limb', 'leg', 'RightLeg', 'RightFoot', 0.075],
];

const HEAD_CENTER = 0.42; // fraction from the Head bone (skull base) towards HeadTop_End
const _a = new THREE.Vector3(), _b = new THREE.Vector3();
const _ba = new THREE.Vector3(), _oa = new THREE.Vector3(), _oc = new THREE.Vector3(), _c2 = new THREE.Vector3();

/** Ray (origin o, unit dir d) vs sphere. Returns entry distance or -1. */
export function raySphere(o, d, c, r) {
  _oc.subVectors(o, c);
  const b = _oc.dot(d);
  const cc = _oc.lengthSq() - r * r;
  const h = b * b - cc;
  if (h < 0) return -1;
  const t = -b - Math.sqrt(h);
  return t >= 0 ? t : -1; // origin inside -> ignore
}

/** Ray vs capsule (segment pa-pb, radius r) — Inigo Quilez's analytic form. Entry distance or -1. */
export function rayCapsule(o, d, pa, pb, r) {
  _ba.subVectors(pb, pa);
  _oa.subVectors(o, pa);
  const baba = _ba.lengthSq();
  if (baba < 1e-10) return raySphere(o, d, pa, r);
  const bard = _ba.dot(d);
  const baoa = _ba.dot(_oa);
  const rdoa = d.dot(_oa);
  const oaoa = _oa.lengthSq();
  const a = baba - bard * bard;
  let b = baba * rdoa - baoa * bard;
  let c = baba * oaoa - baoa * baoa - r * r * baba;
  let h = b * b - a * c;
  if (a > 1e-10 && h >= 0) {
    const t = (-b - Math.sqrt(h)) / a;
    const y = baoa + t * bard;
    if (y > 0 && y < baba) return t >= 0 ? t : -1;
  } else if (a > 1e-10) {
    return -1;
  }
  // caps
  const t0 = raySphere(o, d, pa, r);
  const t1 = raySphere(o, d, pb, r);
  if (t0 < 0) return t1;
  if (t1 < 0) return t0;
  return Math.min(t0, t1);
}

/**
 * Per-template proxy table. template.proxyMul scales every capsule radius (template units);
 * template.proxyRadii = { torso, limb? } replaces the torso / limb radii (boss manifest), and
 * template.proxyTune = { torsoMul, limbMul, clawExt, clawRadius } fattens them / adds claw capsules
 * past the hands (SETTINGS.boss.hitbox, tuned by ray-sampling the real mesh). Cached on the template.
 * An entry's optional 6th value `ext` makes it a capsule from boneB to boneB + (boneB - boneA) * ext.
 */
export function proxiesFor(template) {
  if (!template || (!template.proxyMul && !template.proxyRadii && !template.proxyTune)) return PROXIES;
  if (template._proxies) return template._proxies;
  const k = template.proxyMul ?? 1;
  const R = template.proxyRadii;
  const T = template.proxyTune ?? {};
  const limbK = (R?.limb ? R.limb / 0.08 : R?.torso ? R.torso / 0.175 : k) * (T.limbMul ?? 1);
  const torsoK = T.torsoMul ?? 1;
  const out = PROXIES.map(([part, limb, a, b, r]) => {
    let rr = r * k;
    if (R?.torso && part === 'body') rr = (a === 'Neck' ? R.torso * 0.42 : a === 'Hips' ? R.torso * 0.95 : R.torso) * torsoK;
    else if (part === 'body') rr *= torsoK;
    else if (part === 'limb') rr = r * limbK;
    return [part, limb, a, b, rr];
  });
  if (T.clawExt > 0) {
    const cr = (T.clawRadius ?? 0.055) * (R ? 1 : k);
    out.push(['limb', 'arm', 'LeftForeArm', 'LeftHand', cr, T.clawExt], ['limb', 'arm', 'RightForeArm', 'RightHand', cr, T.clawExt]);
  }
  template._proxies = out;
  return out;
}

/**
 * Head sphere centre: between Head and HeadTop_End, or (no end bone) one radius above Head along
 * Neck->Head. `offset` (world m) = exact distance along the head bone instead (boss manifest).
 */
function headPoint(bones, out, r, offset = null) {
  const H = bones.Head;
  if (!H) return null;
  out.setFromMatrixPosition(H.matrixWorld);
  if (offset?.isVector3) return out.copy(offset).applyMatrix4(H.matrixWorld); // centre in the head bone's local frame
  if (offset !== null) {
    if (bones.HeadTop_End) _b.setFromMatrixPosition(bones.HeadTop_End.matrixWorld).sub(out);
    else if (bones.Neck) _b.copy(out).sub(_ba.setFromMatrixPosition(bones.Neck.matrixWorld));
    else return out;
    const l = _b.length();
    return l > 1e-5 ? out.addScaledVector(_b, offset / l) : out;
  }
  if (bones.HeadTop_End) {
    _b.setFromMatrixPosition(bones.HeadTop_End.matrixWorld);
    return out.lerp(_b, HEAD_CENTER);
  }
  if (!bones.Neck) return out;
  _b.setFromMatrixPosition(bones.Neck.matrixWorld);
  _ba.subVectors(out, _b);
  const l = _ba.length();
  return l > 1e-5 ? out.addScaledVector(_ba, (r * 0.9) / l) : out;
}

/**
 * Test a ray against one zombie's proxies. Bones must have current matrixWorld.
 * headOffset: null | number (m along the head bone, template units) | Vector3 (centre in the head bone's local frame).
 * Returns { t, part, limb } of the nearest proxy hit, or null. `scale` = zombie size factor.
 * `proxies` = proxiesFor(template) (default: the standard table).
 */
export function rayZombie(ray, bones, headRadius, scale, maxDist, proxies = PROXIES, headOffset = null) {
  let best = null, bestT = maxDist;
  const o = ray.origin, d = ray.direction;
  for (let i = 0; i < proxies.length; i++) {
    const [part, limb, na, nb, r, ext] = proxies[i];
    let t;
    if (part === 'head') {
      if (!headPoint(bones, _a, headRadius * scale, headOffset === null || headOffset.isVector3 ? headOffset : headOffset * scale)) continue;
      t = raySphere(o, d, _a, headRadius * scale);
    } else {
      const A = bones[na], B = bones[nb];
      if (!A || !B) continue;
      _a.setFromMatrixPosition(A.matrixWorld);
      _b.setFromMatrixPosition(B.matrixWorld);
      if (ext) { _c2.subVectors(_b, _a).multiplyScalar(ext); _a.copy(_b); _b.add(_c2); } // claw: past the hand
      t = rayCapsule(o, d, _a, _b, r * scale);
    }
    if (t >= 0 && t < bestT) { bestT = t; best = { t, part, limb }; }
  }
  return best;
}

/** World-space centre of the head proxy (for effects / aim assist). */
export function headCenter(bones, target, headRadius = 0.12, headOffset = null) {
  return headPoint(bones, target, headRadius, headOffset);
}
