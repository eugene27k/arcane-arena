import * as THREE from 'three';
import { DETAIL_SLOPE, getDetail, getSurface } from './surfaces.js';
import { bindWorldLight, worldLightKey } from '../world/lightVolume.js';

// Materials for whatever moves through the hall: one that a sculpted body wears
// from horn to hoof, and dressings that give a plain standard material the
// surface detail and the rim it needs to read as an object in a dark room.

/**
 * The one material a sculpted body needs (see sculpt.js). Hide, horn, cloth and
 * iron differ by vertex rather than by material, so a whole demon is one draw.
 *
 *   detail  'hide' | 'cloth'; scale = tiles per metre, depth = relief in metres
 *   glow    what burns in the cracks of anything given `heat`
 *   rim     a trace of light of its own along the edges, over what it catches
 *   lamps   up to four colours for the pieces that emit: eyes, throat, hands
 *
 * What changes while it lives is in `mat.fx`, a set of uniforms owned by this
 * one body: heat (how hot the cracks run), flash (it was just hit), frost and
 * gone (0 whole … 1 burnt away to nothing).
 */
export function createBodyMaterial({ detail = 'hide', scale = 1.5, depth = 0.008, glow = 0xff5a1e, rim = 0x000000, lamps = [] }) {
  const lamp = Array.from({ length: 4 }, (_, i) => new THREE.Color(lamps[i] ?? 0));
  const fx = { heat: { value: 1 }, flash: { value: 0 }, frost: { value: 0 }, gone: { value: 0 }, lamp: { value: lamp } };
  const own = {
    uDetail: { value: getDetail(detail) },
    // tiles per metre, slope, and how much the edges catch: wool has a nap, hide does not
    uDetailK: { value: new THREE.Vector3(scale, depth * scale * DETAIL_SLOPE * 2, detail === 'cloth' ? 0.075 : 0.022) },
    uGlow: { value: new THREE.Color(glow) },
    uRim: { value: new THREE.Color(rim) },
    uHeat: fx.heat, uFlash: fx.flash, uFrost: fx.frost, uGone: fx.gone, uLamp: fx.lamp,
  };
  const mat = new THREE.MeshStandardMaterial({ vertexColors: true });
  mat.onBeforeCompile = (shader) => {
    bindWorldLight(shader);
    Object.assign(shader.uniforms, own);
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', `#include <common>
        attribute vec4 aSkin;
        varying vec3 vRest, vRestN; varying vec4 vSkin;`)
      .replace('#include <begin_vertex>', `#include <begin_vertex>
        vRest = position; vRestN = normal; vSkin = aSkin;`);
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', `#include <common>
        uniform sampler2D uDetail; uniform vec3 uDetailK;
        uniform vec3 uGlow, uRim, uLamp[ 4 ];
        uniform float uHeat, uFlash, uFrost, uGone;
        varying vec3 vRest, vRestN; varying vec4 vSkin;`)
      .replace('#include <color_fragment>', `#include <color_fragment>
        // the same hide wrapped on from three sides, by where the point sits on
        // the body at rest: it stays put when the limb bends
        vec3 bw = abs( vRestN ); bw *= bw * bw; bw /= bw.x + bw.y + bw.z + 1e-4;
        vec3 bq = vRest * uDetailK.x;
        vec4 bx = texture2D( uDetail, bq.zy ), by = texture2D( uDetail, bq.xz ), bz = texture2D( uDetail, bq.xy );
        vec4 bd = bx * bw.x + by * bw.y + bz * bw.z;
        float bsoft = 1.0 - vSkin.w * 0.8;
        vec3 bslope = ( vec3( 0.0, bx.g - 0.5, bx.r - 0.5 ) * bw.x + vec3( by.r - 0.5, 0.0, by.g - 0.5 ) * bw.y
          + vec3( bz.rg - 0.5, 0.0 ) * bw.z ) * uDetailK.y * bsoft;
        diffuseColor.rgb *= mix( 1.0, 0.40 + bd.a * 1.1, bsoft );
        float bice = uFrost * smoothstep( 0.30, 0.62, bd.a + vRestN.y * 0.22 );
        diffuseColor.rgb = mix( diffuseColor.rgb, vec3( 0.42, 0.62, 0.86 ), bice * 0.85 );
        float bburn = 0.0;
        if ( uGone > 0.0 ) {
          float n = texture2D( uDetail, bq.xy * 0.33 + bq.z * 0.27 ).a * 0.75 + bd.a * 0.25 - uGone * 0.92;
          if ( n < 0.04 ) discard;
          bburn = smoothstep( 0.17, 0.04, n );
          diffuseColor.rgb *= 1.0 - bburn * 0.9;
        }`)
      .replace('#include <roughnessmap_fragment>', 'float roughnessFactor = clamp( mix( vSkin.z + ( 0.5 - bd.a ) * 0.45 * bsoft, 0.22, bice ), 0.08, 1.0 );')
      .replace('#include <metalnessmap_fragment>', 'float metalnessFactor = vSkin.w;')
      .replace('#include <normal_fragment_maps>', `{
          vec3 sx = dFdx( - vViewPosition ), sy = dFdy( - vViewPosition );
          vec3 r1 = cross( sy, normal ), r2 = cross( normal, sx );
          float det = dot( sx, r1 );
          vec3 g = sign( det ) * ( dot( bslope, dFdx( vRest ) ) * r1 + dot( bslope, dFdy( vRest ) ) * r2 );
          normal = normalize( abs( det ) * normal - g );
        }`)
      .replace('#include <emissivemap_fragment>', `
        float bheat = vSkin.x * uHeat * ( 1.0 - uFrost * 0.8 );
        // past its own heat the whole hide begins to glow, not just the splits in it
        float bover = max( bheat - 0.9, 0.0 );
        totalEmissiveRadiance = uGlow * ( bheat * bd.b * ( 2.0 + 7.0 * bd.b ) + bover * bover * 0.16 * ( 1.3 - bd.a ) )
          + uLamp[ int( vSkin.y ) ] * fract( vSkin.y )
          + vec3( 9.0, 2.3, 0.35 ) * bburn * bburn;`)
      .replace('#include <lights_fragment_maps>', `
        if ( vSkin.w > 0.01 ) {
          // the field a mirror looks up here is too smooth to read as metal, so
          // it gets a horizon: floor below, bright walls, dark vault above
          float bh = inverseTransformDirection( reflect( - geometryViewDir, normal ), viewMatrix ).y;
          radiance *= mix( 1.0, 0.12 + 3.2 * smoothstep( -0.30, 0.05, bh ) * ( 1.0 - 0.8 * smoothstep( 0.20, 0.62, bh ) ), vSkin.w );
        }
        #include <lights_fragment_maps>`)
      .replace('#include <opaque_fragment>', `
        // the edge catches whatever light there is, which is what separates a
        // dark body from a dark hall without outlining it
        float bedge = 1.0 - saturate( dot( normal, geometryViewDir ) );
        outgoingLight += bedge * bedge * bedge * ( irradiance * ( uDetailK.z + diffuseColor.rgb * 0.5 ) + uRim )
          + uFlash * ( 0.16 + bedge * bedge * 1.5 ) * vec3( 1.0, 0.86, 0.72 );
        #include <opaque_fragment>`);
  };
  mat.customProgramCacheKey = () => `${worldLightKey()}|body`;
  mat.fx = fx;
  return mat;
}

