// A player's skin from a PNG, set by the test server (mod-server/BedmcpSkin): the client's own skin
// comes from the Microsoft account and client files do not change it. The PNG is decoded here to raw
// RGBA in the mod's skins folder, then /bedmcpskin <player> <name> [slim] sends it to everyone.
import { mkdirSync, writeFileSync, readFileSync, existsSync, cpSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { inflateSync } from 'node:zlib';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const MOD_SRC = join(fileURLToPath(new URL('..', import.meta.url)), 'mod-server', 'bin', 'BedmcpSkin');

// Width, height and RGBA bytes of a PNG (8-bit RGBA, RGB, palette or grey; enough for skin files).
export function readPng(file) {
  const b = readFileSync(file);
  if (b.length < 33 || b.readUInt32BE(0) !== 0x89504e47) throw new Error(`${file} is not a PNG`);
  let p = 8, w = 0, h = 0, depth = 0, ctype = 0, inter = 0, plte = null, trns = null;
  const idat = [];
  while (p + 8 <= b.length) {
    const len = b.readUInt32BE(p), type = b.toString('latin1', p + 4, p + 8), d = b.subarray(p + 8, p + 8 + len);
    if (type === 'IHDR') { w = d.readUInt32BE(0); h = d.readUInt32BE(4); depth = d[8]; ctype = d[9]; inter = d[12]; }
    else if (type === 'PLTE') plte = d;
    else if (type === 'tRNS') trns = d;
    else if (type === 'IDAT') idat.push(d);
    else if (type === 'IEND') break;
    p += 12 + len;
  }
  const ch = { 6: 4, 2: 3, 3: 1, 4: 2, 0: 1 }[ctype];
  if (depth !== 8 || inter || !ch) throw new Error(`${file}: only 8-bit, non-interlaced PNGs (re-save it as a 32-bit PNG)`);
  if (w > 512 || h > 512) return { w, h, pixels: null };
  const raw = inflateSync(Buffer.concat(idat)), stride = w * ch, pixels = Buffer.alloc(w * h * 4);
  let prev = Buffer.alloc(stride);
  for (let y = 0; y < h; y++) {
    const f = raw[y * (stride + 1)], line = Buffer.from(raw.subarray(y * (stride + 1) + 1, (y + 1) * (stride + 1)));
    for (let i = 0; i < stride; i++) {
      const a = i >= ch ? line[i - ch] : 0, up = prev[i], c = i >= ch ? prev[i - ch] : 0;
      const pa = Math.abs(up - c), pb = Math.abs(a - c), pc = Math.abs(a + up - 2 * c);
      line[i] = (line[i] + [0, a, up, (a + up) >> 1, pa <= pb && pa <= pc ? a : pb <= pc ? up : c][f]) & 255;
    }
    for (let x = 0; x < w; x++) {
      const s = x * ch, o = (y * w + x) * 4;
      if (ctype === 6) line.copy(pixels, o, s, s + 4);
      else if (ctype === 2) { line.copy(pixels, o, s, s + 3); pixels[o + 3] = 255; }
      else if (ctype === 3) { const k = line[s]; plte.copy(pixels, o, k * 3, k * 3 + 3); pixels[o + 3] = trns && k < trns.length ? trns[k] : 255; }
      else { pixels[o] = pixels[o + 1] = pixels[o + 2] = line[s]; pixels[o + 3] = ctype === 4 ? line[s + 1] : 255; }
    }
    prev = line;
  }
  return { w, h, pixels };
}

// A slim (Alex-type) skin leaves the right arm's last two columns of the 64x64 layout empty.
export function looksSlim(png) {
  if (!png.pixels || png.w !== 64 || png.h !== 64) return false;
  for (let y = 20; y < 32; y++) for (const x of [54, 55]) if (png.pixels[(y * 64 + x) * 4 + 3] !== 0) return false;
  return true;
}

// Copies the built server mod into a test server (it loads at the next start). True when it changed.
export function installSkinMod(serverDir) {
  const dll = join(MOD_SRC, 'BedmcpSkin.dll');
  if (!existsSync(dll)) return false;
  // Built against LeviLamina 26.60: a native mod from another version could crash the server.
  let version = '';
  try { version = JSON.parse(readFileSync(join(serverDir, 'mods', 'LeviLamina', 'manifest.json'), 'utf8')).version; } catch { return false; }
  if (!/^26\.60\./.test(version)) return false;
  const dst = join(serverDir, 'mods', 'BedmcpSkin');
  const have = join(dst, 'BedmcpSkin.dll');
  if (existsSync(have) && readFileSync(have).equals(readFileSync(dll))) return false;
  mkdirSync(dst, { recursive: true });
  cpSync(MOD_SRC, dst, { recursive: true });
  return true;
}

// Writes the PNG as the raw skin the mod reads; returns the /bedmcpskin arguments.
export function writeSkin(serverDir, file, { slim } = {}) {
  if (!existsSync(file)) throw new Error(`skin: no file ${file}`);
  const png = readPng(file);
  if (png.w !== 64 || (png.h !== 64 && png.h !== 32)) throw new Error(`skin: ${file} is ${png.w}x${png.h}; a skin is 64x64 (or the old 64x32)`);
  const isSlim = slim ?? looksSlim(png);
  const name = createHash('sha1').update(png.pixels).digest('hex').slice(0, 12);
  const dir = join(serverDir, 'mods', 'BedmcpSkin', 'skins');
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, `${name}.rgba`), png.pixels);
  return { name, slim: isSlim, size: `${png.w}x${png.h}` };
}
