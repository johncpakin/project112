// node --test tools/postfx.test.mjs
// Exercise the real postprocessing pass setup without a browser or GPU.
import assert from 'node:assert/strict';
import test from 'node:test';
import * as THREE from 'three';
import { EdgeDetectionMode, PredicationMode, SMAAEffect, SMAAPreset } from 'postprocessing';
import { createPostFX } from '../src/core/postfx.js';
import { QUALITY } from '../src/world/settings.js';

for (const [name, settings] of Object.entries(QUALITY)) {
  test(`${name} keeps scene depth without a postprocessing depth copy`, () => {
    const size = new THREE.Vector2(2560, 1216);
    const renderer = {
      getContext: () => ({ getContextAttributes: () => ({ alpha: false }) }),
      getSize: out => out.copy(size),
      getDrawingBufferSize: out => out.copy(size),
      setSize: (w, h) => size.set(w, h),
    };
    const { composer, smaa, setSize } = createPostFX({
      renderer, world: { settings }, scene: new THREE.Scene(), camera: new THREE.PerspectiveCamera(),
    });
    try {
      assert.equal(composer.inputBuffer.depthBuffer, true);
      assert.equal(composer.depthRenderTarget, null);
      assert.equal(composer.passes.some(p => p.needsDepthTexture), false);
      if (!settings.post.smaa) return;

      assert.equal(composer.inputBuffer.depthTexture.type, THREE.FloatType);
      assert.equal(composer.outputBuffer.depthBuffer, false);
      assert.equal(smaa.edgeDetectionMaterial.edgeDetectionMode, EdgeDetectionMode.COLOR);
      assert.equal(smaa.edgeDetectionMaterial.predicationMode, PredicationMode.DISABLED);
      const high = new SMAAEffect({ preset: SMAAPreset.HIGH });
      assert.deepEqual(smaa.weightsMaterial.defines, high.weightsMaterial.defines);
      high.dispose();

      setSize(1235, 633);
      assert.equal(smaa.edgesTexture.image.width, 1235);
      assert.equal(smaa.weightsTexture.image.height, 633);
      assert.equal(smaa.edgesTexture.format, THREE.RGFormat);
      assert.equal(smaa.weightsTexture.format, THREE.RGBAFormat);
    } finally {
      composer.dispose();
    }
  });
}
