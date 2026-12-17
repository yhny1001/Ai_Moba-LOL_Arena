export const fps = 60,
  duration = 179 * fps,
  w = 1920,
  h = 1080;
export const gold = '#ffdc8e',
  white = '#fffdf5',
  ice = '#82d6ff',
  blue = '#397eff',
  red = '#ff6475',
  night = '#02040a';
export const han = '"PingFang SC","Noto Sans CJK SC",sans-serif',
  condensed = 'Anton',
  latin = 'Rajdhani';
export const clamp = (t: number, lo = 0, hi = 1) => Math.min(hi, Math.max(lo, t));
export const smooth = (t: number) => clamp(t) ** 2 * (3 - 2 * clamp(t));
export const ramp = (t: number, a: number, b: number) => smooth((t - a) / (b - a));
export const out = (t: number) => 1 - (1 - clamp(t)) ** 4;
export const lerp = (x: number, y: number, k: number) => x + (y - x) * k;
export const frac = (n: number) => n - Math.floor(n);
export const rand = (n: number) => frac(Math.sin(n * 31.76731 + 5.229) * 67752.542);
export const tau = 2 * Math.PI;

type Role = {
  id: string;
  name: string;
  club: 'AML' | 'CNL';
  role: string;
  en: string;
  at: number;
  x: number;
  y: number;
};
export const roster: Role[] = [
  {id: 'gemini', name: 'Gemini', club: 'AML', role: '上单', en: 'TOP', at: 79, x: 0.387, y: 0.442},
  {id: 'glm', name: 'GLM', club: 'CNL', role: '上单', en: 'TOP', at: 84, x: 0.55, y: 0.337},
  {id: 'grok', name: 'Grok', club: 'AML', role: '打野', en: 'JUNGLE', at: 89, x: 0.492, y: 0.488},
  {id: 'qwen', name: 'Qwen', club: 'CNL', role: '打野', en: 'JUNGLE', at: 95, x: 0.612, y: 0.373},
  {id: 'muse', name: 'Muse', club: 'AML', role: '辅助', en: 'SUPPORT', at: 102, x: 0.45, y: 0.385},
  {id: 'seed', name: 'Seed', club: 'CNL', role: '辅助', en: 'SUPPORT', at: 107, x: 0.59, y: 0.355},
  {id: 'claude', name: 'Claude', club: 'AML', role: '中单', en: 'MID', at: 113, x: 0.512, y: 0.318},
  {id: 'deepseek', name: 'DeepSeek', club: 'CNL', role: '中单', en: 'MID', at: 120, x: 0.538, y: 0.5},
  {id: 'gpt', name: 'GPT', club: 'AML', role: '射手', en: 'ADC', at: 125, x: 0.41, y: 0.416},
  {id: 'kimi', name: 'Kimi', club: 'CNL', role: '射手', en: 'ADC', at: 132, x: 0.586, y: 0.434},
];
export const role = (id: string) => roster.find((r) => r.id === id.toLowerCase())!;
export const team = (id: string) => (role(id).club === 'AML' ? red : ice);
export const portrait = (id: string) => (id === 'deepseek' ? 'focus' : id);
export type Actor = [number, number, number, number, number];
export type Moment = [number, Actor[], number[]];
export type Play = {tick: number; f: number; actor: number; target: number; assists: number[]; stolen: boolean};
export type Take = {
  key: string;
  from: number;
  trim: number;
  players: string[];
  focus: string;
  seat: number;
  ledger: Moment[];
  news: Play[];
};
export type Line = {start: number; end: number; text: string; who: string; cue: string};
export type Timeline = {takes: Take[]; images: string[]; captions: Line[]};
export type Media = Timeline & {art: Record<string, HTMLImageElement>};
type Ink = string | CanvasGradient;
type Point = [number, number];

