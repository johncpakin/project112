// Creature Lab — in-app guide (owner: ui-panels).
// openGuide(app[, sectionId]): wide modal, left nav, scannable reference. The effect reference is generated
// from the live registry so it never goes stale.

import { h, openModal, loadRegistry, fxName } from './library.js';

const SECTIONS = [
  ['how', 'How it works'],
  ['layering', 'Layering recipes'],
  ['chains', 'Chains that work'],
  ['effects', 'Effect reference'],
  ['modulation', 'Modulation'],
  ['foley', 'Things to record'],
  ['recording', 'Recording tips'],
  ['exporting', 'Exporting for the game'],
];

// chain recipes: fx ids resolve to live registry names; `n` is the setting to start from
const CHAINS = [
  {
    name: 'Standard zombie', use: 'shambler · the default growl',
    chain: [['pitch', '−5 st'], ['formant', '−4'], ['saturation', '12 dB'], ['filter', 'low-pass 3.5k'], ['compressor', '4:1']],
    why: 'Pitch down for size, formant down so the throat sounds bigger rather than slowed-down, saturation for grit, a low-pass to take the “microphone” edge off so it sounds like it comes out of a body, and compression to keep every take equally present.',
  },
  {
    name: 'Possessed', use: 'demonic · two voices in one',
    chain: [['pitch', '−7 st'], ['ringmod', '40 Hz'], ['chorus', 'depth 6']],
    why: 'The ring modulator at a low frequency adds a buzzing, metallic second pitch that is not related to the voice. Chorus smears it into several voices at once. Keep a clean layer next to it so the words or breaths stay readable.',
  },
  {
    name: 'Insect / chittering', use: 'crawler · clicks and swarm',
    chain: [['granular', '20 ms grains'], ['tremolo', '30 Hz'], ['resonator', 'metallic']],
    why: 'Granular chops the voice into tiny grains, a fast tremolo turns them into a rattle, and the metallic resonator gives each click a hard, shell-like ring. Works best on short clicky takes (tongue clicks, teeth).',
  },
  {
    name: 'Boss weight', use: 'boss · two layers',
    layers: [
      ['Body', [['pitch', '−5 st'], ['saturation', '9 dB'], ['compressor', '']]],
      ['Sub', [['subharm', 'both'], ['pitch', '−12 st'], ['filter', 'low-pass 300']]],
    ],
    why: 'The body layer carries the performance. The second layer is an octave lower with synthesized sub-octaves and everything above 300 Hz removed: you feel it more than hear it. Mix the sub layer about 6 dB under the body.',
  },
  {
    name: 'Whisper ghost', use: 'spawn · something arriving',
    chain: [['spectral', 'whisper 0.8'], ['reverseReverb', '1.5 s']],
    why: 'Whisper removes the pitch and leaves only breath. The reverse reverb swells up into the sound, so it seems to arrive from nowhere. A dry export skips the reverb, so for this one turn Dry off.',
  },
  {
    name: 'Broken machine', use: 'something that used to talk',
    chain: [['vocoder', 'saw 60 Hz'], ['pitchDelay', '−3 st']],
    why: 'The vocoder replaces the voice with a buzzing carrier that still follows your mouth shapes. The pitch-shifted delay drops each echo a little lower, like the voice is winding down.',
  },
  {
    name: 'Wet throat', use: 'drowned · gurgling',
    chain: [['vowel', 'random mod'], ['noise', 'rasp, follow 1'], ['convolution', 'flesh']],
    why: 'A vowel filter whose shape wanders randomly sounds like a throat full of liquid. Rasp noise that follows your loudness adds the wet crackle, and the flesh texture puts it inside a body.',
  },
  {
    name: 'Dying fall', use: 'death',
    chain: [['varispeed', 'ramp → −7'], ['filter', 'ramp → low-pass'], ['reverb', 'small room']],
    why: 'Add a ramp modulation to Varispeed pitch so the sound sags as it goes, like a tape running out, and a ramp closing a low-pass so it gets duller as it dies.',
  },
];

