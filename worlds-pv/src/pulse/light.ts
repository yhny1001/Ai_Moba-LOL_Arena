import * as T from 'three';
import {Frame, PI, rand, TAU, clamp, range} from './cut';

export const vec = (x: number, y: number, z: number) => new T.Vector3(x, y, z);
type Parent = T.Object3D;
export function mesh(g: Parent, geo: T.BufferGeometry, m: T.Material, x = 0, y = 0, z = 0) {
  const obj = new T.Mesh(geo, m);
  obj.position.set(x, y, z);
  g.add(obj);
  return obj;
}
export const group = (parent: Parent) => {
  const a = new T.Group();
  parent.add(a);
  return a;
};
export function band(g: Parent, r: number, t: number, m: T.Material, y: number = 0, arc = TAU) {
  const a = mesh(g, new T.TorusGeometry(r, t, 6, Math.ceil((120 * arc) / TAU), arc), m, 0, y, 0);
  a.rotation.x = PI / 2;
  return a;
}
export function stroke(g: Parent, points: T.Vector3[], width: number, m: T.Material, closed = false) {
  const c = new T.CatmullRomCurve3(points, closed, 'catmullrom', 0.28);
  return mesh(g, new T.TubeGeometry(c, Math.max(32, points.length * 3), width, 5, closed), m);
}
export const box = (g: Parent, x: number, y: number, z: number, m: T.Material) =>
  mesh(g, new T.BoxGeometry(x, y, z), m);
export function facet(g: Parent, poly: number[][], depth: number, m: T.Material, bevel = 0.045) {
  const path = new T.Shape(poly.map(([x, y]) => new T.Vector2(x, y)));
  const geo = new T.ExtrudeGeometry(path, {
    depth,
    bevelEnabled: bevel > 0,
    bevelSegments: 1,
    bevelSize: bevel,
    bevelThickness: bevel,
  });
  geo.translate(0, 0, -depth / 2);
  return mesh(g, geo, m);
}
const tint = (c: string) => new T.Color(c).convertLinearToSRGB();
export const flat = (c: string) =>
  new T.ShaderMaterial({
    uniforms: {c: {value: tint(c)}},
    vertexShader: `void main(){vec4 p=vec4(position,1.);
 #ifdef USE_INSTANCING
 p=instanceMatrix*p;
 #endif
 gl_Position=projectionMatrix*modelViewMatrix*p;}`,
    fragmentShader: 'uniform vec3 c; void main(){gl_FragColor=vec4(c,1.);}',
  });
