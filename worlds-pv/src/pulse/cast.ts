import * as T from 'three';
import {createFamilyRig} from '../../../packages/voxkit/src/families';

import {blue, red, start, smooth, Frame, PI, ids} from './cut';
import {alloy, flat, group, mesh, stroke, vec} from './light';

// Keep the game's vertex colours and occlusion. A soft key and two rim lights
// let faces read against both the blue and the red halves of the stage.
function stageLight(c: string) {
  return new T.ShaderMaterial({
    vertexColors: true,
    uniforms: {rim: {value: new T.Color(c).convertLinearToSRGB()}, flash: {value: 0}},
    vertexShader: `
 varying vec3 N,pigment,p;
 void main(){
 vec4 v=modelViewMatrix*vec4(position,1.);
 N=normalize(normalMatrix*normal);
 pigment=color.rgb;
 p=v.xyz;gl_Position=projectionMatrix*v;
 }`,
    fragmentShader: `
 uniform vec3 rim;
 uniform float flash;
 varying vec3 N,pigment,p;
 void main(){
 vec3 n=normalize(N), eye=normalize(-p);
 vec3 key=normalize(vec3(-.48,.78,.74));
 vec3 col=pow(pigment,vec3(.56));
 float l=.52+.5*max(0.,dot(n,key))+.14*max(0.,n.z);
 float edge=pow(1.-max(0.,dot(eye,n)),3.);
 vec3 c=col*l+rim*edge*(.13+.24*flash)+vec3(.16,.10,.054)*max(0.,n.y);
 c+=rim*(.075+.03*flash)*max(0.,n.x);
 gl_FragColor=vec4(c*.986,.06);
 }`,
  });
}

export type Cast = ReturnType<typeof company>;
export function company() {
  const shell = alloy('#283351', 0.42),
    trim = alloy('#b09250');
  const lights = [flat(blue), flat(red)];
  const faces = [stageLight(blue), stageLight(red)];
  const actors = ids.map((id, index) => {
    const side = index < 5 ? 0 : 1;
    const rig = createFamilyRig(id, {showBaseRing: false, side: side ? 'red' : 'blue'});
    rig.root.traverse((node) => {
      if ((node as T.Mesh).isMesh) (node as T.Mesh).material = faces[side];
    });
    const phones = group(rig.head);
    for (const sign of [-1, 1]) {
      const pad = group(phones);
      pad.position.set(0.327 * sign, 0.166, 0.069);
      pad.rotation.z = (-sign * PI) / 2;
      for (const [j, r] of [0.12, 0.115, 0.088, 0.074].entries()) {
        const o = mesh(
          pad,
          new T.CylinderGeometry(r, r, j === 0 ? 0.085 : 0.017, 10),
          [shell, trim, lights[side], shell][j],
          0,
          j === 0 ? 0 : 0.039 + j * 0.013,
          0,
        );
      }
    }
    const d = index < 5 ? -1 : 1;
    const cable = [
      vec(0.381 * d, 0.131, 0.121),
      vec(0.327 * d, 0.076, 0.274),
      vec(0.176 * d, 0.056, 0.304),
      vec(0.113 * d, 0.048, 0.307),
    ];
    stroke(phones, cable, 0.009, shell);
    const mic = mesh(phones, new T.BoxGeometry(0.078, 0.029, 0.033), shell, 0.11 * d, 0.048, 0.307);
    mic.rotation.z = d * 0.12;
    mesh(phones, new T.BoxGeometry(0.011, 0.029, 0.034), lights[side], 0.101 * d, 0.048, 0.307);
    return {rig, phones, side};
  });
  function reset(x: Frame) {
    for (const a of actors) a.rig.root.visible = false;
    for (const m of faces) m.uniforms.flash.value = x.hit;
  }
  function put(
    index: number,
    parent: T.Object3D,
    x: Frame,
    shot: 'gate' | 'standoff' | 'reaction' | 'field',
    move = 0,
    yaw = 0,
    clock = x.t,
  ) {
    const {rig: r, phones, side} = actors[index],
      dir = side ? -1 : 1;
    if (r.root.parent !== parent) parent.add(r.root);
    r.root.visible = true;
    phones.visible = shot !== 'field';
    r.resetPose();
    const t = clock,
      phase = t * 2.21 + 1.7 * index;
    const field = shot === 'field',
      duel = shot === 'standoff',
      solo = shot === 'reaction';
    const run = move * Math.sin(t * 14 + index * 1.8);
    const hit = field && ['ambush', 'home', 'contact'].includes(x.name);
    const punch = hit ? Math.pow(Math.max(0, Math.sin(9.94 * t + index * 1.08)), 3) : 0;
    r.update(t, hit ? 'cast' : 'move', {stride: run * 0.49, windup: punch * 0.54, strike: punch * 0.76});
    const shift = duel ? 1 - start((x.s - 0.15) / 0.87) : 0;
    r.root.rotation.set(0, yaw + dir * shift * 0.4, 0);
    r.body.rotation.x += 0.095 * move + 0.025 * Math.sin(phase);
    r.body.rotation.y += 0.115 * run + 0.078 * Math.sin(phase);
    r.head.rotation.x += 0.048 * Math.sin(phase + 0.74) + 0.14 * shift + (field ? -0.29 : 0);
    r.head.rotation.y += 0.118 * Math.sin(phase + 0.4) - 0.07 * run;
    r.head.rotation.z += 0.053 * Math.cos(phase * 0.68) + 0.037 * run;
    r.hairBack.rotation.x += 0.18 * move;
    r.tailL.rotation.z += 0.09 * Math.sin(phase + 0.1) + 0.14 * move;
    r.tailR.rotation.z -= 0.11 * Math.sin(phase + 0.6) + 0.14 * move;
    const gesture = smooth((x.s - 0.42) / 0.64) * (1 - smooth((x.s - 1.87) / 0.69));
    if (duel || solo) {
      const active = side ? r.armL : r.armR;
      const free = side ? r.armR : r.armL;
      const cue = index % 5;
      if (cue === 2 || solo || cue === 4) {
        active.rotation.x -= gesture * 1.38;
        active.rotation.z -= dir * 0.79 * gesture;
        free.rotation.x -= 0.24 * gesture;
      } else if (cue === 1) {
        active.rotation.x -= 0.78 * gesture;
        active.rotation.z -= dir * 0.69 * gesture;
        free.rotation.z += dir * 0.79 * gesture;
      } else {
        active.rotation.x -= 0.86 * gesture;
        free.rotation.x -= 0.78 * gesture;
        active.rotation.z += dir * 0.53 * gesture;
        free.rotation.z -= dir * 0.62 * gesture;
      }
      r.head.rotation.y -= dir * 0.044 * gesture;
      r.head.rotation.z += dir * 0.09 * gesture;
      r.body.position.y += 0.009 * Math.sin(t * 4.1 + index);
    }
    const blink = (t + index * 0.63) % 3.87 < 0.118;
    const resolve = solo ? x.s > 1.2 && x.s < 2.1 : duel && x.s > 0.94 + 0.09 * side && x.s < 1.54 + 0.09 * side;
    r.setFace(
      blink
        ? 'tight'
        : resolve
          ? ['glm', 'grok', 'gpt', 'dpsk', 'kimi'].includes(ids[index])
            ? 'fierce'
            : 'happy'
          : 'open',
    );
    return r.root;
  }
  return {
    put,
    reset,
    dispose: () => {
      for (const {rig} of actors) rig.dispose();
    },
  };
}
