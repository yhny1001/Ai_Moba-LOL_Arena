import * as T from 'three';
import type {Cast} from './cast';
import {RIFT_MAP_SPEC as spec} from '../../../packages/protocol/src/map-spec';
import {group, vec, alloy, flat, mesh, band, flare, facet, stroke} from './light';
import {Frame, TAU, PI, rand, smooth, start, clamp, range, lerp, blue, red, gold} from './cut';

const position = (p: {x: number; y: number}, h = 0.05) =>
  vec(((p.x - spec.center.x) * 24) / spec.width, h, ((spec.center.y - p.y) * 24) / spec.height);
const track = (p: readonly {x: number; y: number}[], h: number) =>
  new T.CatmullRomCurve3(
    p.map((q) => position(q, h)),
    false,
    'catmullrom',
    0.21,
  );
const ease = (t: number, a: number, b: number) => smooth(range(t, a, b));
const point = (x: number, z: number) => vec(x, 0.33, z);
const route = track([...spec.lanes.bot.waypoints].reverse(), 0.33);
const openingPaths = [spec.lanes.top, spec.lanes.mid, spec.lanes.bot].map((l) => track(l.waypoints, 0.33));
const home = position(spec.structures.find((b) => b.id === 'blue-nexus')!.position, 0.5);
const cross = home.clone().add(vec(2.75, 0, -0.91));
const origin = point(-0.19, 0.19);
export type Mark = {x: number; y: number; id: number};
const pivot = point(0.89, -0.89);
function unitAt(i: number, t: number) {
  const k = i % 5,
    enemy = i >= 5,
    hero = k === 2;
  const a = ((k + (k < 2 ? 0 : -1)) * PI) / 2 + 0.75;
  if (t < 56) {
    const p = openingPaths[[0, 1, 1, 2, 2][k]];
    const q = 0.06 + 0.31 * ease(t - k * 0.053, 53.59, 55.99) + 0.043 * (k % 2);
    return p.getPointAt(enemy ? 1 - q : q);
  }
  if (t < 84.54) {
    const z = t >= 72 ? 69.43 - 13.43 * ease(t, 72, 77.48) : t;
    const trap = ease(z, 64, 68.65),
      d = lerp(4.32, 1.45, trap);
    const angle = -PI / 4 + ((k < 2 ? k + 1 : k) * TAU) / 5;
    if (!enemy) return hero ? point(-3.2, 3.2).lerp(origin, ease(z, 56, 63.67)) : point(-9, 8);
    return hero
      ? point(0.17, -0.17)
          .lerp(pivot, ease(z, 56, 62.48))
          .lerp(point(0.88, -0.88), trap)
      : point(Math.cos(angle) * d + origin.x, Math.sin(angle) * d + origin.z);
  }
  if (!enemy) {
    const p = k === 2 ? point(-3.2, 3.2) : point((k - 2) * 2.56 - 4, 5.32 + Math.sin(a) * 2);
    const q = point(-0.9 + Math.cos(a) * 1.74, 0.98 + Math.sin(a) * 1.74);
    if (hero) q.copy(point(-0.91, 0.91));
    p.lerp(q, smooth(range(t, hero ? 84.54 : 95.76 + k * 0.12, hero ? 90.08 : 100.79)));
    p.lerp(point(-2.65 + 0.39 * Math.abs(k - 2), 2.45 + (k - 2) * 1.37), ease(t, 102.84, 109.5));
    const defense = cross.clone().add(vec(-1.46 + 0.17 * Math.cos(k * 1.36), 0, (k - 2) * 1.23));
    p.lerp(defense, ease(t - k * 0.14, 123.16, 128.45));
    return p.lerp(cross.clone().add(vec(hero ? -0.51 : -1.49, 0, (k - 2) * 1.17)), ease(t, 129.5, 133.73));
  }
  if (t < 106.74) {
    if (hero)
      return point(0.17, -0.17)
        .lerp(pivot, ease(t, 84.54, 90.84))
        .lerp(point(4.91, -4.87), ease(t, 97.6, 101.8));
    return point(Math.cos(a) * 3.75, Math.sin(a) * 3.75);
  }
  const distance = 0.455 + 0.461 * ease(t - k * 0.17, 105.2, 117.6) - 0.026 * k;
  const along = route.getTangentAt(distance);
  const p = route.getPointAt(distance).addScaledVector(vec(along.z, 0, -along.x), 0.73);
  const siege = cross.clone().add(vec(1.79 + Math.sin((k * PI) / 4) * 0.55, 0, (k - 2) * 0.77));
  return p
    .lerp(siege, ease(t, 115.6, 123.71))
    .lerp(cross.clone().add(vec(hero ? 0.51 : 1.49, 0, (k - 2) * 1.17)), ease(t, 129.5, 133.73));
}
export function battlefield(scene: T.Scene, camera: T.PerspectiveCamera, actors: Cast) {
  const g = group(scene);
  const night = alloy('#153964', 0.79),
    onyx = alloy('#28527a', 0.43),
    steel = alloy('#7795a0', 0.33),
    edge = flat('#437890'),
    sun = alloy('#ffc45e'),
    fire = flat(gold);
  const floors = new T.ShaderMaterial({
    vertexShader: `
 varying vec2 co;void main(){co=position.xy;gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.);}
 `,
    fragmentShader: `
 varying vec2 co;
 void main(){
 vec2 p=co*1.4;vec2 edge=abs(fract(p-.5)-.5)/max(fwidth(p),vec2(.001));
 float grid=1.-min(1.,min(edge.x,edge.y));
 float cross=1.-min(1.,length(edge)*.34);
 vec2 v=co+sin(co.yx*2.)*.11+.04*sin(co.yx*5.);
 float level=sin(v.y*3.14+.46*v.x)+sin(v.x*2.1+sin(v.y*4.))+.41*cos(v.y*5.4);
 float ridge=1.-smoothstep(0.,.095,abs(fract(level*1.57)-.5));
 float a=.5+.5*sin(.4*co.y+.35*co.x);
 vec3 b=mix(vec3(.035,.108,.209),vec3(.038,.058,.113),a);
 b+=vec3(.26,.5,.8)*(.088*grid+.31*cross+.051*ridge);
 gl_FragColor=vec4(b,1.);}`,
  });

  const water = alloy('#1565a9', 0.13),
    sides = [flat('#29bdff'), flat('#ff4226')],
    gem = [alloy('#36bbff'), alloy('#ff543e')],
    white = flat('#ffeece');
  const rock = (path: readonly {x: number; y: number}[], h: number, d: number, mat: T.Material, b: number) => {
    const p = path.map((x) => position(x));
    const o = facet(
      g,
      p.map((q) => [q.x, -q.z]),
      d,
      mat,
      b,
    );
    o.rotation.x = -PI / 2;
    o.position.y = h - d / 2;
    return o;
  };
  for (let i = 0; i < 5; i++) {
    const slab = rock(spec.lowland.polygon, -1.41 + i * 0.28, 0.21, i === 2 ? steel : night, 0.06);
    slab.scale.setScalar(1 + 0.012 * (4 - i));
  }
  rock(spec.lowland.polygon, 0, 0.31, floors, 0.04);
  stroke(
    g,
    spec.lowland.polygon.map((p) => position(p, 0)),
    0.037,
    sun,
    true,
  );
  rock(spec.river.polygon, 0.071, 0.031, water, 0);
  stroke(
    g,
    spec.river.polygon.map((p) => position(p, 0.089)),
    0.018,
    edge,
    true,
  );
  for (const [k, o] of spec.obstacles.entries()) {
    const h = 0.32 + rand(k) * 0.44;
    rock(o.polygon, h, 0.58, onyx, 0.083);
    rock(o.polygon, h + 0.103, 0.051, night, 0.032);
    stroke(
      g,
      o.polygon.map((p) => position(p, h + 0.083)),
      0.013,
      edge,
      true,
    );
  }
  for (const p of Object.values(spec.pits)) {
    const a = group(g);
    a.position.copy(position(p.center, 0.045));
    const r = p.radius * 0.0015;
    mesh(a, new T.CylinderGeometry(r, r, 0.11, 48), night);
    for (let k = 0; k < 3; k++) band(a, r - 0.065 * k, 0.036, [sun, edge, onyx][k], 0.06);
    mesh(a, new T.OctahedronGeometry(0.29), sun, 0, 0.32, 0);
  }
  const conifers = new T.InstancedMesh(new T.ConeGeometry(0.18, 1, 5), alloy('#187687', 0.4), spec.brushes.length * 10);
  const obj = new T.Object3D();
  spec.brushes.forEach((b, i) => {
    const nodes = b.polygon.map((e) => position(e));
    for (let j = 0; j < 10; j++) {
      const pos = nodes[j % nodes.length].clone().lerp(nodes[(j + 2) % nodes.length], rand(18 * i + j));
      const h = 0.2 + rand(441 * i + j) * 0.45;
      obj.position.set(pos.x, h * 0.43, pos.z);
      obj.scale.set(1, h, 1);
      obj.rotation.y = j * 1.6;
      obj.updateMatrix();
      conifers.setMatrixAt(10 * i + j, obj.matrix);
    }
  });
  g.add(conifers);
  const streams = Object.values(spec.lanes).map((lane) => {
    const p = lane.waypoints.map((e) => position(e, 0.049));
    stroke(g, p, 0.121, onyx);
    const path = track(lane.waypoints, 0.171);
    for (const k of [0, 1])
      stroke(
        g,
        Array.from({length: 45}, (_, j) => path.getPointAt((k + j / 44) * 0.5)),
        0.022,
        sides[k],
      );
    return path;
  });
  const little = Array.from({length: 42}, (_, i) => mesh(g, new T.OctahedronGeometry(0.085), sides[i % 2]));
  const towers = spec.structures.map((b, i) => {
    const a = group(g),
      c = b.side === 'red' ? 1 : 0,
      core = b.kind === 'nexus';
    a.position.copy(position(b.position, 0.03));
    a.scale.setScalar(core ? 2.04 : b.kind === 'turret' ? 0.81 : 0.71);
    mesh(a, new T.CylinderGeometry(0.37, 0.52, 0.25, 6), steel, 0, 0.14, 0);
    mesh(a, new T.CylinderGeometry(0.24, 0.38, 0.63, 6), onyx, 0, 0.57, 0);
    band(a, 0.37, 0.027, sides[c], 0.31);
    for (let j = 0; j < 4; j++) {
      const u = group(a);
      u.rotation.y = (j * PI) / 2;
      const q = mesh(u, new T.ConeGeometry(0.12, 0.92, 4), core ? sun : steel, 0, 0.82, 0.27);
      q.rotation.x = 0.17;
    }
    const o = mesh(a, new T.OctahedronGeometry(0.282), gem[c], 0, 1.06, 0);
    o.scale.y = 1.86;
    const f = flare(a, c ? red : blue, 2.43, core ? 1.4 : 0.88);
    f.obj.position.y = 1.25;
    if (core) {
      band(a, 0.77, 0.032, sun, 0.09);
      band(a, 0.68, 0.017, sides[c], 0.1);
    }
    return {o, a, core, f, initialHeight: a.scale.y};
  });
  const pawns = Array.from({length: 10}, (_, i) => {
    const c = i >= 5 ? 1 : 0;
    const a = group(g),
      upper = group(a);
    const shield = mesh(upper, new T.OctahedronGeometry(0.38), gem[c]);
    shield.scale.y = 1.69;
    const wing = mesh(upper, new T.OctahedronGeometry(0.345), sides[c]);
    wing.scale.y = 1.56;
    wing.rotation.y = PI / 4;
    mesh(a, new T.CylinderGeometry(0.36, 0.5, 0.13, 8), gem[c], 0, -0.26, 0);
    band(a, 0.55, 0.028, sides[c], -0.23);
    band(a, 0.41, 0.021, white, -0.21);
    const crown = mesh(a, new T.ConeGeometry(0.14, 0.24, 4), i === 2 ? fire : white, 0, 1.24, 0);
    crown.rotation.z = PI;
    const f = flare(a, c ? red : blue, 3.1, 0.87);
    f.obj.position.y = 0.54;

    const tail = Array.from({length: 17}, () => mesh(g, new T.OctahedronGeometry(0.15), sides[c]));
    return {a, c, upper, crown, f, tail};
  });
  const halos = Array.from({length: 4}, (_, i) => {
    const h = group(g);
    band(h, 1, 0.014, i % 2 ? white : fire, 0);
    band(h, 0.94, 0.008, i % 2 ? fire : white, 0.005);
    const pieces = Array.from({length: 22}, (_, j) => {
      const o = mesh(h, new T.OctahedronGeometry(0.021), i % 2 ? fire : white);
      o.position.set(Math.sin((j * TAU) / 22), 0, Math.cos((j * TAU) / 22));
      return o;
    });
    return h;
  });
  const beacon = flare(g, '#f9e4ad', 7, 0);
  const blasts = Array.from(
    {length: 2},
    (_, i) => new T.InstancedMesh(new T.OctahedronGeometry(0.15), i ? fire : sides[0], 142),
  );
  blasts.forEach((x) => {
    x.frustumCulled = false;
    g.add(x);
  });
  const arcs = Array.from({length: 10}, (_, i) => mesh(g, new T.SphereGeometry(0.106, 6, 6), i >= 5 ? fire : white));
  return (x: Frame): Mark[] => {
    const {t, s, u, len, hit, amp, map, name} = x;
    g.visible = map;
    if (!map) return [];
    const z = name === 'rewind' ? 69.43 - 13.43 * ease(t, 72, 77.48) : t;
    const second = t >= 84.54,
      back = name === 'rewind';
    const spring = ease(z, 64, 65),
      burst = t > 120 ? ease(t, 133.39, 134.15) : second ? 0 : ease(z, 68.38, 69.31);
    const clash = t > 120,
      side = t >= 106.74;
    const impact = clash ? cross : origin;
    const marks: Mark[] = [];
    const flight = side ? unitAt(7, t) : origin;
    let focus = origin.clone(),
      dist = 12,
      az = -0.03,
      el = 0.84;
    switch (name) {
      case 'drop':
        dist = lerp(37, 18, start(u));
        az = lerp(-0.97, 0.33, smooth(u));
        el = 1.0;
        break;
      case 'bait':
      case 'replay':
        focus = unitAt(2, t).lerp(pivot, 0.37);
        dist = lerp(15.3, 8.45, smooth(u));
        az = -0.73 + 0.62 * u;
        el = 0.69 + 0.33 * u;
        break;
      case 'choice':
        focus = unitAt(2, t);
        dist = 6.6 - u * 1.3;
        el = 0.34 + 0.25 * u;
        az = 0.32 - 0.43 * u;
        break;
      case 'ambush':
        dist = lerp(6, 14.5, start(s / 1.23)) - smooth((s - 1) / 4) * 9;
        az = -0.11 + s * 0.41;
        el = 0.53 + Math.sin(u * PI) * 0.81;
        break;
      case 'rewind':
        dist = 6 + 14 * smooth(u);
        az = 2.1 - 3.28 * smooth(u);
        el = 0.55 + 0.69 * smooth(u);
        break;
      case 'vision':
        dist = 8.4 + u * 10.3;
        az = -0.13 + 1.28 * u;
        el = 1 + 0.32 * u;
        break;
      case 'rally':
        dist = 19 - 11 * start(u);
        az = 1.16 - 1.64 * u;
        el = 1.33 - 0.72 * u;
        break;
      case 'empty':
        dist = 8.2 + 19 * smooth(u);
        az = -0.44 - 0.24 * u;
        el = 0.61 + 0.68 * u;
        focus = point(1.2, 1.6);
        break;
      case 'flank':
        dist = lerp(15.1, 8.1, start(u));
        az = 1.04 - 0.67 * u;
        el = 0.89 - 0.51 * u;
        focus = flight.clone();
        break;
      case 'home':
        dist = 12.4 - 4 * u;
        az = lerp(-0.67, 0.51, u);
        el = 0.52 + u * 0.38;
        focus = flight.clone().lerp(home, 0.42);
        break;
      case 'return':
        dist = 18 - 8 * smooth(u);
        az = 0.23 - 0.8 * u;
        el = 1.36 - 0.74 * u;
        focus = unitAt(2, t).lerp(cross, 0.42);
        break;
      case 'contact':
        dist = 14.4 - 9.7 * smooth((u - 0.12) / 0.87);
        az = -0.56 + 1.27 * Math.sin(PI * u) + 0.39 * u;
        el = 0.48 + 0.8 * Math.sin(u * PI) - 0.31 * u;
        focus = cross;
        break;
    }
    const impulse = 1 - start(s / 0.34);
    dist *= 1 - 0.023 * hit + 0.075 * impulse;
    const f = focus.clone();
    f.y = name === 'contact' ? 0.82 : 0.42;
    camera.position
      .copy(f)
      .add(vec(Math.sin(az) * Math.cos(el), Math.sin(el), Math.cos(az) * Math.cos(el)).multiplyScalar(dist));
    camera.lookAt(f);
    camera.rotation.z += 0.047 * Math.sin(t * 1.56) + impulse * 0.055;
    camera.updateMatrixWorld(true);
    little.forEach((v, i) => {
      const q = ((z * 0.06 + Math.floor(i / 6) * 0.148) % 1) * 0.44;
      v.position.copy(streams[Math.floor(i / 2) % 3].getPointAt(i % 2 ? 1 - q : q));
      v.position.y += 0.038;
    });
    towers.forEach(({o, f, a, core, initialHeight}, i) => {
      // De-emphasise secondary markers near the base as the camera crosses the gate.
      const clear = core ? 0 : ease(t, 114, 116.9) * (1 - ease(a.position.distanceTo(cross), 3.4, 5.4));
      a.scale.y = initialHeight * (1 - 0.91 * clear);
      o.rotation.y = z * 1.74 + i;
      o.position.y = 1.16 + 0.14 * Math.sin(i + 3 * z);
      f.glow((0.58 + 0.46 * hit + (core ? 0.34 : 0)) * (1 - clear));
    });
    pawns.forEach(({a, c, upper, crown, f, tail}, i) => {
      const main = i % 5 === 2;
      let p = 1;
      if (name === 'drop') p = start(s / 0.47);
      else if (!second) {
        p = main ? 1 : c === 1 ? start((z - 64 - 0.065 * (i - 5)) / 0.52) : 0;
        if (i === 2) p *= 1 - burst;
      } else if (c) {
        p = main ? 1 : ease(t, 106.74, 107.11);
        if (t < 106.74) p *= 1 - ease(t, 100.23, 101.24);
      } else if (!main) p = ease(t, 95.52 + 0.13 * i, 96.05 + 0.13 * i);
      const q = unitAt(i, t);
      if (t > 117 && t < 129.2 && !c) q.y += Math.sin(ease(t - 0.14 * i, 123.16, 128.45) * PI) * 2.8;
      a.position.copy(q);
      a.visible = p > 0.001;
      a.scale.setScalar(p * (name === 'drop' ? 1.55 : 1));
      const tokens = name === 'drop' || name === 'empty' || name === 'rewind';
      upper.visible = tokens;
      if (!tokens && a.visible) {
        const prev = unitAt(i, Math.max(t - s, t - 0.065));
        const v = q.clone().sub(prev);
        const velocity = clamp(v.length() * 13.5);
        const aim = clash ? az + (c ? -0.96 : 0.96) : side ? az - 1.07 : c ? az - 0.92 : az + 0.93;
        const size = clash && main ? 1.3 : side ? 1.02 : main ? 1.25 : 1.07;
        const r = actors.put(i, a, x, 'field', velocity, aim + 0.08 * Math.sin(i + 2 * t), z);
        r.position.set(0, -0.19, 0);
        r.scale.setScalar(size);
      }
      upper.position.y = 0.42 + 0.064 * Math.sin(5 * z + i);
      upper.rotation.y = z * 2.2 + i;
      crown.visible = !clash || s < 5.8;
      crown.position.y = (tokens ? 1.31 : 1.41) + 0.084 * Math.sin(6 * z + i);
      f.glow(tokens ? 0.75 + hit * 0.61 : 0.18 + 0.1 * hit);
      tail.forEach((o, j) => {
        o.visible = a.visible;
        if (!o.visible) return;
        const old = Math.max(t - s, t - 0.046 * j);
        const pt = unitAt(i, old);
        if (t > 117 && t < 129.2 && !c) pt.y += Math.sin(ease(old - 0.14 * i, 123.16, 128.45) * PI) * 2.8;
        o.position.copy(pt);
        o.position.y += 0.31;
        o.scale.setScalar((1 - j / 17) * p * clamp(q.distanceTo(pt) * 1.72));
      });
      if (a.visible && p > 0.7) {
        const mark = q
          .clone()
          .add(vec(0, 1.71, 0))
          .project(camera);
        marks.push({x: (1 + mark.x) * 960, y: (1 - mark.y) * 540, id: i});
      }
    });
    const ping = ['vision', 'rally', 'home', 'contact', 'ambush', 'rewind', 'return'].includes(name);
    halos.forEach((h, i) => {
      const a = ((back ? z : clash ? t : s) * 0.57 + i * 0.23) % 1;
      h.visible = ping;
      h.position.copy(name === 'home' ? home : side ? cross : origin);
      h.position.y = 0.31 + i * 0.005;
      h.scale.setScalar(0.03 + a * (name === 'vision' ? 8.2 : 5.12));
      h.scale.y = 0.25;
      h.rotation.y = z * 0.92 + i * 1.7;
    });
    beacon.obj.position.copy(impact);
    beacon.obj.position.y = 1.39;
    beacon.glow(7 * burst);
    const b = t > 120 ? t - 133.25 : z - 68.24;
    blasts.forEach((mesh, k) => {
      mesh.visible = (name === 'ambush' || back || name === 'contact') && b >= 0;
      if (!mesh.visible) return;
      for (let j = 0; j < mesh.count; j++) {
        const a = TAU * rand(j + k * 200),
          d = b * (2.6 + 8 * rand(j + 590));
        obj.position.copy(impact).add(vec(Math.sin(a) * d, 1.1 + b * rand(j + 275) * 8 - 4.9 * b * b, Math.cos(a) * d));
        obj.rotation.set(b * 11 + j, b * 6 + j, a);
        obj.scale.set(0.65, 1.66 * rand(j * 4 + 77), 0.71);
        obj.updateMatrix();
        mesh.setMatrixAt(j, obj.matrix);
      }
      mesh.instanceMatrix.needsUpdate = true;
    });
    arcs.forEach((o, i) => {
      o.visible =
        (name === 'contact' && s > 1.08) || (name === 'ambush' && s > 1.37 && i > 4) || (name === 'home' && i >= 5);
      if (!o.visible) return;
      let p = (t * 1.58 + i * 0.172) % 1;
      const target = name === 'home' ? home.clone() : name === 'ambush' ? origin.clone() : unitAt((i + 5) % 10, t);
      o.position.copy(unitAt(i, t)).lerp(target, p);
      o.position.y += 0.32 + 4 * p * (1 - p) * (name === 'home' ? 1.72 : 0.71);
    });
    return marks;
  };
}