export function alloy(hex: string, dark = 0) {
  return new T.ShaderMaterial({
    side: T.DoubleSide,
    uniforms: {pigment: {value: tint(hex)}, dark: {value: dark}},
    vertexShader: `
 varying vec3 N,P,L;
 void main(){
 vec4 vert=vec4(position,1.);vec3 n=normal;
 #ifdef USE_INSTANCING
 vert=instanceMatrix*vert;n=mat3(instanceMatrix)*n;
 #endif
 vec4 p=modelViewMatrix*vert;N=normalize(normalMatrix*n);P=p.xyz;L=position;gl_Position=projectionMatrix*p;}`,
    fragmentShader: `
 uniform vec3 pigment;uniform float dark; varying vec3 N,P,L;
 float line(float d,float w){return 1.-smoothstep(0.,w,abs(d));}
 void main(){
 vec3 n=normalize(N),v=normalize(-P);if(dot(n,v)<0.)n=-n; vec3 r=reflect(-v,n);
 float fr=pow(1.-max(0.,dot(n,v)),3.);
 float a=r.y+.23*r.x+.08*sin(r.x*5.);
 float big=line(a-.51,.18)+.42*line(a+.62,.3)+.68*line(a+.43,.048)+.5*line(a-.08,.02);
 float soft=pow(max(0.,dot(n,normalize(vec3(-.56,.88,.6)))),2.);
 float hot=pow(max(dot(r,normalize(vec3(-.66,.21,.94))),0.),22.);
 float rim=line(abs(r.x+.15*r.y)-.79,.045);
 float k=.12+.21*soft+.16*max(r.y,0.)+big*.84+.93*hot+rim*.78+fr*.69;
 float scratch=.015*sin(dot(L,vec3(350.,17.,15.)))+.02*sin(dot(L,vec3(836.,-3.,23.)));
 vec3 c=pigment*(k+scratch)+pow(max(k-.77,0.),1.45)*vec3(.6,.58,.54);
 c+=vec3(.07,.20,.42)*max(0.,-r.x)*(.22+fr)+vec3(.29,.065,.022)*max(0.,r.x)*fr;
 c=mix(c,c*.18+vec3(.1,.16,.25)*rim*.51+fr*vec3(.12,.22,.31),dark);
 gl_FragColor=vec4(c,1.);
 }`,
  });
}
export function flare(g: Parent, c: string, size: number, strength = 0.8, oval = 1) {
  const s = new T.ShaderMaterial({
    uniforms: {tint: {value: tint(c)}, a: {value: strength}, size: {value: new T.Vector2(size, size * oval)}},
    transparent: true,
    blending: T.AdditiveBlending,
    depthWrite: false,
    vertexShader: `uniform vec2 size;varying vec2 vUv;void main(){vUv=uv;vec4 p=modelViewMatrix*vec4(0.,0.,0.,1.);p.xy+=position.xy*size;gl_Position=projectionMatrix*p;}`,
    fragmentShader: `uniform vec3 tint;uniform float a;varying vec2 vUv;
 void main(){float d=length(vUv-.5)*2.;float f=max(0.,1.-d);gl_FragColor=vec4(tint,a*(.44*pow(f,2.)+pow(f,8.)+pow(f,30.)));}`,
  });
  const a = mesh(g, new T.PlaneGeometry(), s);
  a.frustumCulled = false;
  return {
    obj: a,
    glow: (opacity: number) => {
      s.uniforms.a.value = opacity;
    },
  };
}
const fullVert = 'varying vec2 coord;void main(){coord=uv;gl_Position=vec4(position.xy,0.,1.);}';
const noise = `
 float hash(vec2 x){vec3 p=fract(vec3(x.xyx)*.1031);p+=dot(p,p.yzx+33.33);return fract((p.x+p.y)*p.z);}
 float noise(vec2 x){vec2 i=floor(x),u=fract(x);u=u*u*(3.-2.*u);return mix(mix(hash(i),hash(i+vec2(1,0)),u.x),mix(hash(i+vec2(0,1)),hash(i+1.),u.x),u.y);}
`;
const backdrop = `
 uniform float t,energy,side,warp; varying vec2 coord;
 ${noise}
 void main(){
 vec2 p=(coord-.5)*vec2(1.778,1.);float d=length(p);
 vec2 w=vec2(dot(p,vec2(.98,.16)),dot(p,vec2(-.16,.98)));
 float a=atan(w.y,w.x);float k=clamp(.5+side*.94+w.x*.96,0.,1.);
 vec3 base=mix(vec3(.018,.17,.60),vec3(.69,.055,.024),smoothstep(.22,.78,k));
 float f=noise(4.*w+vec2(.12*t,0.))*.64+noise(12.*w-vec2(.15*t,.02*t))*.25+noise(33.*w+.12*t)*.11;
 float beams=pow(noise(vec2(21.*a+.56*t,2.3*d-.34*t)),2.)*.65+pow(noise(vec2(155.*a-.5*t,d)),6.)*.48;
 float soft=exp(-2.5*d);vec3 c=vec3(.001,.005,.025)+base*(.16+f*.95+beams*(.38+warp))*(soft+.05)*(1.+energy*.65);
 c+=vec3(.42,.61,.92)*pow(soft,2.)*(.12+.74*f);
 c+=base*pow(max(0.,1.-abs(p.y-.2*p.x-.17)*5.),3.)*.22;
 gl_FragColor=vec4(c,1.);
 }`;
const bloom = `
 uniform sampler2D frame; uniform vec2 unit; uniform float first; varying vec2 coord;
 vec3 get(vec2 p){vec4 src=texture2D(frame,p);vec3 c=src.rgb;return mix(c,c*src.a*smoothstep(.34,.84,max(c.r,max(c.g,c.b))),first);}
 void main(){
 vec3 col=get(coord)*.227;
 col+=.3162*(get(coord+1.3846*unit)+get(coord-1.3846*unit));
 col+=.0703*(get(coord+3.2307*unit)+get(coord-3.2307*unit));
 gl_FragColor=vec4(col,1.);
 }`;
const finish = `
 uniform sampler2D frame,glow;uniform float t,impact,speed;varying vec2 coord;
 ${noise}
 void main(){
 vec2 p=coord-.5; float r2=dot(p,p);
 vec2 at=coord-.013*speed*r2*p;
 vec3 c=texture2D(frame,at).rgb;
 vec2 ab=p*r2*(.0037+speed*.044);
 c.r=texture2D(frame,at+ab).r;c.b=texture2D(frame,at-ab).b;
 if(speed>.045) {
 vec3 x=vec3(0.);for(int i=1;i<7;i++)x+=texture2D(frame,at-p*(float(i)*.015)*speed).rgb;
 c=mix(c,x/6.,speed*.77);
 }
 vec3 b=texture2D(glow,at).rgb;
 c+=b*.59+(texture2D(glow,at+.013).rgb+texture2D(glow,at-.013).rgb)*.13;
 c=1.-exp(-c*1.44);c+=.14*c*c;
 c*=1.-.87*r2;c+=vec3(.018,.021,.025)*impact;
 c+=(hash(coord*vec2(1920.,1080.)+fract(t*7.)*1000.)-.5)*.009;
 gl_FragColor=vec4(c,1.);
 }`;
