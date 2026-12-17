export const BLUE = '#273df2';
export const INK = '#111a35';
export const GRAY = '#546079';
export const LIGHT = '#cfd7e5';
export const roleCodes = {top:'TOP', jungle:'JUG', mid:'MID', adc:'ADC', support:'SUP'};

export const clamp = value => Math.max(0, Math.min(1, value));
export const ease = value => 1 - (1 - clamp(value)) ** 3;

export function txt(c, value, x, y, size = 22, color = INK, weight = 600, align = 'left', font = 'sans') {
  c.fillStyle = color;
  c.textAlign = align;
  c.textBaseline = 'alphabetic';
  const family = font === 'number' ? 'Anton, "Arial Narrow", sans-serif' : 'Arial, "PingFang SC", "Microsoft YaHei", sans-serif';
  c.font = weight + ' ' + size + 'px ' + family;
  c.fillText(String(value), x, y);
}

export function num(c, value, x, y, size = 90, color = INK, align = 'left') {
  txt(c, value, x, y, size, color, 400, align, 'number');
}

export function line(c, x, y, x2, y2, color = LIGHT, width = 1) {
  c.beginPath();
  c.strokeStyle = color;
  c.lineWidth = width;
  c.moveTo(x, y);
  c.lineTo(x2, y2);
  c.stroke();
}

export function rect(c, x, y, w, h, color) {
  c.fillStyle = color;
  c.fillRect(x, y, w, h);
}

export function animate(c, time, delay, draw) {
  const progress = ease((time - delay) / 0.65);
  if (!progress) return;
  c.save();
  c.globalAlpha *= progress;
  c.translate(0, (1 - progress) * 12);
  draw(progress);
  c.restore();
}

export function portrait(c, assets, player, x, y, w, h) {
  const img = assets.faces.byPlayer[player.playerId] || assets.faces.byFamily[player.family];
  c.save();
  c.beginPath();
  c.rect(x, y, w, h);
  c.clip();
  if (img) {
    const scale = Math.max(w / img.width, h / img.height);
    const dw = img.width * scale;
    const dh = img.height * scale;
    c.drawImage(img, x + (w-dw)/2, y + (h-dh)*0.19, dw, dh);
  } else {
    rect(c, x, y, w, h, '#293754');
    const text = player.seat || player.name;
    txt(c, text, x+w/2, y+h*.62, Math.max(14,Math.min(h*.35,w*.29)), '#e6efff', 700, 'center');
  }
  c.restore();
}