// Fresnel rim, injected into the standard material. In a hall lit by scattered
// torches, a grazing-angle rim is the only thing that separates a demon from
// the wall behind it — without it, silhouettes disappear at range.
export function applyRimLight(mat, { color = 0x8a6aff, power = 2.6, strength = 0.5 } = {}) {
  const rimColor = new THREE.Color(color);
  mat.userData.rim = { color: rimColor, power, strength };
  mat.onBeforeCompile = (shader) => {
    bindWorldLight(shader);
    shader.uniforms.uRimColor = { value: rimColor };
    shader.uniforms.uRimPower = { value: power };
    shader.uniforms.uRimStrength = { value: strength };
    mat.userData.rimUniforms = shader.uniforms;
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', `#include <common>
        uniform vec3 uRimColor;
        uniform float uRimPower;
        uniform float uRimStrength;`)
      .replace('#include <dithering_fragment>', `
        {
          // vViewPosition points from the fragment toward the eye, and normal
          // is the normal-mapped view-space normal, so the rim picks up detail
          vec3 rimV = normalize(vViewPosition);
          float rimF = 1.0 - saturate(dot(normalize(normal), rimV));
          gl_FragColor.rgb += uRimColor * pow(rimF, uRimPower) * uRimStrength;
        }
        #include <dithering_fragment>`);
  };
  // Colour, power and strength are uniforms, so every rim shares one program;
  // only what is compiled in belongs in the key.
  mat.customProgramCacheKey = () => `${worldLightKey()}|rim`;
  mat.needsUpdate = true;
  return mat;
}

// Live control over an already-compiled rim (used for hit flashes and the
// chilled/frozen tint on demons).
export function setRim(mat, { color, strength } = {}) {
  const u = mat.userData.rimUniforms;
  if (!u) return;
  if (color !== undefined) u.uRimColor.value.setHex(color);
  if (strength !== undefined) u.uRimStrength.value = strength;
}

// A clone per material would be a fresh GPU upload of the same pixels every
// time — and one that nothing ever disposes, since Material.dispose() does not
// touch its maps. Clones are keyed by source and tile count instead, so every
// demon in a wave shares one texture object.
const tileCache = new Map();

function tiled(tex, repeat) {
  if (!tex) return null;
  const key = `${tex.uuid}:${repeat}`;
  let t = tileCache.get(key);
  if (!t) {
    t = tex.clone();
    t.needsUpdate = true;
    t.wrapS = t.wrapT = THREE.RepeatWrapping;
    t.repeat.set(repeat, repeat);
    tileCache.set(key, t);
  }
  return t;
}

/**
 * Woven wool: normal + roughness only, so the model's authored colours are
 * untouched and only the surface gains structure.
 */
export function dressCloth(mat, { repeat = 3, normalScale = 0.85, size = 256 } = {}) {
  const s = getSurface('cloth', size, 77);
  mat.normalMap = tiled(s.normalMap, repeat);
  mat.normalScale = new THREE.Vector2(normalScale, normalScale);
  mat.roughnessMap = tiled(s.roughnessMap, repeat);
  mat.needsUpdate = true;
  return mat;
}