function streaks(scene: T.Scene) {
  const a = new T.BufferGeometry();
  const v = [];
  for (let i = 0; i < 4000; i++) v.push(rand(i + 98), rand(i * 3 + 1129), rand(i * 7 + 371));
  a.setAttribute('position', new T.Float32BufferAttribute(v, 3));
  const s = new T.ShaderMaterial({
    uniforms: {t: {value: 0}, speed: {value: 0}, energy: {value: 0}},
    transparent: true,
    blending: T.AdditiveBlending,
    depthWrite: false,
    depthTest: false,
    vertexShader: `
 uniform float t,speed,energy; varying vec3 color;
 void main(){
 float angle=position.x*6.2831853+.035*t*position.z; float z=fract(position.y+t*(.044+.105*position.z));
 float radius=(.02+pow(z,2.)*1.46);
 vec2 p=vec2(cos(angle)*.5625,sin(angle))*radius; p.y+=sin(6.*t*.14+7.*position.x)*.036;
 float d=pow(position.z,6.)*.91+.09;
 color=mix(vec3(.55,.8,1.),vec3(1.,.63,.27),step(.62,position.x+position.z*.35))*smoothstep(0.,.36,z)*(.08+1.2*d)*(.5+.5*energy);
 gl_Position=vec4(p,.999,1.);gl_PointSize=(.7+6.*d*z)*(1.+speed*1.7);
 }`,
    fragmentShader: `
 varying vec3 color;void main(){vec2 p=gl_PointCoord-.5;gl_FragColor=vec4(color,1.-smoothstep(.04,.51,length(p)));}`,
  });
  const ob = new T.Points(a, s);
  ob.frustumCulled = false;
  ob.renderOrder = 50;
  scene.add(ob);
  return s;
}
export function light(canvas: HTMLCanvasElement, scene: T.Scene, cam: T.Camera) {
  const r = new T.WebGLRenderer({
    canvas,
    antialias: false,
    preserveDrawingBuffer: true,
    powerPreference: 'high-performance',
  });
  r.setSize(1920, 1080, false);
  r.autoClear = true;
  r.outputColorSpace = T.SRGBColorSpace;
  const hi = new T.WebGLRenderTarget(1920, 1080, {samples: 2});
  const a = new T.WebGLRenderTarget(480, 270, {depthBuffer: false});
  const b = new T.WebGLRenderTarget(480, 270, {depthBuffer: false});
  const quad = (fragmentShader: string, uniforms: Record<string, T.IUniform>) =>
    new T.ShaderMaterial({vertexShader: fullVert, fragmentShader, uniforms, depthTest: false, depthWrite: false});
  const bg = quad(backdrop, {t: {value: 0}, energy: {value: 0}, warp: {value: 0}, side: {value: 0}});
  const sky = mesh(scene, new T.PlaneGeometry(2, 2), bg);
  sky.renderOrder = -20;
  sky.frustumCulled = false;
  const stars = streaks(scene);
  const blur = quad(bloom, {frame: {value: hi.texture}, unit: {value: new T.Vector2()}, first: {value: 1}});
  const final = quad(finish, {
    frame: {value: hi.texture},
    glow: {value: b.texture},
    t: {value: 0},
    impact: {value: 0},
    speed: {value: 0},
  });
  const plane = new T.Mesh(new T.PlaneGeometry(2, 2), blur);
  plane.frustumCulled = false;
  const neutral = new T.Camera();
  function draw(x: Frame) {
    const {s, t, len, name, hit, amp, map} = x;
    const speed = Math.max(1 - range(s, 0, 0.31), range(s, len - 0.23, len)) ** 2;
    bg.uniforms.t.value = stars.uniforms.t.value = final.uniforms.t.value = t;
    bg.uniforms.energy.value = stars.uniforms.energy.value = hit;
    bg.uniforms.side.value = name === 'cn' ? -0.72 : ['us', 'home', 'ambush', 'also'].includes(name) ? 0.72 : 0;
    bg.uniforms.warp.value = stars.uniforms.speed.value = final.uniforms.speed.value = speed;
    final.uniforms.impact.value = hit;
    stars.uniforms.energy.value = map ? amp * 0.28 : hit;
    r.setRenderTarget(hi);
    r.render(scene, cam);
    plane.material = blur;
    blur.uniforms.first.value = 1;
    blur.uniforms.frame.value = hi.texture;
    blur.uniforms.unit.value.set(1.42 / 480, 0);
    r.setRenderTarget(a);
    r.render(plane, neutral);
    blur.uniforms.first.value = 0;
    blur.uniforms.frame.value = a.texture;
    blur.uniforms.unit.value.set(0, 1.42 / 270);
    r.setRenderTarget(b);
    r.render(plane, neutral);
    plane.material = final;
    r.setRenderTarget(null);
    r.render(plane, neutral);
  }
  return {
    draw,
    destroy: () => {
      scene.traverse((o) => {
        if (o instanceof T.Mesh || o instanceof T.Points) {
          o.geometry.dispose();
          o.material.dispose();
        }
      });
      a.dispose();
      b.dispose();
      hi.dispose();
      plane.geometry.dispose();
      blur.dispose();
      final.dispose();
      r.dispose();
    },
  };
}