function svgFlow() {
  // signal-flow diagram: take → 3 parallel layers → sum → macros → master → export
  const W = 720, H = 200;
  const box = (x, y, w, hh, label, sub, stroke = 'var(--line-2)', fill = 'var(--panel-2)') => `
    <rect x="${x}" y="${y}" width="${w}" height="${hh}" rx="6" fill="${fill}" stroke="${stroke}" stroke-width="1"/>
    <text x="${x + w / 2}" y="${y + (sub ? hh / 2 - 2 : hh / 2 + 4)}" text-anchor="middle" fill="var(--text)" font-size="12" font-weight="600">${label}</text>
    ${sub ? `<text x="${x + w / 2}" y="${y + hh / 2 + 13}" text-anchor="middle" fill="var(--dim)" font-size="10">${sub}</text>` : ''}`;
  const lane = (y, i, name, fx) => `
    <rect x="178" y="${y}" width="220" height="34" rx="5" fill="var(--panel-2)" stroke="var(--line-2)"/>
    <rect x="178" y="${y}" width="3" height="34" rx="1.5" fill="var(--layer-${i})"/>
    <text x="192" y="${y + 21}" fill="var(--text)" font-size="11" font-weight="600">${name}</text>
    ${fx.map((f, j) => `<rect x="${258 + j * 46}" y="${y + 9}" width="42" height="16" rx="3" fill="var(--panel)" stroke="var(--line-2)"/><text x="${279 + j * 46}" y="${y + 21}" text-anchor="middle" fill="var(--dim)" font-size="9">${f}</text>`).join('')}`;
  const ys = [34, 83, 132];
  const arrow = (x1, y1, x2, y2) => `<path d="M${x1} ${y1} C ${(x1 + x2) / 2} ${y1}, ${(x1 + x2) / 2} ${y2}, ${x2} ${y2}" fill="none" stroke="var(--faint)" stroke-width="1.25"/>`;
  const head = (x, y) => `<path d="M${x - 5} ${y - 3.5} L${x} ${y} L${x - 5} ${y + 3.5}" fill="none" stroke="var(--faint)" stroke-width="1.25"/>`;
  return `<svg viewBox="0 0 ${W} ${H}" role="img" aria-label="Signal flow: take, parallel layers, sum, macros, master, export" font-family="var(--sans)">
    ${box(10, 76, 120, 48, 'Take', 'your recording', 'var(--accent)')}
    ${ys.map((y) => arrow(130, 100, 178, y + 17) + head(178, y + 17)).join('')}
    ${lane(ys[0], 1, 'Body', ['Pitch', 'Satur.', 'Comp'])}
    ${lane(ys[1], 2, 'Sub', ['Sub', 'LP'])}
    ${lane(ys[2], 3, 'Texture', ['Noise', 'Conv'])}
    ${ys.map((y) => arrow(398, y + 17, 438, 100)).join('')}
    <circle cx="448" cy="100" r="10" fill="var(--panel-2)" stroke="var(--line-2)"/><path d="M443 100h10M448 95v10" stroke="var(--text)" stroke-width="1.25"/>
    ${arrow(458, 100, 478, 100)}${head(478, 100)}
    ${box(478, 76, 72, 48, 'Macros', '8 knobs')}
    ${arrow(550, 100, 566, 100)}${head(566, 100)}
    ${box(566, 76, 64, 48, 'Master', 'trim, level')}
    ${arrow(630, 100, 646, 100)}${head(646, 100)}
    ${box(646, 76, 66, 48, 'Export', '× variations', 'var(--signal)')}
    <text x="288" y="186" text-anchor="middle" fill="var(--faint)" font-size="10" letter-spacing=".08em">PARALLEL LAYERS · EACH WITH ITS OWN CHAIN</text>
  </svg>`;
}

