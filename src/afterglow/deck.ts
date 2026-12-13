import * as THREE from "three";
import { cloudTexture } from "../game/three/textures";
import { hash32 } from "../sim/rand";
import { ARENA_RADIUS } from "./sim";

const TAU = Math.PI * 2;
const R = ARENA_RADIUS;

/** Paint one worn flight deck. Geometry and simulation share the outer radius. */
function paintDeck(): THREE.CanvasTexture {
  const canvas = document.createElement("canvas");
  const size = canvas.height = canvas.width = 2048;
  const g = canvas.getContext("2d")!;
  const random = THREE.MathUtils.seededRandom;
  random(951);
  g.translate(1024, 1024);
  const band = (r: number, width: number, color: string, start = 0, end = TAU) => {
    g.beginPath();
    g.arc(0, 0, r, start, end);
    g.lineWidth = width;
    g.strokeStyle = color;
    g.stroke();
  };

  // Recessed panels. The bevel and bolt heads catch light on the north-west side.
  g.fillStyle = "#101722";
  g.fillRect(-1024, -1024, size, size);
  for (let i = -8; i < 8; i++) {
    for (let j = -8; j < 8; j++) {
      g.save();
      g.translate(i * 128, j * 128);
      g.beginPath();
      g.moveTo(9, 1);
      for (const [x, y] of [[126,1],[126,118],[118,126],[1,126],[1,9]] as const) g.lineTo(x, y);
      g.closePath();
      const v = Math.floor(45 + 12 * random());
      g.fillStyle = `rgb(${v},${v+12},${v+28})`;
      g.fill();
      g.strokeStyle = "#8baacc4d";
      g.lineWidth = 1.5;
      g.stroke();
      g.fillStyle = "#141d2f";
      for (const x of [12, 116]) for (const y of [12, 116]) g.fillRect(x - 2, y - 2, 4, 4);
      if (random() < 0.24) {
        for (let n = 0; n < 6; n++) g.fillRect(42 + 8 * n, 98, 5, 16);
      }
      g.restore();
    }
  }
  band(1010, 28, "#10151c");
  band(955, 78, "#192636");
  band(945, 45, "#101826");
  band(892, 6, "#efab41");
  band(878, 2, "#ffc976");
  band(585, 16, "#9ab2c642");
  band(560, 2, "#89a8b567");
  band(298, 50, "#172233");
  band(313, 5, "#6d8fab");
  band(269, 3, "#668093");
  band(241, 9, "#ebb5679e");
  g.textAlign = "center";
  g.font = "900 278px sans-serif";
  g.fillStyle = "#b8d5ee45";
  g.fillText("07", 0, 98);
  for (let i = 0; i < 96; i++) {
    g.save();
    g.rotate(i * TAU / 96);
    const major = i % 12 === 0;
    band(952, 59, i % 4 === 0 ? "#344866" : "#2b3644", -.028, .028);
    band(1009, 8, i % 4 === 0 ? "#90eeff" : "#4e7386", -.025, .025);
    g.fillStyle = "#a7cfeaad";
    g.fillRect(-2, -607, 4, major ? 38 : 9);
    g.fillRect(-2, -308, 4, major ? 26 : 12);
    g.fillStyle = "#dd9c49";
    g.fillRect(-3, -871, 6, 13);
    if (major) {
      g.fillStyle = "#d3e6fc7d";
      g.font = "bold 34px monospace";
      g.fillText("0" + (1 + i / 12), 0, -808);
      for (const sign of [-1, 1]) {
        g.fillRect(sign * 55 - 2, -852, 4, 525);
        g.fillRect(sign * 55 - 6, -566, 12, 62);
      }
      for (let k = 0; k < 3; k++) {
        g.beginPath();
        g.moveTo(-37, -695 + k * 30);
        g.lineTo(0, -712 + k * 30);
        g.lineTo(37, -695 + k * 30);
        g.lineWidth = 14;
        g.strokeStyle = "#f3bc65aa";
        g.stroke();
      }
    }
    if (i % 4 === 0) {
      g.transform(1, 0, -.42, 1, -400, 0);
      g.fillStyle = "#efb64b";
      for (let k = -2; k <= 2; k++) g.fillRect(k * 10 - 2, -967, 6, 32);
    }
    g.restore();
  }

  // Irregular oil stains, scratches and grit, baked once instead of a fragment noise pass.
  for (let i = 0; i < 700; i++) {
    const x = random() * size - 1024;
    const y = random() * size - 1024;
    const r = 7 + random() * 135;
    const grad = g.createRadialGradient(x,y,0,x,y,r);
    grad.addColorStop(0, random() < .7 ? "#090f2155" : "#9bc0eb22");
    grad.addColorStop(1, "#18213000");
    g.fillStyle = grad;
    g.fillRect(x-r, y-r, 2*r, 2*r);
  }
  const pixels = g.getImageData(0, 0, size, size);
  const data = pixels.data;
  for (let i = 0; i < data.length; i += 4) {
    const noise = random() * 25 - 12;
    for (let c = 0; c < 3; c++) data[i+c] = data[i+c]! + noise;
  }
  g.putImageData(pixels, 0, 0);
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 2;
  return tex;
}

