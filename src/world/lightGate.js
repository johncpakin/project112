// Skip direct light that cannot contribute to a fragment. Test the uniform color
// first so a disabled pooled lamp costs no attenuation or cone math. When lit,
// skip shadow filtering and the BRDF outside its range/cone and on faces lit
// from behind. Three's Lambert, Phong and standard shaders all multiply direct
// irradiance by max(dot(N,L), 0). Clearcoat has its own normal, and toon uses
// a ramp, so they keep the original facing behavior.
//
// The color branch is uniform (safe for spot maps). Shadow maps have no mip
// levels, so as in three's stock shader, visibility can vary per fragment.
// Patched by exact string replacement on the three 0.187 chunk; if the source ever changes (three
// upgrade) the patch is skipped with a warning and the stock chunk is left untouched.
import * as THREE from 'three';

let installed = false;

const RE = 'RE_Direct( directLight, geometryPosition, geometryNormal, geometryViewDir, geometryClearcoatNormal, material, reflectedLight );';

const POINT_FROM = `		getPointLightInfo( pointLight, geometryPosition, directLight );

		#if defined( USE_SHADOWMAP ) && ( UNROLLED_LOOP_INDEX < NUM_POINT_LIGHT_SHADOWS ) && ( defined( SHADOWMAP_TYPE_PCF ) || defined( SHADOWMAP_TYPE_BASIC ) )
		pointLightShadow = pointLightShadows[ i ];
		directLight.color *= ( directLight.visible && receiveShadow ) ? getPointShadow( pointShadowMap[ i ], pointLightShadow.shadowMapSize, pointLightShadow.shadowIntensity, pointLightShadow.shadowBias, pointLightShadow.shadowRadius, vPointShadowCoord[ i ], pointLightShadow.shadowCameraNear, pointLightShadow.shadowCameraFar ) : 1.0;
		#endif

		${RE}`;

const SPOT_FROM = `		#undef SPOT_LIGHT_MAP_INDEX

		#if defined( USE_SHADOWMAP ) && ( UNROLLED_LOOP_INDEX < NUM_SPOT_LIGHT_SHADOWS )
		spotLightShadow = spotLightShadows[ i ];
		directLight.color *= ( directLight.visible && receiveShadow ) ? getShadow( spotShadowMap[ i ], spotLightShadow.shadowMapSize, spotLightShadow.shadowIntensity, spotLightShadow.shadowBias, spotLightShadow.shadowRadius, vSpotLightCoord[ i ] ) : 1.0;
		#endif

		${RE}`;

const DIR_FROM = `		getDirectionalLightInfo( directionalLight, directLight );

		#if defined( USE_SHADOWMAP ) && ( UNROLLED_LOOP_INDEX < NUM_DIR_LIGHT_SHADOWS )
		directionalLightShadow = directionalLightShadows[ i ];
		directLight.color *= ( directLight.visible && receiveShadow ) ? getShadow( directionalShadowMap[ i ], directionalLightShadow.shadowMapSize, directionalLightShadow.shadowIntensity, directionalLightShadow.shadowBias, directionalLightShadow.shadowRadius, vDirectionalShadowCoord[ i ] ) : 1.0;
		#endif

		${RE}`;

/** Exact token match, tolerant of whitespace / blank-line differences (three's build strips blank lines). */
function flex(str) {
  return new RegExp(str.trim().split(/\s+/).map((t) => t.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('\\s*'), 'g');
}

const facing = `
#if ( defined( STANDARD ) || defined( LAMBERT ) || defined( PHONG ) ) && ! defined( USE_CLEARCOAT )
  directLight.visible = directLight.visible && dot( geometryNormal, directLight.direction ) > 0.0;
#endif
`;

export function installLightGate() {
  if (installed) return;
  installed = true;
  let src = THREE.ShaderChunk.lights_fragment_begin;
  for (const [light, block] of [
    ['pointLight', POINT_FROM],
    ['spotLight', SPOT_FROM],
    ['directionalLight', DIR_FROM],
  ]) {
    const assignment = flex(`${light} = ${light}s[ i ];`);
    const tail = flex(block);
    if (src.match(assignment)?.length !== 1 || src.match(tail)?.length !== 1) {
      console.warn(`[world/lightGate] three's ${light} shader changed, using stock lighting.`);
      return;
    }
    // Keep the loops intact for three's unroller. The spot map lookup sits
    // between the assignment and the tail (which begins at #undef).
    src = src.replace(assignment, (m) => `${m}\n\t\tif ( ${light}.color != vec3( 0.0 ) ) {`);
    const firstLine = flex(block.split('\n')[0]);
    src = src.replace(tail, (m) =>
      m.replace(firstLine, (line) => `${line}\n${facing}\n\t\tif ( directLight.visible ) {`) + '\n\t\t}\n\t\t}');
  }
  THREE.ShaderChunk.lights_fragment_begin = src;
}
