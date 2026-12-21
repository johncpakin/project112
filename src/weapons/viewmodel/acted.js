// One pair of hands for every gun. The movement files (tools/retarget) hold an animator's performance,
// already fitted to these hands and to the prop, as clips on the hand joints and on four nodes:
//   Gun   the prop         Rack  its slide, handle, bolt, fore-end or barrels
//   Mag   magazine/shell   Mag2  the fresh magazine, when the animator used two
// All parts move in the prop's own space, starting from where they sit in the model.
import * as THREE from 'three';
import { clone } from 'three/addons/utils/SkeletonUtils.js';
import { part, splitIslands } from './props.js';
import { handles, loose } from './reloadParts.js';

const group = (name) => Object.assign(new THREE.Group(), { name });

export function actedRig(def, prop, hands, motion) {
  const id = def.id, scene = group('Acted'), eye = group('Eye');
  // The movement looks down -Z already. The rig player expects +Z.
  eye.rotation.y = Math.PI;
  scene.add(eye);
  eye.add(clone(hands.scene));

  const gun = group('Gun'), rack = group('Rack'), mag = group('Mag'), mag2 = group('Mag2');
  const model = prop.scene.clone(true), moving = model.getObjectByName('Motion');
  gun.add(model, rack, mag, mag2);
  eye.add(gun);
  const barrel = def.rig.motionIs;
  if (moving && barrel) {
    const home = barrel === 'mag' ? mag : rack;
    if (barrel === 'mag' && def.rig.spare) mag2.add(moving.clone(true));
    home.add(moving);
  }
  const H = handles[id];
  if (H?.box) rack.add(splitIslands(model, H.box));
  else if (H) {
    const m = part(H.part);
    m.visible = true;
    m.position.set(...H.at);
    if (H.flip) m.scale.x = -1;
    rack.add(m);
  }
  const L = loose[id];
  for (const [home, seat] of def.rig.shells ? [[mag, def.rig.shells[0]], [mag2, def.rig.shells[1]]] : L ? [[mag, L.seat], def.rig.spare && [mag2, L.seat]].filter(Boolean) : []) {
    if (!seat) continue;
    const m = part(L?.part ?? 'shell');
    m.visible = true;
    m.position.set(...seat);
    if (L) m.rotation.x = L.lean;
    home.add(m);
  }
  const aim = model.getObjectByName('Aim').position, tip = model.getObjectByName('Tip');
  gun.add(Object.assign(group('Muzzle')), Object.assign(group('Ejection')));
  gun.getObjectByName('Muzzle').position.copy(tip.position);
  gun.getObjectByName('Ejection').position.set(0.03, aim.y - 0.045, -0.065);
  return { scene, animations: motion.animations };
}