/** Heat flowing beneath the deck, dark basalt stacks and a ring of runway lamps. */
export function buildDeck(scene: THREE.Scene): (t: number) => void {
  const floor = new THREE.Mesh(new THREE.CircleGeometry(R, 160), new THREE.MeshStandardMaterial({
    map: paintDeck(), roughness: .76, metalness: .12
  }));
  floor.rotation.x = -Math.PI / 2;
  floor.receiveShadow = true;
  scene.add(floor);
  const support = new THREE.Mesh(new THREE.CylinderGeometry(R, R - 1, 3, 96), new THREE.MeshStandardMaterial({color: 0x252e42}));
  support.position.y = -1.52;
  scene.add(support);

  const time = { value: 0 };
  const ocean = new THREE.Mesh(new THREE.PlaneGeometry(120, 120), new THREE.ShaderMaterial({
    uniforms: { clouds: {value: cloudTexture()}, time, radius: {value: R} },
    vertexShader: `
      varying vec2 p;
      void main(){
        p = position.xy;
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.);
      }`,
    fragmentShader: `
      uniform sampler2D clouds;
      uniform float time, radius;
      varying vec2 p;
      void main(){
        vec2 q = p*.064;
        vec2 flow = vec2(time*.016, -time*.01);
        float r = length(p);
        float a = texture2D(clouds, q + flow).r;
        float b = texture2D(clouds, q*1.9 - flow + a*.25).r;
        float c = texture2D(clouds, q*6. + b*.3).r;
        float cracks = abs(.4-a*.53-b*.42-c*.14);
        vec3 col = mix(vec3(.115,.075,.14),vec3(.65,.13,.085), smoothstep(0.,.3,a+b*.2));
        col += vec3(.6,.29,.06) * (1.-smoothstep(.01,.12,cracks));
        col += vec3(.63,.53,.18) * (1.-smoothstep(.0,.016,cracks));
        col *= .4+.57*smoothstep(radius-1.,radius+2.,r);
        gl_FragColor=vec4(mix(col,vec3(.13,.09,.16),smoothstep(radius+3.,radius+21.,r)),1.);
      }`
  }));
  ocean.rotation.x = -Math.PI/2;
  ocean.position.y = -2.2;
  scene.add(ocean);

  const rocks = new THREE.InstancedMesh(
    new THREE.CylinderGeometry(.7, 1, 1, 6), new THREE.MeshStandardMaterial({ flatShading: true, color: 0x251f32 }), 370
  );
  const obj = new THREE.Object3D();
  for (let i = 0; i < rocks.count; i++) {
    const rand = (salt: number) => hash32(i, salt) / 4294967296;
    const a = rand(1) * TAU, r = R + 2.6 + rand(2) * 14;
    const height = .15 + rand(3) ** 3 * 3.5;
    obj.position.set(Math.cos(a)*r, height/2 - 2.4, Math.sin(a)*r);
    obj.scale.set(.22 + rand(4)*1.5, height, .3+rand(5));
    obj.rotation.set(.2 * rand(6), a, .33 * rand(7));
    obj.updateMatrix();
    rocks.setMatrixAt(i, obj.matrix);
  }
  scene.add(rocks);

  const rim = new THREE.InstancedMesh(new THREE.BoxGeometry(), new THREE.MeshStandardMaterial({ color: 0x41516b }), 96);
  const lights = new THREE.InstancedMesh(new THREE.BoxGeometry(), new THREE.MeshBasicMaterial({ color: 0xffb547 }), 96);
  for (let i = 0; i < rim.count; i++) {
    const a = i * TAU / rim.count;
    obj.position.set(R * Math.sin(a), -.46, R * Math.cos(a));
    obj.rotation.set(0,a,0);
    obj.scale.set(1.13, 1.1, .43);
    obj.updateMatrix();
    rim.setMatrixAt(i, obj.matrix);
    obj.position.y = .11;
    obj.scale.set(.74, .05, .12);
    obj.updateMatrix();
    lights.setMatrixAt(i, obj.matrix);
  }
  scene.add(rim, lights);
  return t => { time.value = t; };
}
