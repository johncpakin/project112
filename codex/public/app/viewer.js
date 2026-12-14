// Embedded 3D model viewer: three.js from the repo's node_modules (served by the Codex server, works offline).
// createViewer(container, { path, clip, glyph, missing, choices, framing }) -> { load(path, clip), dispose(), state }
import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { h, icon } from './ui.js';

function groundTexture() {
  const c = document.createElement('canvas'); c.width = c.height = 256;
  const g = c.getContext('2d');
  const grd = g.createRadialGradient(128, 128, 0, 128, 128, 128);
  grd.addColorStop(0, 'rgba(60,78,66,1)'); grd.addColorStop(0.55, 'rgba(28,38,32,0.9)'); grd.addColorStop(1, 'rgba(14,20,18,0)');
  g.fillStyle = grd; g.fillRect(0, 0, 256, 256);
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; return t;
}

export function createViewer(container, opts = {}) {
  const state = { loaded: false, path: null, clip: null, clips: [], time: 0, error: null, triangles: 0, playing: true };
  container.__viewer = { state };
  window.__lastViewer = container.__viewer;
  const msg = h('div', { class: 'vmsg' });
  const info = h('div', { class: 'vinfo' });
  const clipSel = h('select', { title: 'Animation clip' });
  const speedSel = h('select', { title: 'Speed' }, [0.25, 0.5, 1, 1.5, 2].map((s) => h('option', { value: s, selected: s === 1 }, `${s}×`)));
  const playBtn = h('button', { class: 'btn sm', type: 'button', title: 'Play / pause' }, icon('pause'));
  const modelSel = opts.choices?.length ? h('select', { title: 'Model' }, opts.choices.map((c) => h('option', { value: c.path, selected: c.path === opts.path }, c.label))) : null;
  const bar = h('div', { class: 'vbar' }, modelSel, clipSel, playBtn, speedSel, h('span', { class: 'spacer' }),
    h('span', { class: 'small muted', style: { background: 'rgba(10,14,13,.6)', padding: '3px 8px', 'border-radius': '6px' } }, 'drag to orbit · scroll to zoom'));
  container.replaceChildren(msg, info, bar);

  let renderer = null; let scene; let camera; let controls; let mixer = null; let model = null; let action = null; let raf = 0; let ro = null; let ground;
  const timer = new THREE.Timer();
  const showMsg = (title, text, glyph = opts.glyph) => {
    msg.hidden = false;
    msg.replaceChildren(h('div', glyph ? glyph.cloneNode(true) : null, h('b', title), h('div', { class: 'small' }, text)));
    if (glyph) msg.firstChild.firstChild.setAttribute('class', 'glyph');
  };

  function initGL() {
    if (renderer) return true;
    try {
      renderer = new THREE.WebGLRenderer({ antialias: true, powerPreference: 'high-performance', preserveDrawingBuffer: true });
    } catch (e) { state.error = 'WebGL is not available in this browser.'; showMsg('No 3D here', state.error); return false; }
    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    renderer.outputColorSpace = THREE.SRGBColorSpace;
    renderer.toneMapping = THREE.ACESFilmicToneMapping; renderer.toneMappingExposure = 1.15;
    renderer.shadowMap.enabled = true; renderer.shadowMap.type = THREE.PCFShadowMap;
    container.prepend(renderer.domElement);
    scene = new THREE.Scene();
    scene.background = new THREE.Color(0x0d1311);
    scene.fog = new THREE.Fog(0x0d1311, 8, 30);
    camera = new THREE.PerspectiveCamera(35, 1, 0.01, 200);
    scene.add(new THREE.HemisphereLight(0xaec3ea, 0x1d140c, 1.1));
    const moon = new THREE.DirectionalLight(0xc4d4ff, 2.4); moon.position.set(-3, 5, 4); moon.castShadow = true;
    moon.shadow.mapSize.set(1024, 1024); moon.shadow.camera.near = 0.5; moon.shadow.camera.far = 30;
    Object.assign(moon.shadow.camera, { left: -4, right: 4, top: 4, bottom: -4 }); moon.shadow.bias = -0.0005;
    scene.add(moon); scene.userData.moon = moon;
    const ember = new THREE.DirectionalLight(0xff9a55, 1.6); ember.position.set(3, 2, -4); scene.add(ember);
    const fill = new THREE.PointLight(0xffb070, 6, 10, 2); fill.position.set(1.5, 0.6, 2); scene.add(fill);
    ground = new THREE.Mesh(new THREE.CircleGeometry(1, 64), new THREE.MeshStandardMaterial({ map: groundTexture(), transparent: true, roughness: 1, depthWrite: false }));
    ground.rotation.x = -Math.PI / 2; ground.receiveShadow = true; scene.add(ground);
    controls = new OrbitControls(camera, renderer.domElement);
    controls.enableDamping = true; controls.dampingFactor = 0.08;
    ro = new ResizeObserver(resize); ro.observe(container); resize();
    const loop = () => {
      raf = requestAnimationFrame(loop);
      timer.update(); const dt = Math.min(timer.getDelta(), 0.1);
      if (mixer && state.playing) mixer.update(dt * Number(speedSel.value));
      if (action) state.time = action.time;
      controls.update();
      renderer.render(scene, camera);
    };
    loop();
    return true;
  }
  function resize() {
    if (!renderer) return;
    const w = container.clientWidth || 600; const hgt = container.clientHeight || 400;
    renderer.setSize(w, hgt, false); camera.aspect = w / hgt; camera.updateProjectionMatrix();
  }
  function clearModel() {
    if (!model) return;
    scene.remove(model);
    model.traverse((o) => {
      o.geometry?.dispose?.();
      for (const m of [o.material].flat().filter(Boolean)) { for (const k in m) if (m[k]?.isTexture) m[k].dispose(); m.dispose(); }
    });
    model = null; mixer = null; action = null;
  }
  function frame() {
    model.updateMatrixWorld(true);
    const box = new THREE.Box3().setFromObject(model, true);
    if (box.isEmpty()) box.setFromObject(model);
    const size = box.getSize(new THREE.Vector3()); const center = box.getCenter(new THREE.Vector3());
    const weapon = opts.framing === 'box';
    // characters: feet on the ground, centred; weapons: centre the whole rig
    model.position.x -= center.x; model.position.z -= center.z;
    model.position.y -= weapon ? center.y : box.min.y;
    const r = Math.max(size.x, size.y, size.z) * 0.5 || 1;
    const fit = r / Math.sin(THREE.MathUtils.degToRad(camera.fov / 2)) * (weapon ? 0.85 : 1.3);
    const target = new THREE.Vector3(0, weapon ? 0 : size.y * 0.5, 0);
    camera.position.set(target.x + fit * 0.55, target.y + fit * (weapon ? 0.25 : 0.18), target.z + fit * 0.83);
    camera.near = Math.max(fit / 200, 0.005); camera.far = fit * 40; camera.updateProjectionMatrix();
    controls.target.copy(target); controls.minDistance = fit * 0.15; controls.maxDistance = fit * 6; controls.update();
    ground.visible = !weapon;
    ground.scale.setScalar(Math.max(size.x, size.z, size.y * 0.6) * 1.6);
    scene.fog.near = fit * 1.4; scene.fog.far = fit * 5;
    const moon = scene.userData.moon; const s = Math.max(r * 1.6, 1.5);
    moon.position.set(-r * 2.2, r * 3.4 + 1, r * 2.6); Object.assign(moon.shadow.camera, { left: -s, right: s, top: s, bottom: -s, far: r * 12 + 10 }); moon.shadow.camera.updateProjectionMatrix();
  }
  function playClip(name) {
    if (!mixer) return;
    const clip = state.clipsObj.find((c) => c.name === name) || state.clipsObj[0];
    if (!clip) return;
    const next = mixer.clipAction(clip);
    next.reset(); next.setLoop(THREE.LoopRepeat, Infinity); next.clampWhenFinished = false;
    if (action && action !== next) { next.crossFadeFrom(action, 0.25, false); }
    next.play(); action = next; state.clip = clip.name;
    info.textContent = `${state.triangles.toLocaleString()} tris · ${clip.name} ${clip.duration.toFixed(2)} s`;
  }
  async function load(path, clip) {
    state.loaded = false; state.error = null; state.path = path;
    if (!path) { clipSel.hidden = playBtn.hidden = speedSel.hidden = true; info.textContent = ''; return showMsg('No model yet', opts.missing || 'There is no game model for this entry yet.'); }
    if (!initGL()) return;
    showMsg('Loading…', path, null);
    try {
      const gltf = await new GLTFLoader().loadAsync(`/game/${path.replace(/^\/?(public\/)?/, '')}`);
      clearModel();
      model = gltf.scene;
      let tris = 0;
      model.traverse((o) => {
        if (o.isMesh) {
          o.castShadow = true; o.frustumCulled = false;
          tris += (o.geometry.index ? o.geometry.index.count : o.geometry.attributes.position.count) / 3;
          for (const m of [o.material].flat()) if (m && 'envMapIntensity' in m) m.envMapIntensity = 1;
        }
      });
      state.triangles = Math.round(tris);
      scene.add(model);
      state.clipsObj = gltf.animations;
      state.clips = gltf.animations.map((a) => a.name);
      mixer = gltf.animations.length ? new THREE.AnimationMixer(model) : null;
      clipSel.replaceChildren(...state.clips.map((n) => h('option', { value: n }, n)));
      clipSel.hidden = playBtn.hidden = speedSel.hidden = !state.clips.length;
      const first = clip && state.clips.includes(clip) ? clip : state.clips.includes('idle') ? 'idle' : state.clips[0];
      if (first) { clipSel.value = first; playClip(first); mixer.update(0); }
      else info.textContent = `${state.triangles.toLocaleString()} tris · no animations`;
      frame();
      msg.hidden = true; state.loaded = true;
    } catch (e) {
      console.warn('viewer:', e);
      state.error = e.message || String(e);
      showMsg('Could not load the model', `${path}: ${state.error}`);
    }
  }
  clipSel.onchange = () => playClip(clipSel.value);
  playBtn.onclick = () => { state.playing = !state.playing; playBtn.replaceChildren(icon(state.playing ? 'pause' : 'play')); };
  if (modelSel) modelSel.onchange = () => load(modelSel.value, null);
  load(opts.path, opts.clip);

  return {
    state, load,
    playClip: (n) => { clipSel.value = n; playClip(n); },
    dispose() {
      cancelAnimationFrame(raf); ro?.disconnect(); controls?.dispose();
      if (renderer) { clearModel(); renderer.dispose(); renderer.forceContextLoss?.(); renderer.domElement.remove(); renderer = null; }
    },
  };
}
