import * as T from 'three';
import type {Cast} from './cast';
import {Frame, PI, TAU, blue, red, gold, start, range, lerp, smooth, rand} from './cut';
import {mesh, flat, group, band, alloy, vec, facet, flare, box} from './light';

export function stage(scene: T.Scene, camera: T.PerspectiveCamera, actors: Cast) {
  const root = group(scene);
  const foreground = group(root);
  const metal = alloy('#edb15c'),
    pale = alloy('#ffdf9b'),
    chrome = alloy('#c3dcff'),
    body = alloy('#3464aa', 0.58);
  const shine = flat('#ffedb1'),
    light = flat('#fffcf1'),
    side = [flat(blue), flat(red)],
    sides = [alloy('#1181ff'), alloy('#fa3121')];
  const bowl = group(root),
    crown = group(root),
    iris = group(root),
    vortex = group(root);
  const runs = Array.from({length: 12}, (_, i) => {
    const g = group(iris),
      rad = 2.25 + i * 0.35;
    const div = i % 3 === 0 ? 8 : 3;
    for (let j = 0; j < div; j++) {
      const holder = group(g);
      holder.rotation.z = (j * TAU) / div;
      const b = band(
        holder,
        rad,
        0.013 + (i % 4) * 0.026,
        [shine, metal, body, chrome, metal, body][i % 6],
        0,
        TAU / div - 0.13 - 0.08 * (i % 3),
      );
      b.rotation.x = 0;
      if (i % 2 === 1) {
        const x = box(holder, 0.055, 0.22, 0.18, i % 3 === 0 ? shine : metal);
        x.position.x = rad;
      }
    }
    g.position.z = -i * 0.36;
    return g;
  });
  const needle = new T.CylinderGeometry(0.015, 0.028, 1, 6);
  const ticks = new T.InstancedMesh(needle, shine, 192);
  iris.add(ticks);
  const dummy = new T.Object3D();
  for (let j = 0; j < 192; j++) {
    const a = (j * TAU) / 192;
    dummy.position.set(Math.sin(a) * 2.79, Math.cos(a) * 2.79, 0.18);
    dummy.rotation.set(0, 0, -a);
    dummy.scale.set(1, j % 8 === 0 ? 0.33 : 0.079, 1);
    dummy.updateMatrix();
    ticks.setMatrixAt(j, dummy.matrix);
  }
  const orb = group(crown);
  const crystal = mesh(orb, new T.OctahedronGeometry(1.08), chrome);
  crystal.scale.set(0.89, 1.92, 0.89);
  const core = mesh(orb, new T.OctahedronGeometry(1.1), pale);
  core.scale.set(0.81, 2.02, 0.81);
  core.rotation.y = 0.785;
  const seal = group(crown);
  const petals = Array.from({length: 10}, (_, i) => {
    const g = group(seal);
    g.rotation.y = (i * TAU) / 10;
    const blade = group(g);
    const h = i % 2 ? 2.07 : 2.85;
    const wing = facet(
      blade,
      [
        [-0.13, -1.86],
        [-0.46, -0.43],
        [-0.38, 1.16],
        [0, h],
        [0.37, 1.06],
        [0.42, -0.5],
      ],
      0.19,
      i % 2 ? metal : pale,
      0.09,
    );
    wing.rotation.x = 0.49;
    wing.position.z = 1.17;
    const inset = facet(
      blade,
      [
        [0, -1.35],
        [-0.275, 0.99],
        [0, h - 0.52],
        [0.255, 0.91],
      ],
      0.035,
      i % 2 ? body : chrome,
      0.027,
    );
    inset.rotation.x = 0.49;
    inset.position.set(0, -0.125, 1.35);
    const edge = facet(
      blade,
      [
        [0, -0.95],
        [-0.041, 0.66],
        [0, 1.79],
        [0.041, 0.66],
      ],
      0.025,
      i % 2 ? side[i % 4 > 1 ? 0 : 1] : shine,
      0.012,
    );
    edge.rotation.x = 0.49;
    edge.position.set(0, -0.12, 1.41);
    return blade;
  });
  for (const [i, y] of [-2.46, -2.24, -2.08, -1.84, -1.61].entries()) {
    mesh(
      seal,
      new T.CylinderGeometry([0.72, 0.49, 0.48, 0.6, 0.8][i], [1.08, 0.7, 0.51, 0.43, 0.57][i], 0.265, 10),
      i % 2 ? body : metal,
      0,
      y,
      0,
    );
    band(seal, [0.84, 0.62, 0.49, 0.54, 0.74][i], 0.036, shine, y);
  }
  const nimbus = flare(crown, gold, 8, 0.6);
  nimbus.obj.position.set(0, 0.35, 0.54);
  const spark = flare(crown, '#fff6db', 12, 0.57, 0.06);
  spark.obj.position.set(0, 0.64, 1.97);
  const floor = mesh(bowl, new T.CylinderGeometry(13, 12, 0.49, 96), body, 0, -3.86, 0);
  for (let i = 0; i < 9; i++) {
    band(
      bowl,
      2.13 + i * 0.45,
      i % 3 === 1 ? 0.07 : 0.021,
      [shine, metal, chrome, body][i % 4],
      -3.56 + (0.22 * (9 - i)) / 9,
    );
  }
  for (let i = 0; i < 8; i++) {
    const base = mesh(
      bowl,
      new T.CylinderGeometry(2.21 + i * 0.32, 2.41 + i * 0.32, 0.124, 48),
      i % 3 === 0 ? metal : body,
      0,
      -2.68 - i * 0.117,
      0,
    );
  }
  const ribs = Array.from({length: 66}, (_, i) => {
    const g = group(bowl);
    g.rotation.y = (i * TAU) / 66;
    const rib = group(g);
    rib.position.z = -8.5;
    const a = box(rib, 0.49, 6, 0.52, body);
    a.position.y = -0.35;
    a.rotation.x = -0.26;
    const b = box(rib, 0.095, 5.05, 0.13, i % 3 === 0 ? shine : side[i < 33 ? 0 : 1]);
    b.position.set(0, 0.05, 0.254);
    b.rotation.x = -0.26;
    return rib;
  });
  const shards = Array.from({length: 3}, (_, i) => {
    const s = new T.InstancedMesh(new T.OctahedronGeometry(), [metal, sides[0], sides[1]][i], 155);
    s.frustumCulled = false;
    root.add(s);
    return s;
  });
  const plinths = Array.from({length: 10}, (_, i) => {
    const cn = i < 5,
      idx = cn ? 0 : 1;
    const g = group(root);
    const tower = facet(
      g,
      [
        [-0.91, 2.39],
        [0, 2.87],
        [0.92, 2.39],
        [0.79, -1.82],
        [0, -2.81],
        [-0.79, -1.82],
      ],
      0.48,
      sides[idx],
      0.17,
    );
    const dark = facet(
      g,
      [
        [-0.8, 2.31],
        [0, 2.7],
        [0.8, 2.31],
        [0.68, -1.8],
        [0, -2.55],
        [-0.68, -1.8],
      ],
      0.07,
      body,
      0.06,
    );
    dark.position.z = 0.35;
    for (const k of [-1, 1]) {
      const rail = box(g, 0.032, 3.84, 0.043, side[idx]);
      rail.position.set(k * 0.72, 0.26, 0.405);
      rail.rotation.z = -0.033 * k;
    }
    const f = flare(g, cn ? blue : red, 3.5, 0.69);
    f.obj.position.set(0, 1.14, 0.54);
    const lip = mesh(g, new T.CylinderGeometry(0.81, 0.89, 0.15, 12), metal, 0, -0.24, 1.11);
    band(g, 0.84, 0.038, side[idx], -0.19).position.z = 1.11;
    for (let j = 0; j < (i % 5) + 1; j++) {
      const mark = box(g, 0.042, 0.26, 0.07, shine);
      mark.position.set((j - (i % 5) / 2) * 0.13, -1.14, 0.42);
      mark.rotation.z = -0.38;
    }
    return g;
  });
  // Independent, beveled three-dimensional marks for the five positions.
  const glyphs = Array.from({length: 5}, (_, i) => {
    const g = group(root);
    const draw = (coords: number[][], m: T.Material = pale) => {
      const x = facet(g, coords, 0.24, m, 0.055);
      x.position.z = 0.43;
      return x;
    };
    for (let k of [-1, 1]) {
      const part = (a: number[][], m: T.Material = pale) =>
        draw(
          a.map(([x, y]) => [x * k, y]),
          m,
        );
      if (i === 0) {
        part([
          [0.11, 1.58],
          [1.49, 1.08],
          [1.23, -0.41],
          [0.11, -1.75],
          [0.11, -0.91],
          [0.68, -0.19],
          [0.85, 0.73],
          [0.11, 0.98],
        ]);
      }
      if (i === 1) {
        part([
          [0.25, -1.52],
          [1.54, 0.55],
          [0.72, 0.1],
          [1.22, 1.74],
          [0.29, 0.92],
          [0.11, -0.03],
        ]);
      }
      if (i === 2) {
        part(
          [
            [0.16, 0.46],
            [1.56, 0.48],
            [1.56, 1.61],
            [0.45, 1.61],
          ].map(([x, y]) => [k === 1 ? x : -x, k * y]),
          chrome,
        );
      }
      if (i === 3) {
        part([
          [0.84, -0.43],
          [1.25, 0],
          [0.84, 0.43],
          [1.62, 0.43],
          [1.95, 0],
          [1.62, -0.43],
        ]);
      }
      if (i === 4) {
        part([
          [0.35, -0.89],
          [1.29, -0.29],
          [0.81, -0.21],
          [1.92, 1.16],
          [0.68, 0.8],
          [0.19, 0.02],
        ]);
      }
    }
    if (i === 2) {
      draw([
        [-1.58, -1.08],
        [1.1, 1.59],
        [1.59, 1.59],
        [1.59, 1.07],
        [-1.07, -1.59],
        [-1.58, -1.59],
      ]);
    } else if (i === 3) {
      const b = band(g, 1.04, 0.183, pale);
      b.rotation.x = 0;
      const m = draw(
        [
          [0, -0.58],
          [0.44, 0],
          [0, 0.58],
          [-0.44, 0],
        ],
        chrome,
      );
    } else if (i === 4 || i === 1) {
      const a = mesh(g, new T.OctahedronGeometry(0.46), chrome, 0, i === 4 ? 0.49 : 0.36, 0.76);
      a.scale.y = 1.5;
    }
    const f = flare(g, gold, 7, 0.42);
    f.obj.position.z = 1.15;
    return g;
  });
  const coils = Array.from({length: 38}, (_, i) => {
    const sign = i % 2 ? 1 : -1,
      geo = new T.BufferGeometry(),
      n = 128;
    geo.setAttribute('position', new T.BufferAttribute(new Float32Array(n * 6), 3));
    const indices: number[] = [];
    for (let j = 1; j < n; j++) {
      let q = j * 2;
      indices.push(q - 2, q - 1, q, q, q - 1, q + 1);
    }
    geo.setIndex(indices);
    const m = i % 7 === 0 ? metal : i % 5 === 0 ? shine : i % 3 === 0 ? side[i % 2] : sides[i % 2];
    m.side = T.DoubleSide;
    const o = mesh(vortex, geo, m);
    o.frustumCulled = false;
    return (t: number, d: number) => {
      const a = geo.getAttribute('position');
      const w = i % 4 === 0 ? 0.16 : 0.017 + rand(i) * 0.044;
      const angle = rand(i + 7) * 2.9 + t * 0.67;
      for (let j = 0; j < n; j++) {
        const k = j / (n - 1),
          x = k * 18 - 9,
          v = Math.sin(k * PI),
          th = angle + x * 0.44 + t * 0.86;
        const yy =
          (Math.sin(th) * (0.8 + 2.37 * rand(i + 2)) + 0.65 * Math.sin(0.4 * x + t)) * (0.14 + smooth(k * 2.5));
        const zz = Math.cos(th) * 2.23 + rand(i + 20) * 1.24 - 1.01;
        const y = yy + Math.sin(t + rand(i + 63)) * 1.36 * range(k, 0.5, 1);
        a.setXYZ(j * 2, x * sign, y - w * v * d, zz);
        a.setXYZ(j * 2 + 1, x * sign, y + w * v * d, zz + w * v);
      }
      a.needsUpdate = true;
      geo.computeVertexNormals();
    };
  });
  const hoop = group(root);
  for (let j = 0; j < 70; j++) {
    const g = group(hoop);
    g.rotation.z = (j * TAU) / 70;
    const a = box(g, 0.025, 1.6 + rand(j) * 12, 0.03, j % 4 ? side[j % 2] : shine);
    a.position.set(0, 3.48 + rand(j) * 12, -2.5);
  }
  return (x: Frame, spotlight?: number) => {
    const {t, s, u, len, name, hit, amp, pulse, bass, role, map} = x;
    root.visible = !map;
    if (map) return;
    const team = name === 'cn' || name === 'us',
      teamIndex = name === 'cn' ? 0 : 1,
      match = name === 'role';
    const victory = name === 'forge' || name === 'brand',
      reveal = name === 'face' || name === 'vote';
    const rewind = name === 'patch' || name === 'fail' || name === 'blackout' || name === 'other' || name === 'also';
    const rush = 1 - start(s / 0.75),
      tail = range(u, 0.83, 1) ** 4;
    const span = team || match;
    iris.visible = !team && !rewind;
    bowl.visible = team || victory || name === 'ten';
    crown.visible = victory || name === 'ten' || name === 'lock' || name === 'blackout';
    seal.visible = victory || name === 'blackout';
    hoop.visible = reveal || name === 'pro' || name === 'draft' || name === 'question' || name === 'patch';
    hoop.rotation.z = 0.25 * t;
    hoop.scale.setScalar(1 + Math.sin(1.5 * t) * 0.19 + rush * 0.73);
    hoop.position.z = tail * 6;
    vortex.visible = !team && !victory && !['source', 'lock', 'draft', 'fail', 'blackout'].includes(name);
    vortex.rotation.z = match
      ? 0.16 * Math.sin(s * 1.2 + role * 4)
      : reveal
        ? 0.08 * Math.cos(s)
        : rewind
          ? 0.58
          : -0.2;
    vortex.position.z = rewind ? -6 : match ? -5 : -1.6;
    if (vortex.visible)
      coils.forEach((fn) => fn(t * (rewind ? -0.38 : 1), (match ? 0.62 : 1.15) + hit * (match ? 0.79 : 1.65)));
    const az = team
      ? (teamIndex ? 1 : -1) * (0.52 - u * 0.89)
      : victory
        ? -0.78 + u * 1.22
        : reveal
          ? -0.19 + u * 0.37
          : match
            ? (role % 2 ? 1 : -1) * (0.48 - u * 0.81)
            : 0.35 * Math.sin(0.75 * t);
    let d = team ? 12.45 : match ? 8.85 : victory ? 10.35 : reveal ? 10.2 : 9.1;
    if (name === 'brand') d = 14.2;
    if (name === 'ten') d = 14 + 2 * u;
    d +=
      rush * (match ? -3.35 : victory ? 5 : team ? 5.5 : -3) + (0.5 - u) * (team ? 2.3 : 1.2) - hit * 0.24 - tail * 1.5;
    const el = team ? -0.01 + u * 0.18 : victory ? -0.14 + 0.43 * u : match ? 0.07 : 0.16 * Math.cos(t * 0.95);
    const target = name === 'brand' ? -0.88 : team ? -0.27 : 0;
    camera.position.set(d * Math.sin(az), el * d + target, d * Math.cos(az));
    camera.lookAt(0, target, 0);
    camera.rotation.z += team
      ? 0.075 * Math.cos(PI * u) * (teamIndex === 0 ? 1 : -1)
      : 0.038 * Math.sin(t * 2) + rush * 0.19 * (x.i % 2 ? 1 : -1);
    iris.position.set(0, victory ? 0.28 : 0, victory ? -3.48 : match ? -1.9 : -0.6);
    iris.rotation.set(0.23 * Math.cos(t + 0.4), 0.32 * Math.sin(t * 1.8), 0.34 * t);
    iris.scale.setScalar((match ? 0.96 : 1.17) * (1.0 + 0.026 * bass));
    runs.forEach((g, i) => {
      g.rotation.z = (i % 2 ? 1 : -1) * t * (0.41 + i * 0.035) + i * 3.7;
      g.rotation.y = 0.21 * Math.sin(2 * t + 3 * i);
      g.rotation.x = 0.12 * Math.cos(t + 2 * i);
    });
    orb.rotation.y = 1.92 * t;
    orb.scale.setScalar(victory ? 0.75 : 1.23);
    crown.rotation.y = t * 0.53 + 1.7 * start(s / 1.6);
    crown.position.y = name === 'brand' ? 0.61 : 0.1 + 0.1 * Math.sin(3 * t);
    crown.scale.setScalar(name === 'brand' ? 0.61 : name === 'blackout' ? 0.56 : 0.94);
    petals.forEach((v, i) => {
      v.position.z = 1.76 * (1 - start((s - 0.04 * i) / 1.21));
      v.rotation.x = -0.085 - 0.11 * Math.cos(t * 1.52 + (i % 2));
      v.position.y = -1.4 * (1 - start((s - 0.04 * i) / 1.65));
    });
    nimbus.glow(0.43 + hit * 0.65);
    spark.glow(0.35 + bass * 0.53);
    bowl.rotation.y = 0.135 * t;
    ribs.forEach((o, i) => {
      o.scale.y = 0.31 + (0.52 + rand(i + 101)) * (0.58 + 0.39 * Math.sin(0.64 * i + t * 3) + hit * 0.26);
      o.position.y = -1.51;
      const front = -Math.cos((i * TAU) / 66 + bowl.rotation.y - az);
      o.scale.y *= 1 - smooth((front + 0.21) / 0.51);
      o.visible = front < 0.3;
    });
    glyphs.forEach((o, i) => {
      o.visible = i === role && match;
      if (o.visible) {
        o.rotation.set(
          0.14 * Math.sin(s * 3),
          az + (0.1 + 0.18 * Math.sin(s * 2)) + PI * (1 - start(s / 0.67)) * (i % 2 ? -1 : 1),
          0.03 * Math.sin(s * 2),
        );
        o.position.y = 0.44;
        o.scale.setScalar(0.66 + hit * 0.045);
      }
    });
    plinths.forEach((o, i) => {
      o.visible = (team && (i >= 5 ? 1 : 0) === teamIndex) || name === 'ten';
      if (!o.visible) return;
      const j = i % 5,
        k = j - 2;
      const progress = start((s - 0.105 * Math.abs(k) - 0.09 * (i % 2)) / 0.8);
      o.position.set(k * 2.34, (team ? 0.24 : i >= 5 ? 1.83 : -1.83) - (1 - progress) * 9, -0.21 * k * k);
      o.rotation.y = -k * 0.22 + PI * (1 - progress) + 0.17 * Math.cos(1.94 * t + k);
      o.scale.setScalar(team ? 0.96 : 0.57);
      const r = actors.put(i, o, x, 'gate', 0.18 + 0.58 * (1 - progress), 0.35 * (az - o.rotation.y));
      r.scale.setScalar(2.01);
      r.position.set(0, -0.172 + 0.032 * Math.sin(t * 3 + i), 1.15);
    });
    // Dolly the two players past opposite sides of the same moving lens.
    foreground.position.copy(camera.position);
    foreground.quaternion.copy(camera.quaternion);
    const solo = name === 'other' || name === 'also';
    if (name === 'vote') {
      for (const side of [0, 1]) {
        const dir = side === 0 ? 1 : -1;
        const p = start((s - side * 0.035) / 0.81);
        const r = actors.put(
          2 + 5 * side,
          foreground,
          x,
          'standoff',
          0.41 * (1 - p),
          dir * (0.87 + 0.068 * Math.sin(s * 1.41)),
        );
        r.scale.setScalar(2.39 + 0.1 * u);
        r.position.set(
          -dir * (1.11 + 0.105 * (1 - u) + 1.48 * (1 - p)),
          -1.23 + 0.028 * Math.sin(s * 2.1 + side),
          -4.17 - 1.4 * (1 - p),
        );
      }
    }
    if (match || solo)
      for (const side of [0, 1]) {
        if (solo && side !== (name === 'other' ? 0 : 1)) continue;
        const k = side ? 1 : -1,
          arrive = start((s - side * 0.08) / 0.87);
        const id = spotlight ?? (solo ? 2 : role) + 5 * side;
        const turn = lerp(0.82, 0.54, smooth((s - 0.15) / 1.02)) + 0.21 * smooth((s - 1.65) / 1.1);
        const r = actors.put(id, foreground, x, solo ? 'reaction' : 'standoff', 0.66 * (1 - arrive), -k * turn);
        const breathe = 0.016 * Math.sin(t * 3.5 + side);
        const scale = solo ? 2.86 + u * 0.17 : 1.93 + u * 0.14;
        r.scale.setScalar(scale);
        r.position.set(
          k * ((solo ? 1.16 : 1.39) + (1 - arrive) * 1.24 + 0.093 * Math.cos(u * PI)),
          -(solo ? 1.77 : 0.86) + breathe - (1 - arrive) * 0.33,
          -(solo ? 3.94 : 4.32) - 1.3 * (1 - arrive) + 0.06 * hit,
        );
      }
    shards.forEach((a, j) => {
      for (let k = 0; k < a.count; k++) {
        const n = k + 602 * j,
          b = rand(n + 1),
          z = rand(n + 2),
          w = rand(n + 53);
        const h = (b * TAU + 0.2 * t * (w + 0.13)) * (n % 2 ? 1 : -1);
        const distance = 2.8 + z * 11 + tail * 4;
        const depth = ((w * 19 + t * (1.45 + rand(n) * 2.5)) % 19) - 14;
        const sz = 0.018 + 0.118 * Math.pow(rand(n + 16), 5);
        dummy.position.set(distance * Math.sin(h), distance * Math.cos(h) * 0.77, depth);
        dummy.rotation.set(n + t * 0.46, h + t * 1.17, n + 2 * t);
        dummy.scale.set(sz * 0.29, sz * (0.8 + 3 * rand(n + 9) + rush * 7), sz * 0.65);
        dummy.updateMatrix();
        a.setMatrixAt(k, dummy.matrix);
      }
      a.instanceMatrix.needsUpdate = true;
    });
  };
}
