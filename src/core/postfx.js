// Post FX chain (pmndrs/postprocessing). Contract: createPostFX(ctx) -> { render(dt), setSize(w, h) }.
//   RenderPass (HalfFloat, linear HDR)
//   -> EffectPass[ Bloom, ToneMapping (AgX — the ONLY tone map; renderer.toneMapping is NoToneMapping),
//                  Grade (teal/blue night grade), Vignette ]
//   -> EffectPass[ SMAA, Grain ]   (AA runs on tone-mapped values; grain after AA so it isn't smeared)
// Exposure = renderer.toneMappingExposure. Toggle pieces via world.settings.post or the returned object.
import * as THREE from 'three';
import {
  EffectComposer, RenderPass, EffectPass, Effect, EffectAttribute, BlendFunction,
  EdgeDetectionMode, PredicationMode,
  BloomEffect, ToneMappingEffect, ToneMappingMode, VignetteEffect, SMAAEffect, SMAAPreset,
} from 'postprocessing';

const gradeFrag = /* glsl */`
uniform vec3 uShadowTint;
uniform vec3 uHighlightTint;
uniform float uSaturation;
uniform float uContrast;
uniform float uLift;
void mainImage(const in vec4 inputColor, const in vec2 uv, out vec4 outputColor) {
  vec3 c = inputColor.rgb;
  float l = dot(c, vec3(0.2126, 0.7152, 0.0722));
  c = mix(vec3(l), c, uSaturation);
  // split-tone: cold teal in the shadows, faint cool-white in the highlights
  float sh = 1.0 - smoothstep(0.0, 0.35, l);
  float hi = smoothstep(0.35, 1.0, l);
  c *= mix(vec3(1.0), uShadowTint, sh);
  c *= mix(vec3(1.0), uHighlightTint, hi);
  // gentle contrast around mid-grey + lifted blacks (moonlit, never pure 0)
  c = (c - 0.18) * uContrast + 0.18;
  c = max(c, 0.0) + uLift * vec3(0.55, 0.75, 1.0) * (1.0 - l);
  outputColor = vec4(c, inputColor.a);
}`;

class GradeEffect extends Effect {
  constructor({ shadowTint = [0.82, 0.98, 1.12], highlightTint = [0.96, 1.0, 1.04], saturation = 0.78, contrast = 1.06, lift = 0.004 } = {}) {
    super('GradeEffect', gradeFrag, {
      blendFunction: BlendFunction.SRC,
      uniforms: new Map([
        ['uShadowTint', new THREE.Uniform(new THREE.Vector3(...shadowTint))],
        ['uHighlightTint', new THREE.Uniform(new THREE.Vector3(...highlightTint))],
        ['uSaturation', new THREE.Uniform(saturation)],
        ['uContrast', new THREE.Uniform(contrast)],
        ['uLift', new THREE.Uniform(lift)],
      ]),
    });
  }
}

const grainFrag = /* glsl */`
uniform float uAmount;
uniform float uSeed;
float gHash(vec2 p) { vec3 p3 = fract(vec3(p.xyx) * 0.1031); p3 += dot(p3, p3.yzx + 33.33); return fract((p3.x + p3.y) * p3.z); }
void mainImage(const in vec4 inputColor, const in vec2 uv, out vec4 outputColor) {
  vec2 px = uv * resolution;
  float n = gHash(px + uSeed * 113.7) + gHash(px * 1.37 - uSeed * 71.3) - 1.0; // triangular, zero-mean
  float l = dot(inputColor.rgb, vec3(0.2126, 0.7152, 0.0722));
  float amt = uAmount * (0.35 + 0.65 * sqrt(clamp(l * 4.0, 0.0, 1.0)));
  outputColor = vec4(max(inputColor.rgb + n * amt, 0.0), inputColor.a);
}`;

class GrainEffect extends Effect {
  constructor({ amount = 0.012 } = {}) {
    super('GrainEffect', grainFrag, {
      blendFunction: BlendFunction.SRC,
      uniforms: new Map([['uAmount', new THREE.Uniform(amount)], ['uSeed', new THREE.Uniform(0)]]),
    });
  }
  update(_renderer, _input, dt) {
    this.uniforms.get('uSeed').value = (this.uniforms.get('uSeed').value + 0.6180339 + (dt || 0)) % 97;
  }
}

// postprocessing requests a copied depth texture even for color-only SMAA. Its
// edge shader reads depth only in DEPTH mode or with depth predication. Declare
// our actual inputs so the composer skips the full-size depth blit every frame.
class ColorSMAA extends SMAAEffect {
  constructor() {
    super({
      preset: SMAAPreset.HIGH,
      edgeDetectionMode: EdgeDetectionMode.COLOR,
      predicationMode: PredicationMode.DISABLED,
    });
    this.setAttributes(this.getAttributes() & ~EffectAttribute.DEPTH);
    // Only the horizontal + vertical edge bits feed the RGBA weights pass.
    this.edgesTexture.format = THREE.RGFormat;
    this.edgeDetectionMaterial.edgeDetectionThreshold = 0.04;
  }
}

export function createPostFX(ctx) {
  const { renderer, scene, camera } = ctx;
  const post = ctx.world?.settings?.post ?? { bloom: true, smaa: true, grain: true, vignette: true, grade: true };

  const composer = new EffectComposer(renderer, { frameBufferType: THREE.HalfFloatType, multisampling: 0 });
  composer.addPass(new RenderPass(scene, camera));

  const bloom = new BloomEffect({
    mipmapBlur: true, luminanceThreshold: 0.85, luminanceSmoothing: 0.25, intensity: 0.9, radius: 0.75,
  });
  const toneMapping = new ToneMappingEffect({ mode: ToneMappingMode.AGX });
  const grade = new GradeEffect();
  const vignette = new VignetteEffect({ offset: 0.32, darkness: 0.62 });
  const smaa = new ColorSMAA();
  const grain = new GrainEffect();

  const main = [];
  if (post.bloom) main.push(bloom);
  main.push(toneMapping);
  if (post.grade) main.push(grade);
  if (post.vignette) main.push(vignette);
  const tail = [];
  if (post.smaa) tail.push(smaa);
  if (post.grain) tail.push(grain);
  if (tail.length && !post.smaa) { main.push(...tail); tail.length = 0; }

  composer.addPass(new EffectPass(camera, ...main));
  if (tail.length) composer.addPass(new EffectPass(camera, ...tail));

  // Only the scene pass tests depth. Keep the same 32-bit precision as the
  // composer's depth-texture path, but don't allocate depth for the color pass.
  if (post.smaa && !composer.inputBuffer.depthTexture) {
    const { inputBuffer, outputBuffer } = composer;
    inputBuffer.depthTexture = new THREE.DepthTexture(inputBuffer.width, inputBuffer.height, THREE.FloatType);
    outputBuffer.depthBuffer = false;
  }

  const size = new THREE.Vector2();
  renderer.getSize(size);
  composer.setSize(size.x, size.y);

  return {
    composer, bloom, toneMapping, grade, vignette, smaa, grain,
    render(dt) { composer.render(dt); },
    setSize(w, h) { composer.setSize(w, h); },
  };
}
