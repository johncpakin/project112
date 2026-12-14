// Each material slot can have its own glTF variants. Shape keys are shared
// across skin, clothing and teeth so the jaw, teeth and injuries move together.
const variants = 'KHR_materials_variants';
const slots = { skin: 'Body', eyes: 'Eyes', injury: 'Head' };
export const slug = (label) => label.toLowerCase().replaceAll(' ', '-');

export function optionsFor(doc) {
  const mesh = doc.meshes[0];
  const { builds, mouths, targetNames } = mesh.extras;
  const options = { build: builds, mouth: mouths };
  const groups = [];
  for (const [key, part] of Object.entries(slots)) {
    const primitive = mesh.primitives.find((p) => p.extras.part === part);
    const mappings = primitive.extensions[variants].mappings;
    options[key] = mappings.map((m) => doc.extensions[variants].variants[m.variants[0]].name);
    groups.push({ key, part, primitive, indices: mappings.map((m) => m.material) });
  }
  function weights(choice) {
    const shapes = ['build', 'mouth', 'injury'].map((key) => options[key][choice[key]]);
    return targetNames.map((name) => Number(shapes.includes(name)));
  }
  return { mesh, options, groups, weights };
}

export function hollowChoice(options, query) {
  const choice = {};
  for (const [key, items] of Object.entries(options)) {
    choice[key] = Math.max(0, items.findIndex((label) => slug(label) === query.get(key)));
  }
  return choice;
}
