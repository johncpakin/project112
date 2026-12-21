// Range overlay: the gun strip, controls and hit readout. Styles in range.css.
import * as THREE from 'three';
import { weaponArt } from '../ui/weaponHud.js';
import { keyLabel } from './rules.js';
import './range.css';

const h = (tag, cls, parent, text = '') => {
  const el = document.createElement(tag);
  el.className = cls;
  el.textContent = text;
  parent.appendChild(el);
  return el;
};

export function createRangeHud(ctx, guns, state) {
  const root = h('div', 'range', ctx.hud);
  const top = h('div', 'range__top', root);
  const title = h('div', 'range__title', top);
  const name = h('b', 'range__name', title);
  const count = h('span', 'range__count', title);
  const strip = h('div', 'range__strip', top);
  const cells = guns.map((gun, i) => {
    const cell = h('div', 'range__gun', strip);
    const img = h('img', '', cell);
    img.src = weaponArt(gun.def, true);
    img.alt = '';
    h('kbd', '', cell, keyLabel(i));
    return cell;
  });

  const help = h('div', 'range__help', root);
  const row = (key, label) => {
    const line = h('div', 'range__row', help);
    h('kbd', '', line, key);
    h('span', '', line, label);
    return h('em', '', line);
  };
  row('Wheel', 'Next gun');
  row('1-9 0 - =', 'Pick a gun');
  row('R  T', 'Reload, inspect');
  const lightRow = row('B', 'Light'), slowRow = row('V', 'Speed'), safeRow = row('G', 'Protection'), alive = row('Z', 'Spawn zombies');
  row('X', 'Clear zombies');
  row('H', 'Hide controls');
  row('Esc', 'Pause or leave');

  const readout = h('div', 'range__hit', root);
  const pops = Array.from({ length: 10 }, () => ({ el: h('i', 'range__pop', root), life: 0, pos: new THREE.Vector3() }));
  const p = new THREE.Vector3();
  let cursor = 0, hold = 0;

  function hit({ part, damage, killed, point, distance }) {
    const amount = Math.round(damage);
    const zone = part === 'head' ? 'Head' : part === 'limb' ? 'Limb' : 'Body';
    readout.textContent = `${Math.round(distance)} m · ${zone} · ${amount}${killed ? ' · Down' : ''}`;
    readout.className = 'range__hit is-on' + (part === 'head' ? ' is-head' : '') + (killed ? ' is-kill' : '');
    hold = 1.8;
    const pop = pops[cursor++ % pops.length];
    pop.el.textContent = amount;
    pop.el.className = 'range__pop' + (part === 'head' ? ' is-head' : '') + (killed ? ' is-kill' : '');
    pop.pos.copy(point);
    pop.life = 0.9;
  }

  const last = {};
  const put = (key, el, text) => { if (last[key] !== text) el.textContent = last[key] = text; };
  function update(dt, index, zombies) {
    if (last.index !== index) {
      cells[last.index]?.classList.remove('is-active');
      cells[index].classList.add('is-active');
      last.index = index;
      name.textContent = guns[index].name;
      count.textContent = `${index + 1} / ${guns.length}`;
    }
    put('light', lightRow, state.bright ? 'Bright' : 'Night');
    put('slow', slowRow, state.slow ? '0.25x' : '1x');
    put('safe', safeRow, state.safe ? 'On' : 'Off');
    put('alive', alive, zombies ? String(zombies) : '');
    if (hold > 0 && (hold -= dt) <= 0) readout.classList.remove('is-on');
    for (const pop of pops) {
      if (pop.life <= 0) continue;
      pop.life -= dt;
      p.copy(pop.pos).project(ctx.camera);
      const shown = pop.life > 0 && p.z < 1;
      pop.el.style.opacity = shown ? Math.min(1, pop.life * 3) : 0;
      // Beside the point of aim, so the number never covers the target.
      pop.el.style.transform = `translate(${(p.x + 1) * 50}vw, ${(1 - p.y) * 50}vh) translate(26px, ${-30 - (0.9 - pop.life) * 34}px)`;
    }
  }

  return { hit, update, toggleHelp: () => help.classList.toggle('is-hidden'), dispose: () => root.remove() };
}
