// What each downloaded pack turns into. See weapons_packs_build.mjs.
//   eye    raw position of the player's eye, scale raw units -> metres
//   gun    bone (or prefix) that carries the gun body
//   markers  muzzle and ejection port in the gun bone's own space
//   clips  name -> [source clip, from, to, playback rate]
const matzh = {
  scale: 1, drop: /Skybox|Aim|Background|Watch/i, limbsOnly: /^Body$|Cloths/, tex: 1024,
};
export const PACKS = {
  // Sold as "Saiga", but it is the 9 mm carbine.
  saiga9: {
    markers: { Muzzle: [0.0016, -0.378, 0.003], Ejection: [-0.02, 0.02, 0.03] },
    eye: [0, 0.613, 0.05], scale: 0.388, gun: /^Saiga_/, keep: [/^Rif_/, /^Pmag_/],
    clips: {
      idle: ['Rig|Saiga_Idle'], walk: ['Rig|Saiga_Walk'], run: ['Rig|Saiga_Run'], fire: ['Rig|Saiga_Fire'],
      reload: ['Rig|Saiga_Reload_Fast'], reload_full: ['Rig|Saiga_Reload_Full'],
    },
  },
  pump: {
    markers: { Muzzle: [0, 0.79, 0.488], Ejection: [-0.02, 0.2, 0.05] },
    eye: [0, 0.2158, 0], scale: 1, gun: /^Body_/, keep: [/^Slide_/, /^Load_/],
    clips: {
      idle: ['Armature|SG_FPS_Idle'], walk: ['Armature|SG_FPS_Walk'], fire: ['Armature|SG_FPS_Shot'],
      reload_one: ['Armature|SG_FPS_Reload'],
    },
  },
  mp5: {
    markers: { Muzzle: [-0.014, 0.3034, 0], Ejection: [-0.03, -0.06, -0.022] },
    eye: [0, 1.42, -0.12], scale: 0.38,
    dress: { mesh: /^Object_2$/, glove: { baseColorFactor: [0.011, 0.011, 0.01, 1], roughnessFactor: 0.72 }, sleeve: { baseColorFactor: [0.02, 0.023, 0.013, 1], roughnessFactor: 0.95 } }, gun: /^bdy_/, keep: [/^mag_/, /^charginghandle_/, /^bolt_/],
    clips: {
      idle: ['Arms_Idle'], draw: ['Arms_Draw'], inspect: ['Arms_Inspect'], walk: ['Arms_Walk'], run: ['Arms_Run'], fire: ['Arms_Fire'],
      reload: ['Arms_notfullreload'], reload_full: ['Arms_fullreload'],
    },
  },
  uzi: {
    markers: { Muzzle: [0.0078, 0.003, 0.2585], Ejection: [-0.012, 0.015, 0.03] },
    ...matzh, eye: [0, 1.474, 0.022],
    // Solved against the same glove mesh in the Desert Eagle pack (every bone agrees to 1e-10).
    units: [[/./, [-2.309e-4, -1.088e-3, -9.919e-4]]], gun: 'UZI Body_0725', keep: ['UZI Mag_0713', 'UZI BP_0727'],
    clips: {
      idle: ['rig|Idle'], draw: ['rig|Equip'], inspect: ['rig|Inspect'], walk: ['rig|Walk'], run: ['rig|Run'], fire: ['rig|Fire'],
      reload: ['rig|Reload'], reload_full: ['rig|Reload_Empty'],
    },
  },
  ember: {
    markers: { Muzzle: [-0.001, -0.022, 0.1005], Ejection: [-0.014, -0.008, -0.03] },
    ...matzh, eye: [0, 1.594, 0.022], units: [[/^Deagle/, [9.1944e-5, -9.1944e-5, -9.1944e-5]]], gun: 'Weapon_0726', keep: ['Magazine_0732'],
    clips: {
      idle: ['rig|Idle'], draw: ['rig|Equip'], inspect: ['rig|Inspect'], walk: ['rig|Walk'], run: ['rig|Run'], fire: ['rig|Fire'],
      reload: ['rig|Reload'], reload_full: ['rig|Reload_Empty'],
    },
  },
  m4a1: {
    markers: { Muzzle: [0.34, 1.8, 51.4], Ejection: [-2, 2.5, 8] },
    eye: [0.011, 1.539, -0.101], scale: 1, gun: 'Main_j_049', keep: ['Mag1_j_050', 'Bolt_j_052'], tex: 2048,
    clips: {
      idle: ['Fire', 8.3, 8.333], walk: ['Fire', 8.3, 8.333], fire: ['Fire', 7.7, 8.333], draw: ['Draw', 9, 10],
      reload: ['Reload', 0, 3.667], reload_full: ['Reload_Empty', 3.8, 7.5],
    },
  },
  // One long take each, cut at the poses where the hands are back on the gun.
  double: {
    markers: { Muzzle: [0, 5.5, 53], Ejection: [0, 6, 10] },
    eye: [6, 14, -24], scale: 0.01, gun: 'base', keep: ['front', 'slug1', 'slug2'],
    clips: {
      idle: ['allanims', 7.4, 8.233], walk: ['allanims', 7.4, 8.233], fire: ['allanims', 0, 0.433], draw: ['allanims', 6.867, 7.4],
      cock: ['allanims', 0.433, 1.15], reload_one: ['allanims', 1.1, 3.6], reload_full: ['allanims', 4.167, 6.533],
    },
  },
  garand: {
    markers: { Muzzle: [0, 9.3, 99.8], Ejection: [-2.5, 9, 12] },
    eye: [6, 17, -32], scale: 0.01, gun: 'FAL', keep: ['clip', 'bolt'],
    clips: {
      idle: ['allanims', 6.6, 7.6], walk: ['allanims', 6.6, 7.6], fire: ['allanims', 0, 0.333], draw: ['allanims', 5.433, 6.6],
      reload: ['allanims', 3, 5], reload_full: ['allanims', 0.333, 3],
    },
  },
};