export async function openGuide(app, sectionId) {
  const m = openModal({ title: 'Creature Lab guide', sub: 'How to turn your voice into a creature, and get it into the game.', cls: 'guide-modal' });
  const nav = h('nav', { class: 'guide-nav' }, h('div', { class: 'lib-label guide-nav-label' }, 'Contents'));
  const content = h('div', { class: 'guide-content' });
  m.body.append(nav, content);

  const links = new Map();
  SECTIONS.forEach(([id, title], i) => {
    const a = h('a', { href: '#guide-' + id }, h('span', { class: 'lib-num' }, String(i + 1).padStart(2, '0')), title);
    a.addEventListener('click', (e) => { e.preventDefault(); go(id); });
    links.set(id, a);
    nav.append(a);
  });

  const sec = (id, i, title, html) => {
    const s = h('section', { class: 'guide-sec', id: 'guide-' + id, 'data-id': id });
    s.innerHTML = `<div class="guide-kicker">${String(i + 1).padStart(2, '0')}</div><h2>${title}</h2>${html}`;
    return s;
  };

  const { FX, CATEGORIES } = await loadRegistry();
  if (m.closed) return;
  const nm = (id) => fxName(FX, id);
  const chip = ([id, note]) => `<span class="guide-fx">${nm(id)}${note ? ` <small>${note}</small>` : ''}</span>`;
  const chainHtml = (chain) => chain.map(chip).join('<span class="guide-arrow">›</span>');

  // 1 ─ How it works
  content.append(sec('how', 0, 'How it works', `
    <p class="guide-lede">You perform a sound into the mic. Creature Lab runs that recording through several copies of itself, each one processed differently, and blends them into one creature voice. Then it exports as many slightly different versions as the game needs.</p>
    <div class="guide-figure">${svgFlow()}<div class="guide-figcap">Every layer hears the same take at the same time. Their outputs are added together, then shaped by the macros and the master section.</div></div>
    <ol class="guide-steps">
      <li><div><b>Take.</b> A raw recording: a growl, a scream, a breath. A creature can hold many takes, one for each sound the game needs (idle, attack, death…). The active take is the one you hear while you design.</div></li>
      <li><div><b>Layers.</b> Parallel copies of the take, each with its own effect chain. One layer is the body, another adds weight underneath, another adds texture. You can mute or solo a layer to hear what it contributes.</div></li>
      <li><div><b>Macros.</b> Eight big knobs (Size, Humanity, Aggression, Demonic, Decay, Instability, Wetness, Multiplicity) that push the whole creature in one direction. At their resting position they do nothing, so they are safe to ignore until you want them.</div></li>
      <li><div><b>Master.</b> Trims the silence off the ends, adds short fades so nothing clicks, and sets the final level so every sound comes out equally loud.</div></li>
      <li><div><b>Export.</b> Renders each take several times with small random differences, lets you listen and drop the bad ones, and saves the rest straight into the game folder with the right names.</div></li>
    </ol>
    <div class="guide-callout signal">A creature is a recipe, not a recording. Once it sounds right, every new take you record goes through the same recipe, so a whole set of sounds comes out as one consistent creature.</div>
  `));

  // 2 ─ Layering
  content.append(sec('layering', 1, 'Layering recipes', `
    <p class="guide-lede">Real creature sounds in films and games are almost never one sound with a lot of effects on it. They are several simpler sounds stacked. Each layer does one job.</p>
    <table class="guide-table">
      <tr><th>Layer</th><th>Its job</th><th>Typical chain</th></tr>
      <tr><td>Body</td><td>The main voice. Carries the performance and most of the character.</td><td>${chainHtml([['pitch', ''], ['formant', ''], ['saturation', ''], ['compressor', '']])}</td></tr>
      <tr><td>Articulation</td><td>A cleaner copy that keeps the details: the click of the jaw, the inhale before a scream, the shape of the mouth.</td><td>${chainHtml([['filter', 'high-pass'], ['compressor', '']])}</td></tr>
      <tr><td>Sub</td><td>Weight you feel in your chest. Nothing above about 200 Hz.</td><td>${chainHtml([['subharm', ''], ['filter', 'low-pass']])}</td></tr>
      <tr><td>Second voice</td><td>Makes it sound like more than one throat, or not human at all.</td><td>${chainHtml([['harmonizer', ''], ['formant', '']])} or ${chainHtml([['pitch', '+5']])}</td></tr>
      <tr><td>Texture</td><td>Grit, wetness, rattle. Often a pinned foley recording instead of the voice.</td><td>${chainHtml([['noise', 'rasp'], ['granular', '']])}</td></tr>
    </table>
    <h3>Why keep one cleaner layer</h3>
    <p>Heavy processing smears timing and wipes out the little details that make a sound feel alive. If every layer is heavily processed, the result sounds like an effect instead of a creature. Keep one layer lightly processed and mix it 8 to 12 dB under the body: you will not notice it on its own, but take it away and the creature loses its performance.</p>
    <h3>Rules of thumb</h3>
    <ul>
      <li>Start with two layers. Add a third only when you can say what it is for.</li>
      <li>Give each layer its own frequency range. If two layers fight in the same range, low-pass one or high-pass the other.</li>
      <li>Use <b>Solo</b> often. If a layer adds nothing you can hear, delete it.</li>
      <li>A few milliseconds of layer <b>delay</b> (5 to 25 ms) on the second voice makes it read as a separate throat.</li>
    </ul>
  `));

  // 3 ─ Chains
  const recipes = CHAINS.map((r) => `
    <div class="guide-recipe">
      <div class="guide-recipe-head"><b>${r.name}</b><span>${r.use}</span></div>
      ${r.layers
    ? `<div class="guide-layers-row">${r.layers.map(([ln, ch], i) => `<div><span class="guide-lname" style="--lc: var(--layer-${i + 1})">${ln}</span>${chainHtml(ch)}</div>`).join('')}</div>`
    : `<div class="guide-chain">${chainHtml(r.chain)}</div>`}
      <p>${r.why}</p>
    </div>`).join('');
  content.append(sec('chains', 2, 'Chains that work', `
    <p class="guide-lede">Proven starting points. Order matters: effects run left to right, and each one hears what the one before it made.</p>
    <div class="guide-recipes">${recipes}</div>
    <h3>Order, in general</h3>
    <ol>
      <li><b>Pitch and time</b> first, so everything after works on the new voice.</li>
      <li><b>Tone shaping</b> (formant, vowel, filter, EQ).</li>
      <li><b>Distortion and saturation</b>. After the filter for a darker grit, before it for a fizzier one.</li>
      <li><b>Modulation</b> (chorus, tremolo, ring mod).</li>
      <li><b>Dynamics</b> (compressor, gate) to even it out.</li>
      <li><b>Space</b> (reverb, delay) last. Dry export skips these, so do not rely on them for the character.</li>
    </ol>
  `));

  // 4 ─ Effects (live registry)
  const fxSec = sec('effects', 3, 'Effect reference', `
    <p class="guide-lede">Every effect in the rack, grouped the same way. This list is read from the effects themselves, so it is always current.</p>
    <div class="guide-fx-tools"></div><div class="guide-fx-body"></div>`);
  content.append(fxSec);
  buildFxReference(fxSec, FX, CATEGORIES);

  // 5 ─ Modulation
  content.append(sec('modulation', 4, 'Modulation', `
    <p class="guide-lede">Modulation makes a knob move by itself while the sound plays. It is the difference between a voice that is processed and a voice that is alive. Any knob with a small dot under it can be modulated.</p>
    <div class="guide-cards">
      <div class="guide-card"><i>LFO</i><b>A steady wobble</b><span>Moves the knob up and down at a set rate. Slow for drift and breathing, fast for rattle and buzz.</span></div>
      <div class="guide-card"><i>Envelope</i><b>Follows your loudness</b><span>The louder the take, the further the knob turns. Ties the effect to your performance.</span></div>
      <div class="guide-card"><i>Random</i><b>Unpredictable steps</b><span>Jumps or glides to a new random value at a set rate. Different on every export variation.</span></div>
      <div class="guide-card"><i>Ramp</i><b>One move across the clip</b><span>Goes from start to end over the length of the sound. For rises, falls and endings.</span></div>
    </div>
    <h3>Combinations worth trying</h3>
    <table class="guide-table">
      <tr><th>Source → knob</th><th>What you hear</th></tr>
      <tr><td>Envelope → ${nm('distortion')} drive</td><td>The louder you scream, the dirtier it gets. Quiet breaths stay clean.</td></tr>
      <tr><td>Random → ${nm('vowel')} vowel</td><td>The throat changes shape as it growls, like something is moving inside it.</td></tr>
      <tr><td>Ramp → ${nm('pitch')} semitones (negative depth)</td><td>A dying fall: the voice sags as it runs out.</td></tr>
      <tr><td>LFO → ${nm('filter')} frequency, slow</td><td>A slow open-close, like a mouth chewing.</td></tr>
      <tr><td>Envelope → ${nm('ringmod')} frequency</td><td>Loud parts get more metallic and inhuman.</td></tr>
      <tr><td>LFO square → ${nm('tremolo')} rate</td><td>A stutter that switches between two speeds.</td></tr>
      <tr><td>Random → ${nm('freqshift')} amount, small</td><td>An unstable, never-quite-in-tune voice.</td></tr>
    </table>
    <div class="guide-callout">Start with a small depth (10 to 25%). Modulation that is too deep sounds like a broken effect instead of a creature.</div>
  `));

  // 6 ─ Foley
  content.append(sec('foley', 5, 'Things to record that are not your voice', `
    <p class="guide-lede">Sound designers make monsters out of vegetables. A crunch or a squelch under the voice is what makes a creature sound physical: bones, flesh, teeth.</p>
    <table class="guide-table">
      <tr><th>Record</th><th>Sounds like</th><th>How</th></tr>
      <tr><td>Celery</td><td>Bones snapping</td><td>Twist and snap stalks close to the mic. Fresh and cold is crunchier.</td></tr>
      <tr><td>Wet sponge</td><td>Flesh, squelch</td><td>Squeeze slowly in your fist. Dip it again between takes.</td></tr>
      <tr><td>Cabbage</td><td>Heavy impacts, tearing</td><td>Hit it with your fist, tear leaves off, twist the stalk.</td></tr>
      <tr><td>Thick oatmeal</td><td>Gore, gurgling</td><td>Stir and squish with your fingers in a bowl.</td></tr>
      <tr><td>Leather</td><td>Skin stretching, creaks</td><td>Twist an old belt or a glove slowly.</td></tr>
      <tr><td>Creaking wood</td><td>Joints, a body straining</td><td>A door hinge, a chair, bending a thin stick.</td></tr>
      <tr><td>Balloon</td><td>Groans, organic squeals</td><td>Rub a wet finger along a blown-up balloon.</td></tr>
      <tr><td>Dragging rocks</td><td>Weight, a boss moving</td><td>Scrape stones together or drag one across concrete.</td></tr>
      <tr><td>Crumpled plastic</td><td>Crackle, fire, small bones</td><td>Crush a plastic bag or a bottle slowly.</td></tr>
      <tr><td>Your own breathing</td><td>Something inhaling backwards</td><td>Record slow breaths in and out, then put ${nm('reverse')} on that layer.</td></tr>
    </table>
    <h3>Using them as pinned layers with Follow</h3>
    <ol class="guide-steps">
      <li><div>Record or import the foley as a take and set its kind to <b>Foley</b> in the take menu.</div></li>
      <li><div>Add a layer and set its source to that recording instead of <b>Take</b>. It is now <b>pinned</b>: it plays under every take of this creature.</div></li>
      <li><div>Turn up <b>Follow</b>. The foley now gets louder and quieter with your voice, so the crunch happens when you growl, not on its own.</div></li>
      <li><div>Turn on <b>Loop</b> if the foley is shorter than your takes, so it lasts the whole sound.</div></li>
      <li><div>Mix it low. Foley should be felt, not noticed: usually 6 to 15 dB under the body.</div></li>
    </ol>
  `));

  // 7 ─ Recording tips
  content.append(sec('recording', 6, 'Recording tips', `
    <ul>
      <li><b>Distance.</b> About a hand’s width (10 to 20 cm) from the mic. Closer gets boomy and pops; further picks up the room.</li>
      <li><b>No clipping.</b> If the level meter hits the top, the recording is damaged and no effect can fix it. Back off or turn the input down.</li>
      <li><b>Perform quieter than you think.</b> The chain adds the size. A controlled, throaty growl makes a bigger monster than a shout, and it does not hurt your voice.</li>
      <li><b>Leave half a second of silence</b> before and after. The studio trims it automatically, but it needs the silence to find where the sound starts.</li>
      <li><b>Quiet room.</b> Turn off fans and close the door. Soft things (a closet full of clothes, a duvet) make a great vocal booth.</li>
      <li><b>One sound per take.</b> Record each growl as its own take so they can be exported separately.</li>
      <li><b>Do several.</b> Record five versions of every sound and keep the best two. Variations come from the export, but different performances come from you.</li>
      <li><b>Act it.</b> Think about what the creature is doing: lunging, hurt, smelling you. You can hear the intention.</li>
    </ul>
    <div class="guide-callout signal">Protect your voice: growls come from the chest and the back of the throat with a relaxed jaw, not from squeezing. If it scratches or hurts, stop and drink some water.</div>
  `));

  // 8 ─ Exporting
  content.append(sec('exporting', 7, 'Exporting for the game', `
    <p class="guide-lede">The export saves numbered files straight into the game’s zombie sound folder and updates the list the game reads, so new sounds play the next time the game loads.</p>
    <h3>Categories</h3>
    <table class="guide-table">
      <tr><th>Category</th><th>When the game plays it</th></tr>
      <tr><td>idle</td><td>Wandering around, not aware of you. Plays most often, so it needs the most variations.</td></tr>
      <tr><td>alert</td><td>The moment it notices you.</td></tr>
      <tr><td>chase</td><td>Running or shambling towards you.</td></tr>
      <tr><td>attack</td><td>The swing or bite.</td></tr>
      <tr><td>hurt</td><td>Taking damage.</td></tr>
      <tr><td>death</td><td>Going down.</td></tr>
      <tr><td>breath</td><td>Close-range breathing and snarls.</td></tr>
      <tr><td>spawn</td><td>Rising out of the ground or appearing.</td></tr>
    </table>
    <h3>Why mono</h3>
    <p>The game places each zombie sound in 3D space itself, so it pans and fades as the zombie moves around you. A stereo file would keep its own left and right and stop moving with the creature. Mono is also half the size.</p>
    <h3>Why dry</h3>
    <p>A zombie in a tunnel and the same zombie in an open forest should not carry the same echo. With <b>Dry export</b> on, reverb and delay are skipped so the game can add the right space for where the zombie is. Leave it off only when the reverb is part of the character (a ghost whisper that swells in).</p>
    <h3>How many variations</h3>
    <ul>
      <li><b>idle, chase, breath:</b> 6 to 10 per category. They repeat constantly; repetition is what makes game audio feel cheap.</li>
      <li><b>alert, attack, hurt:</b> 4 to 6.</li>
      <li><b>death, spawn:</b> 2 to 4. They are rare, so they can be bigger and wilder.</li>
    </ul>
    <p>The first file from every take is always your exact sound with no variation. The rest are seeded: the same settings and seed always render the same file, so nothing changes behind your back.</p>
    <h3>Formats</h3>
    <p>WAV is exactly what you hear. MP3 and OGG are much smaller and load faster; the game’s weapon sounds are MP3. They need ffmpeg installed on this computer.</p>
  `));

  // ── nav behaviour
  function go(id) {
    const target = content.querySelector('#guide-' + id);
    if (target) content.scrollTo({ top: target.offsetTop - 8, behavior: 'smooth' });
    setOn(id);
  }
  function setOn(id) { links.forEach((a, k) => a.classList.toggle('is-on', k === id)); }
  const secs = [...content.querySelectorAll('.guide-sec')];
  content.addEventListener('scroll', () => {
    const y = content.scrollTop + 60;
    let cur = secs[0]?.dataset.id;
    for (const s of secs) if (s.offsetTop <= y) cur = s.dataset.id;
    if (content.scrollTop + content.clientHeight >= content.scrollHeight - 4) cur = secs[secs.length - 1].dataset.id;
    setOn(cur);
  }, { passive: true });
  setOn(SECTIONS[0][0]);
  if (sectionId && links.has(sectionId)) requestAnimationFrame(() => { content.style.scrollBehavior = 'auto'; go(sectionId); content.style.scrollBehavior = ''; });
  m.headActions.append(h('span', { class: 'lib-hint' }, 'Esc to close'));
  return m;
}