export class Stage {
  constructor(
    public g: CanvasRenderingContext2D,
    public media: Media,
    public f: number,
  ) {}
  get t() {
    return this.f / fps;
  }
  draw(fn: () => void, opacity = 1) {
    if (opacity <= 0) return;
    this.g.save();
    this.g.globalAlpha *= clamp(opacity);
    fn();
    this.g.restore();
  }
  rect(x: number, y: number, width: number, height: number, color: Ink, opacity = 1) {
    const g = this.g;
    if (opacity <= 0) return;
    const a = g.globalAlpha;
    g.globalAlpha *= clamp(opacity);
    g.fillStyle = color;
    g.fillRect(x, y, width, height);
    g.globalAlpha = a;
  }
  wash(color: Ink, opacity = 1) {
    this.rect(0, 0, w, h, color, opacity);
  }
  paint(pts: Point[], color?: Ink) {
    const g = this.g;
    g.beginPath();
    pts.forEach(([x, y], i) => (i ? g.lineTo(x, y) : g.moveTo(x, y)));
    g.closePath();
    if (color) {
      g.fillStyle = color;
      g.fill();
    } else g.clip();
  }
  line(a: number, b: number, c: number, d: number, color: Ink, thick = 1) {
    const g = this.g;
    g.beginPath();
    g.moveTo(a, b);
    g.lineTo(c, d);
    g.strokeStyle = color;
    g.lineWidth = thick;
    g.stroke();
  }
  grad(x: number, y: number, x2: number, y2: number, ...colors: string[]) {
    const ramp = this.g.createLinearGradient(x, y, x2, y2);
    colors.forEach((c, i) => ramp.addColorStop(i / (colors.length - 1), c));
    return ramp;
  }
  word(
    str: string,
    x: number,
    y: number,
    px: number,
    color: Ink = white,
    font = han,
    align: CanvasTextAlign = 'center',
    tracking = 0,
    limit = 1860,
    weight = 700,
  ) {
    const g = this.g;
    g.font = (font === condensed ? '400' : weight) + ' ' + px + 'px ' + font;
    g.textAlign = align;
    g.textBaseline = 'middle';
    g.letterSpacing = tracking + 'px';
    g.fillStyle = color;
    g.fillText(str, x, y, limit);
    g.letterSpacing = '0px';
  }
  glow(x: number, y: number, r: number, c: string, alpha = 1, ratio = 1) {
    this.draw(() => {
      const g = this.g;
      g.translate(x, y);
      g.scale(1, ratio);
      g.globalCompositeOperation = 'screen';
      const fill = g.createRadialGradient(0, 0, 0, 0, 0, r);
      fill.addColorStop(0, c);
      fill.addColorStop(0.31, c + '83');
      fill.addColorStop(0.72, c + '1b');
      fill.addColorStop(1, c + '00');
      this.rect(-r, -r, r * 2, r * 2, fill);
    }, alpha);
  }
  // A real camera push or pull around a registered point in the original painting.
  frame(name: string, z = 1, fx = 0.5, fy = 0.5, dx = 0, dy = 0, roll = 0, over?: () => void) {
    const g = this.g;
    this.draw(() => {
      const s = Math.max(z, 1 + Math.abs(roll) * 1.84);
      const x = clamp(fx * w * (1 - s) + dx, w * (1 - s) + 1080 * Math.abs(roll), -1080 * Math.abs(roll));
      const y = clamp(fy * h * (1 - s) + dy, h * (1 - s) + 1030 * Math.abs(roll), -1030 * Math.abs(roll));
      g.translate(960, 540);
      g.rotate(roll);
      g.translate(x - 960, y - 540);
      g.scale(s, s);
      g.drawImage(this.media.art[name], 0, 0, w, h);
      over?.();
    });
  }
  face(id: string, x: number, y: number, bw: number, bh: number, z = 1, shift = 0) {
    const g = this.g,
      a = role(id);
    const raw = this.media.art[portrait(a.id)];
    this.draw(() => {
      g.beginPath();
      g.rect(x, y, bw, bh);
      g.clip();
      const scale = Math.max(bw / (w * 0.443), bh / (h * 0.681)) * z;
      const left = clamp(x + bw * 0.5 - w * scale * a.x + shift, x + bw - w * scale, x);
      const top = clamp(y + bh * 0.435 - h * scale * a.y, y + bh - h * scale, y);
      g.drawImage(raw, left, top, w * scale, h * scale);
    });
  }
  vignette(alpha = 0.55, x = 960, y = 475) {
    const c = this.g.createRadialGradient(x, y, 275, x, y, 1230);
    c.addColorStop(0, '#00030a00');
    c.addColorStop(0.53, '#00031549');
    c.addColorStop(1, '#00030f');
    this.wash(c, alpha);
  }
  spark(x: number, y: number, color: string, energy: number) {
    if (energy <= 0) return;
    this.glow(x, y, 330, color, 0.25 * energy);
    this.glow(x, y, 510, color, 0.7 * energy, 0.034);
    this.glow(x, y, 90, white, energy, 0.13);
    this.glow(x, y, 35, white, 0.84 * energy);
  }
  // Parallax motes are sampled by time so parallel Remotion workers see the same shutter.
  dust(t: number, kind: 'embers' | 'air' | 'paper', strength = 1, c = gold, count = 80) {
    const g = this.g;
    this.draw(() => {
      const paper = kind === 'paper';
      g.globalCompositeOperation = paper ? 'source-over' : 'screen';
      for (let i = 0; i < count; i++) {
        const a = rand(i + 33),
          b = rand(i + 3025),
          s = rand(i + 200) ** 3;
        const wind = kind === 'embers' ? 120 : paper ? 42 : 9;
        const x = frac(a + (wind * (s + 0.38) * t + 23 * Math.sin(t * 0.72 + i)) / 2150) * 2150 - 115;
        const y =
          frac(b + ((paper ? 1 : -1) * t * wind * (s + 0.18) * 1.35 + 16 * Math.cos(i + t * 0.49)) / 1240) * 1240 -
          80;
        const size = paper ? 4 + 18 * s : kind === 'embers' ? 1.5 + 5 * s : 1.2 + s * 5;
        const tint = i % 5 === 0 ? white : paper && i % 3 === 0 ? gold : c;
        const opacity = strength * (0.1 + s * 0.5 + 0.32 * Math.abs(Math.sin(i * 17 + t * 0.77)));
        if (paper) {
          g.save();
          g.translate(x, y);
          g.rotate(t * (0.8 + b) + i);
          g.transform(1, 0, 0.28, 1, 0, 0);
          this.rect(-size * 0.5, -size * 0.25, size, size * 0.58 * Math.sin(t * (1.5 + a) + i), tint, opacity);
          g.restore();
        } else if (kind === 'embers') {
          g.save();
          g.translate(x, y);
          g.rotate(-1 + 0.22 * a);
          this.rect(-size, -0.6, size * (1 + s * 3), 1 + 1.8 * s, tint, opacity);
          g.restore();
        } else {
          g.fillStyle = tint;
          g.beginPath();
          g.arc(x, y, size / 2, 0, tau);
          const o = g.globalAlpha;
          g.globalAlpha *= clamp(opacity);
          g.fill();
          g.globalAlpha = o;
        }
      }
    });
  }
  blade(progress: number, color: string, flip = false, opacity = 1) {
    if (progress < 0 || progress > 1) return;
    this.draw(() => {
      const g = this.g;
      if (flip) {
        g.translate(w, 0);
        g.scale(-1, 1);
      }
      const x = -760 + progress * 3620;
      g.transform(1, 0, -0.34, 1, x, 0);
      g.globalCompositeOperation = 'screen';
      this.rect(
        -490,
        0,
        760,
        h,
        this.grad(-490, 0, 270, 0, color + '00', color + '10', color + '48', color + '00'),
      );
      this.rect(-20, 0, 8, h, color, 0.36);
      this.rect(-65, 0, 2, h, white, 0.22);
    }, opacity);
  }
  flash(s: number, len = 0.23, gain = 0.35, c = white) {
    const d = (this.t - s) / len;
    if (d >= 0 && d < 1) this.wash(c, gain * (1 - d) ** 3);
  }
  shade(start = 735, amount = 0.9) {
    this.rect(0, start, w, h - start, this.grad(0, start, 0, h, '#02040a00', '#02040a77', '#010309f7'), amount);
  }
  caption(battle: boolean) {
    const cap = this.media.captions.find((q) => q.start <= this.f && this.f < q.end);
    if (!cap || cap.cue === 'hook_c' || (cap.cue === 'challenge_alt' && cap.text.startsWith('它，'))) return;
    const caster = cap.who === 'OB',
      speaker = !caster && cap.who !== 'VO';
    const at = this.f - cap.start;
    const s = out(at / 7);
    this.draw(
      () => {
        const g = this.g;
        const y = (battle ? 969 : 957) + (1 - s) * 8;
        let size = caster ? 57 : 49;
        if (cap.text.length > 21) size = 46;
        const body = cap.text;
        g.font = '700 ' + size + 'px ' + han;
        g.letterSpacing = '1.5px';
        const width = g.measureText(body).width + 86;
        const color = caster ? gold : speaker ? team(cap.who) : white;
        const x = 960 - width / 2;
        this.rect(
          x - 130,
          y - 48,
          width + 260,
          98,
          this.grad(
            x - 130,
            y,
            x + width + 130,
            y,
            '#01040a00',
            '#01040a77',
            '#01040a85',
            '#01040a77',
            '#01040a00',
          ),
          0.84,
        );
        g.shadowColor = '#000';
        g.shadowBlur = 8;
        g.shadowOffsetY = 3;
        const reveal = body.indexOf('当野刷');
        if (cap.cue === 'qwen' && reveal > 0) {
          // Let the replay's simultaneous takedowns reveal the last word.
          const play = this.media.takes.find((take) => take.key === 'qwen')!;
          const frame = this.f - (play.from + play.news.at(-1)!.f);
          const enter = out((frame + 1) / 9);
          const lead = body.slice(0, reveal);
          const last = body.slice(reveal);
          const offset = g.measureText(lead).width * 0.5 + 4;
          g.font = '700 ' + (size + 8) + 'px ' + han;
          const shift = g.measureText(last).width * 0.5 + 4;
          this.word(lead, 960 - shift * ramp(frame, -9, 1), y, size, white, han, 'center', 1.5);
          this.draw(() => {
            this.word(last, 960 + offset, y + 12 * (1 - enter), size + 8, gold, han, 'center', 1.5);
            const pulse = 1 - ramp(frame, 7, 35);
            this.glow(960 + offset + shift * (2 * enter - 1), y + 35, 91, gold, 0.6 * pulse, 0.18);
          }, enter);
        } else {
          this.word(body, 960, y, size, white, han, 'center', 1.5, 1640);
        }
        g.shadowColor = 'transparent';
        if (speaker || caster) {
          const l = Math.min(78, 0.134 * width);
          this.rect(x - l * s, y - 2, l * s, 4, this.grad(x - l, y, x, y, color + '00', color));
          this.rect(1920 - x, y - 2, l * s, 4, this.grad(1920 - x, y, 1920 - x + l, y, color, color + '00'));
        }
      },
      0.73 + 0.27 * s,
    );
  }
}
