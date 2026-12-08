// Draws the app icon (indigo gradient, white ring and check mark) as PNGs with no dependencies.
import { writeFileSync, mkdirSync } from 'node:fs';
import { deflateSync } from 'node:zlib';

const crcTable = Array.from({ length: 256 }, (_, n) => {
  let c = n;
  for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  return c >>> 0;
});
const crc32 = (buf) => { let c = 0xffffffff; for (const b of buf) c = crcTable[(c ^ b) & 0xff] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; };
function chunk(type, data) {
  const len = Buffer.alloc(4); len.writeUInt32BE(data.length);
  const td = Buffer.concat([Buffer.from(type), data]);
  const crc = Buffer.alloc(4); crc.writeUInt32BE(crc32(td));
  return Buffer.concat([len, td, crc]);
}
function png(size, pixel) {
  const raw = Buffer.alloc(size * (size * 4 + 1));
  for (let y = 0; y < size; y++) {
    raw[y * (size * 4 + 1)] = 0;
    for (let x = 0; x < size; x++) {
      const [r, g, b, a] = pixel(x, y);
      raw.set([r, g, b, a], y * (size * 4 + 1) + 1 + x * 4);
    }
  }
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(size, 0); ihdr.writeUInt32BE(size, 4); ihdr[8] = 8; ihdr[9] = 6;
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', ihdr), chunk('IDAT', deflateSync(raw, { level: 9 })), chunk('IEND', Buffer.alloc(0))]);
}
const segDist = (px, py, ax, ay, bx, by) => {
  const dx = bx - ax, dy = by - ay;
  const t = Math.max(0, Math.min(1, ((px - ax) * dx + (py - ay) * dy) / (dx * dx + dy * dy)));
  return Math.hypot(px - (ax + t * dx), py - (ay + t * dy));
};
// Returns white coverage (0..1) at unit coords u,v in [0,1], scaled into `scale` of the canvas.
function glyph(u, v, scale) {
  const x = (u - 0.5) / scale, y = (v - 0.5) / scale;
  const ring = Math.abs(Math.hypot(x, y) - 0.3) < 0.035;
  const check = Math.min(segDist(x, y, -0.13, 0.0, -0.03, 0.1), segDist(x, y, -0.03, 0.1, 0.15, -0.09)) < 0.045;
  return ring || check ? 1 : 0;
}
function icon(size, scale) {
  const S = 3; // supersampling
  return png(size, (px, py) => {
    let cov = 0;
    for (let i = 0; i < S; i++) for (let j = 0; j < S; j++) cov += glyph((px + (i + 0.5) / S) / size, (py + (j + 0.5) / S) / size, scale);
    cov /= S * S;
    const t = (px + py) / (2 * size);
    const bg = [110 + (75 - 110) * t, 108 + (71 - 108) * t, 240 + (201 - 240) * t];
    return [...bg.map((c) => Math.round(c + (255 - c) * cov)), 255];
  });
}
mkdirSync('public/icons', { recursive: true });
writeFileSync('public/icons/icon-192.png', icon(192, 1));
writeFileSync('public/icons/icon-512.png', icon(512, 1));
writeFileSync('public/icons/icon-maskable-512.png', icon(512, 0.8));
writeFileSync('public/icons/apple-touch-icon.png', icon(180, 1));
console.log('Icons written to public/icons');