function buildFxReference(secEl, FX, CATEGORIES) {
  const tools = secEl.querySelector('.guide-fx-tools');
  const body = secEl.querySelector('.guide-fx-body');
  const ids = Object.keys(FX || {});
  if (!ids.length) {
    body.append(h('div', { class: 'guide-callout' }, 'The effect list could not be loaded right now. Reopen the guide once the studio has finished starting.'));
    return;
  }
  const search = h('input', { class: 'lib-input', type: 'search', placeholder: `Filter ${ids.length} effects…`, spellcheck: 'false' });
  const count = h('span', { class: 'lib-hint' });
  tools.append(search, count);
  const cats = [...(CATEGORIES || []), ...new Set(ids.map((id) => FX[id].category).filter((c) => !(CATEGORIES || []).includes(c)))];

  const paramText = (def) => (def.params || []).map((p) => p.name || p.id).join(' · ');
  function render(q) {
    q = q.trim().toLowerCase();
    body.textContent = '';
    let shown = 0;
    for (const cat of cats) {
      const list = ids.filter((id) => FX[id].category === cat).filter((id) => {
        if (!q) return true;
        const d = FX[id];
        return `${d.name} ${id} ${d.blurb || ''} ${cat} ${paramText(d)}`.toLowerCase().includes(q);
      });
      if (!list.length) continue;
      shown += list.length;
      body.append(h('div', { class: 'guide-fx-cat' },
        h('h3', null, cat, h('span', { class: 'lib-num' }, String(list.length))),
        h('div', { class: 'guide-fx-list' }, list.map((id) => {
          const d = FX[id];
          return h('div', { class: 'guide-fx-item' },
            h('div', { class: 'guide-fx-name' }, d.name || id,
              d.changesTime ? h('span', { class: 'lib-chip', title: 'Changes the length or timing of the sound' }, 'changes length') : null,
              d.space ? h('span', { class: 'lib-chip signal', title: 'Skipped by Dry export' }, 'space · skipped when dry') : null),
            h('div', { class: 'guide-fx-blurb' }, d.blurb || ''),
            (d.params || []).length ? h('div', { class: 'guide-fx-params' }, paramText(d)) : null);
        }))));
    }
    count.textContent = q ? `${shown} match${shown === 1 ? '' : 'es'}` : '';
    if (!shown) body.append(h('div', { class: 'lib-empty' }, 'No effect matches that.'));
  }
  search.addEventListener('input', () => render(search.value));
  search.addEventListener('keydown', (e) => e.stopPropagation());
  render('');
}

export default openGuide;
