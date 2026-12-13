import * as THREE from "three";
import type { Biome } from "../../sim/types";
import { fowUniforms } from "./materials";
import { prng } from "./terrain-props";

/** Pollen, spindrift, snow, windblown sand and cinders. Speed is in tiles/second. */
const WEATHER = {
  temperate: { tint: 0xffed8b, density: 0.22, size: 0.22, opacity: 0.68, wind: [0.43, 0.08, 0.20] },
  tropical: { tint: 0xfffbb0, density: 0.18, size: 0.24, opacity: 0.61, wind: [0.58, -0.19, 0.24] },
  arctic: { tint: 0xf6feff, density: 1.15, size: 0.31, opacity: 0.83, wind: [0.79, -0.93, 0.31] },
  desert: { tint: 0xffde92, density: 0.48, size: 0.25, opacity: 0.49, wind: [1.68, 0.05, 0.5] },
  volcanic: { tint: 0xff9022, density: 0.54, size: 0.26, opacity: 0.94, wind: [0.46, 0.58, 0.22] }
};

/**
 * One draw call for the whole map. Scatter seeds once, then advect them in
 * the vertex shader. The moving volume wraps at its boundaries. No weather
 * behind the shroud or at strategic zoom where it would look like units.
 */
export function weather(biome: Biome, width: number, height: number): THREE.Points {
  const cfg = WEATHER[biome];
  const rnd = prng(656);
  const pos = new Float32Array(Math.ceil(width * height * cfg.density) * 3);
  for (let i = 0; i < pos.length; i++) pos[i] = rnd();
  const g = new THREE.BufferGeometry();
  g.setAttribute("position", new THREE.BufferAttribute(pos, 3));
  const mat = new THREE.PointsMaterial({
    color: cfg.tint, size: cfg.size, opacity: cfg.opacity, transparent: true,
    depthWrite: false, toneMapped: false, blending: biome === "arctic" ? THREE.NormalBlending : THREE.AdditiveBlending
  });
  mat.onBeforeCompile = (s) => {
    const { uTime, uFowSize, uFowMap, uFowOn } = fowUniforms;
    Object.assign(s.uniforms, { uTime, uFowSize, uFowMap, uFowOn, uWind: { value: new THREE.Vector3().fromArray(cfg.wind) } });
    s.vertexShader = s.vertexShader
      .replace("#include <common>", `#include <common>
        uniform vec3 uWind;
        uniform float uTime;
        uniform vec2 uFowSize;
        uniform sampler2D uFowMap;
        uniform float uFowOn;
        varying float vFade;`)
      .replace("#include <begin_vertex>", /* glsl */ `
        vec3 span = vec3( uFowSize.x - 2.0, 3.8, uFowSize.y - 2.0 );
        float clock = uTime * ( 0.7 + 0.56 * position.y );
        float phase = position.x * 287.0;
        vec3 flutter = vec3( sin( phase + clock ), cos( phase + clock * 1.63 ), cos( phase + clock ) );
        vec3 transformed = mod( position * span + uWind * clock + flutter * 0.28, span );
        float fog = texture2D( uFowMap, ( transformed.xz + 1.0 ) / uFowSize ).r * uFowOn;
        vFade = 1.0 - smoothstep( 0.05, 0.48, fog );
        vFade *= smoothstep( 0.0, 0.6, min( transformed.y, span.y - transformed.y ) );
        vFade *= 0.75 + 0.25 * flutter.y;`)
      .replace("#include <logdepthbuf_vertex>", `
        // Use projected tile size, independent of device or adaptive pixel ratio.
        vFade *= smoothstep( 6.0, 12.5, scale / -mvPosition.z );
        gl_PointSize *= 0.67 + position.z * 0.64;
        #include <logdepthbuf_vertex>`);
    s.fragmentShader = s.fragmentShader
      .replace("#include <common>", "#include <common>\nvarying float vFade;")
      .replace("#include <color_fragment>", `
        vec2 p = 2.0 * gl_PointCoord - 1.0;
        diffuseColor.a *= ( 1.0 - smoothstep( 0.04, 1.0, dot( p, p ) ) ) * vFade;`);
  };
  const motes = new THREE.Points(g, mat);
  motes.frustumCulled = false;
  motes.renderOrder = 3;
  return motes;
}
