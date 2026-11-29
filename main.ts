// news-image-20261129 — "The World Front"
// A 1024x1024 PNG newspaper front page summing up Sunday 29 November 2026.
// Written from scratch for entry #68 (lottery ticket).
// Node 22 standard library only (fs, path, zlib). No network, no files read
// at runtime, no clock, no random, no fetch. The program is fully
// deterministic: the same environment always produces identical bytes.
//
// Env levers (all optional, clamped):
//   HERO_WORDING  default|alt  (default) — hero headline wording
//   PALETTE       classic|night|blue (classic)
//   GRID_COLS     3|4 (4) — grid columns for the story grid
//   STORY_COUNT   10..45 (45) — how many of the 45 stories to draw
//   REGION_COUNT  1..10 (10) — how many regions to draw from
//   LEAD_LAYOUT   1|2 (1) — 1 = two lead boxes side by side, 2 = stacked
//   HERO_SCALE    4..6 (5) — hero headline scale
//   DEBUG_FIT     1 — print fit diagnostics
import * as fs from "node:fs";
import * as path from "node:path";
import * as zlib from "node:zlib";

// ---------------------------------------------------------- PNG encoding
// CRC-32 (IEEE polynomial, reflected). Built once at startup.
const CRC: number[] = [];
for (let i = 0; i < 256; i++) {
  let v = i;
  for (let b = 0; b < 8; b++) v = (v & 1) !== 0 ? 0xedb88320 ^ (v >>> 1) : v >>> 1;
  CRC.push(v >>> 0);
}
function crc32(data: Buffer): number {
  let c = 0xffffffff;
  for (let i = 0; i < data.length; i++) c = CRC[(c ^ data[i]) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}
function pngChunk(kind: string, data: Buffer): Buffer {
  const out = Buffer.alloc(12 + data.length);
  out.writeUInt32BE(data.length, 0);
  out.write(kind, 4, 4, "ascii");
  data.copy(out, 8);
  const sum = crc32(Buffer.concat([Buffer.from(kind, "ascii"), data]));
  out.writeUInt32BE(sum, 8 + data.length);
  return out;
}
function encodePNG(w: number, h: number, rgb: Uint8Array): Buffer {
  const hdr = Buffer.alloc(13);
  hdr.writeUInt32BE(w, 0);
  hdr.writeUInt32BE(h, 4);
  hdr[8] = 8; // 8-bit depth
  hdr[9] = 2; // truecolour RGB
  hdr[10] = 0; // compression: deflate
  hdr[11] = 0; // filter: adaptive (we use none)
  hdr[12] = 0; // no interlace
  const raw = Buffer.alloc(h * (1 + w * 3));
  for (let y = 0; y < h; y++) {
    raw[y * (1 + w * 3)] = 0; // filter type 0 (none) for this row
    const row = Buffer.from(rgb.buffer, rgb.byteOffset + y * w * 3, w * 3);
    row.copy(raw, y * (1 + w * 3) + 1);
  }
  const idat = zlib.deflateSync(raw, { level: 9 });
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    pngChunk("IHDR", hdr),
    pngChunk("IDAT", idat),
    pngChunk("IEND", Buffer.alloc(0)),
  ]);
}

// ------------------------------------------------------------- pixel sheet
type RGB = [number, number, number];
class Sheet {
  readonly w: number;
  readonly h: number;
  readonly data: Uint8Array;
  constructor(w: number, h: number, bg: RGB) {
    this.w = w;
    this.h = h;
    this.data = new Uint8Array(w * h * 3);
    this.fill(bg);
  }
  fill(c: RGB): void {
    for (let i = 0; i < this.w * this.h; i++) {
      this.data[i * 3] = c[0];
      this.data[i * 3 + 1] = c[1];
      this.data[i * 3 + 2] = c[2];
    }
  }
  set(x: number, y: number, c: RGB): void {
    if (x < 0 || y < 0 || x >= this.w || y >= this.h) return;
    const i = (y * this.w + x) * 3;
    this.data[i] = c[0];
    this.data[i + 1] = c[1];
    this.data[i + 2] = c[2];
  }
  box(x: number, y: number, w: number, h: number, c: RGB): void {
    for (let yy = y; yy < y + h; yy++)
      for (let xx = x; xx < x + w; xx++) this.set(xx, yy, c);
  }
  hbar(x: number, y: number, w: number, c: RGB, t = 1): void {
    this.box(x, y, w, t, c);
  }
  vbar(x: number, y: number, h: number, c: RGB, t = 1): void {
    this.box(x, y, t, h, c);
  }
  // Bresenham line.
  seg(x0: number, y0: number, x1: number, y1: number, c: RGB): void {
    const dx = Math.abs(x1 - x0);
    const dy = -Math.abs(y1 - y0);
    const sx = x0 < x1 ? 1 : -1;
    const sy = y0 < y1 ? 1 : -1;
    let err = dx + dy;
    let x = x0;
    let y = y0;
    for (;;) {
      this.set(x, y, c);
      if (x === x1 && y === y1) break;
      const e2 = 2 * err;
      if (e2 >= dy) { err += dy; x += sx; }
      if (e2 <= dx) { err += dx; y += sy; }
    }
  }
  disc(cx: number, cy: number, r: number, c: RGB): void {
    for (let yy = cy - r; yy <= cy + r; yy++)
      for (let xx = cx - r; xx <= cx + r; xx++) {
        const dx = xx - cx;
        const dy = yy - cy;
        if (dx * dx + dy * dy <= r * r) this.set(xx, yy, c);
      }
  }
  // Filled triangle via barycentric test.
  tri(x0: number, y0: number, x1: number, y1: number, x2: number, y2: number, c: RGB): void {
    const loX = Math.min(x0, x1, x2);
    const hiX = Math.max(x0, x1, x2);
    const loY = Math.min(y0, y1, y2);
    const hiY = Math.max(y0, y1, y2);
    const d = (x1 - x0) * (y2 - y0) - (y1 - y0) * (x2 - x0);
    if (d === 0) return;
    for (let y = loY; y <= hiY; y++) {
      for (let x = loX; x <= hiX; x++) {
        const a = ((x1 - x) * (y2 - y) - (y1 - y) * (x2 - x)) / d;
        const b = ((x2 - x) * (y0 - y) - (y2 - y) * (x0 - x)) / d;
        if (a >= 0 && b >= 0 && 1 - a - b >= 0) this.set(x, y, c);
      }
    }
  }
}

// ------------------------------------------------------------ bitmap font
// A hand-built 5-wide by 7-tall bitmap font. Each glyph is 7 rows of 5
// bits ("1" = ink). Lowercase renders as its uppercase form. Unknown
// characters fall back to a blank.
const FONT: Record<string, string[]> = {
  A: ["01110", "10001", "10001", "11111", "10001", "10001", "10001"],
  B: ["11110", "10001", "10001", "11110", "10001", "10001", "11110"],
  C: ["01110", "10001", "10000", "10000", "10000", "10001", "01110"],
  D: ["11110", "10001", "10001", "10001", "10001", "10001", "11110"],
  E: ["11111", "10000", "10000", "11110", "10000", "10000", "11111"],
  F: ["11111", "10000", "10000", "11110", "10000", "10000", "10000"],
  G: ["01110", "10001", "10000", "10111", "10001", "10001", "01111"],
  H: ["10001", "10001", "10001", "11111", "10001", "10001", "10001"],
  I: ["01110", "00100", "00100", "00100", "00100", "00100", "01110"],
  J: ["00111", "00010", "00010", "00010", "00010", "10010", "01100"],
  K: ["10001", "10010", "10100", "11000", "10100", "10010", "10001"],
  L: ["10000", "10000", "10000", "10000", "10000", "10000", "11111"],
  M: ["10001", "11011", "10101", "10101", "10001", "10001", "10001"],
  N: ["10001", "11001", "10101", "10011", "10001", "10001", "10001"],
  O: ["01110", "10001", "10001", "10001", "10001", "10001", "01110"],
  P: ["11110", "10001", "10001", "11110", "10000", "10000", "10000"],
  Q: ["01110", "10001", "10001", "10001", "10101", "10010", "01101"],
  R: ["11110", "10001", "10001", "11110", "10100", "10010", "10001"],
  S: ["01111", "10000", "10000", "01110", "00001", "00001", "11110"],
  T: ["11111", "00100", "00100", "00100", "00100", "00100", "00100"],
  U: ["10001", "10001", "10001", "10001", "10001", "10001", "01110"],
  V: ["10001", "10001", "10001", "10001", "10001", "01010", "00100"],
  W: ["10001", "10001", "10001", "10101", "10101", "11011", "10001"],
  X: ["10001", "10001", "01010", "00100", "01010", "10001", "10001"],
  Y: ["10001", "10001", "01010", "00100", "00100", "00100", "00100"],
  Z: ["11111", "00001", "00010", "00100", "01000", "10000", "11111"],
  "0": ["01110", "10001", "10011", "10101", "11001", "10001", "01110"],
  "1": ["00100", "01100", "00100", "00100", "00100", "00100", "01110"],
  "2": ["01110", "10001", "00001", "00110", "01000", "10000", "11111"],
  "3": ["11111", "00010", "00100", "00010", "00001", "10001", "01110"],
  "4": ["00010", "00110", "01010", "10010", "11111", "00010", "00010"],
  "5": ["11111", "10000", "11110", "00001", "00001", "10001", "01110"],
  "6": ["00110", "01000", "10000", "11110", "10001", "10001", "01110"],
  "7": ["11111", "00001", "00010", "00100", "01000", "01000", "01000"],
  "8": ["01110", "10001", "10001", "01110", "10001", "10001", "01110"],
  "9": ["01110", "10001", "10001", "01111", "00001", "00010", "01100"],
  " ": ["00000", "00000", "00000", "00000", "00000", "00000", "00000"],
  ".": ["00000", "00000", "00000", "00000", "00000", "01100", "01100"],
  ",": ["00000", "00000", "00000", "00000", "01100", "00100", "01000"],
  ":": ["00000", "01100", "01100", "00000", "01100", "01100", "00000"],
  ";": ["00000", "01100", "01100", "00000", "01100", "00100", "01000"],
  "!": ["00100", "00100", "00100", "00100", "00100", "00000", "00100"],
  "?": ["01110", "10001", "00001", "00110", "00100", "00000", "00100"],
  "'": ["00100", "00100", "01000", "00000", "00000", "00000", "00000"],
  "-": ["00000", "00000", "00000", "01110", "00000", "00000", "00000"],
  "(": ["00010", "00100", "01000", "01000", "01000", "00100", "00010"],
  ")": ["01000", "00100", "00010", "00010", "00010", "00100", "01000"],
  "/": ["00001", "00010", "00010", "00100", "01000", "01000", "10000"],
  "%": ["11001", "11010", "00010", "00100", "01000", "01011", "10011"],
  "&": ["01100", "10010", "10100", "01000", "10101", "10010", "01101"],
  "+": ["00000", "00100", "00100", "11111", "00100", "00100", "00000"],
  "=": ["00000", "00000", "11111", "00000", "11111", "00000", "00000"],
  $: ["00100", "01111", "10100", "01110", "00101", "11110", "00100"],
  '"': ["01010", "01010", "00000", "00000", "00000", "00000", "00000"],
  _: ["00000", "00000", "00000", "00000", "00000", "00000", "11111"],
  "*": ["00000", "10101", "01110", "11111", "01110", "10101", "00000"],
};
const ADV = 6; // glyph advance in font units (5 px + 1 px gap)
const LINE = 8; // line height in font units (7 px + 1 px gap)

function measure(s: string, scale: number): number {
  return s.length * ADV * scale - scale;
}
function drawChar(s: Sheet, ch: string, x: number, y: number, sc: number, c: RGB): void {
  const g = FONT[ch.toUpperCase()] ?? FONT[" "];
  for (let r = 0; r < 7; r++) {
    for (let col = 0; col < 5; col++) {
      if (g[r][col] === "1") s.box(x + col * sc, y + r * sc, sc, sc, c);
    }
  }
}
function drawStr(s: Sheet, text: string, x: number, y: number, sc: number, c: RGB): number {
  let cx = x;
  for (const ch of text) {
    drawChar(s, ch, cx, y, sc, c);
    cx += ADV * sc;
  }
  return cx;
}
function drawStrCenter(s: Sheet, text: string, cx: number, y: number, sc: number, c: RGB): void {
  drawStr(s, text, cx - Math.floor(measure(text, sc) / 2), y, sc, c);
}
// Greedy word wrap: returns lines that fit maxW. Words are never dropped;
// a single word wider than maxW is split by characters.
function wrapText(s: string, maxW: number, sc: number): string[] {
  const words = s.split(" ");
  const lines: string[] = [];
  let cur = "";
  for (const w of words) {
    const trial = cur === "" ? w : cur + " " + w;
    if (measure(trial, sc) <= maxW) {
      cur = trial;
    } else {
      if (cur !== "") lines.push(cur);
      if (measure(w, sc) <= maxW) {
        cur = w;
      } else {
        let rest = w;
        while (measure(rest, sc) > maxW) {
          let take = 0;
          while (take < rest.length && measure(rest.slice(0, take + 1), sc) <= maxW) take++;
          if (take === 0) take = 1;
          lines.push(rest.slice(0, take));
          rest = rest.slice(take);
        }
        cur = rest;
      }
    }
  }
  if (cur !== "") lines.push(cur);
  return lines;
}

// ------------------------------------------------------------ story data
// 45 stories, verified 29 November 2026, across 10 regions. The hero is
// the first story; the half-leads are the first stories of the next two
// regions. `m` is a pictogram key: blast, court, globe, vote, chip, money,
// flag, quake, health, plane, star, sport.
// Four stories from the first research pass were CUT as stale for this day:
// Hormuz tanker mines (25-26 Nov), Pakistani astronaut (25 Nov),
// FCC/SpaceX Starmind approval (25 Nov), Binance hack (29 Oct).
interface Story { h: string; m: string }
interface Region { region: string; stories: Story[] }
const REGIONS: Region[] = [
  { region: "SOUTHEAST ASIA", stories: [
    { h: "Myanmar airstrikes kill 60 in 3 days", m: "blast" },
    { h: "Duterte ICC trial opens in The Hague", m: "court" },
    { h: "Thailand bans mining chemicals", m: "globe" },
    { h: "Thailand, Myanmar to test rivers", m: "globe" },
  ]},
  { region: "EUROPE", stories: [
    { h: "Spain votes as far right eyes power", m: "vote" },
    { h: "Swiss vote on arms exports", m: "vote" },
    { h: "UK welfare hit by cyberattack", m: "chip" },
    { h: "EU leaders fail to agree budget", m: "money" },
    { h: "Georgia rallies for EU path", m: "flag" },
  ]},
  { region: "MIDDLE EAST", stories: [
    { h: "Pakistan sends troops to Saudi Arabia", m: "flag" },
    { h: "Netanyahu, Eisenkot meet", m: "vote" },
    { h: "Gaza strike kills two MSF staff", m: "blast" },
    { h: "Saudi strikes Ras Isa port", m: "blast" },
    { h: "Iraq gives French IS men life terms", m: "court" },
  ]},
  { region: "NORTH AMERICA", stories: [
    { h: "5.0 quake shakes Los Angeles", m: "quake" },
    { h: "United Fidelity Bank seized by US", m: "money" },
    { h: "Court to rule on AR-15 bans", m: "court" },
    { h: "Black Friday sales hit $13.1bn record", m: "money" },
    { h: "Driver dies after Minneapolis attack", m: "blast" },
  ]},
  { region: "AFRICA", stories: [
    { h: "Uganda begins Ebola trial", m: "health" },
    { h: "Congo Ebola cases pass 12,000", m: "health" },
    { h: "Mashaba elected Johannesburg mayor", m: "vote" },
    { h: "383,000 flee Sudan's Kordofan", m: "globe" },
  ]},
  { region: "LATIN AMERICA", stories: [
    { h: "El Nino floods hit Peru and Ecuador", m: "globe" },
    { h: "Argentina loses Falklands bid", m: "court" },
    { h: "Peru helicopter crash kills eight", m: "plane" },
    { h: "Honduras bus crash kills nine", m: "blast" },
    { h: "Sao Paulo police raids kill 84", m: "flag" },
  ]},
  { region: "EAST ASIA", stories: [
    { h: "Taiwan DPP gains, KMT holds Taipei", m: "vote" },
    { h: "China vows reunification", m: "flag" },
    { h: "Seoul denies Taiwan intel offer", m: "flag" },
    { h: "Kim may visit China in December", m: "flag" },
  ]},
  { region: "SOUTH ASIA", stories: [
    { h: "Stalin rejects INDIA bloc plea", m: "vote" },
    { h: "Jharkhand SUV crash kills 13", m: "blast" },
    { h: "Two killed in Bangladesh clashes", m: "blast" },
    { h: "Afghan school blast kills 10", m: "blast" },
  ]},
  { region: "OCEANIA", stories: [
    { h: "Coalition wins Victoria election", m: "vote" },
    { h: "Bondi hero wins top bravery award", m: "star" },
    { h: "NZ PM holds coalition talks", m: "vote" },
    { h: "NZ qualify for World Cup", m: "sport" },
    { h: "Australia drop Lyon for NZ Tests", m: "sport" },
  ]},
  { region: "WORLD", stories: [
    { h: "Nvidia chips found at China site", m: "chip" },
    { h: "OpenAI countersues Apple over secrets", m: "court" },
    { h: "Webb finds ancient galaxy", m: "star" },
    { h: "England seal T20 series", m: "sport" },
  ]},
];

// ------------------------------------------------------------------ themes
interface Theme { paper: RGB; ink: RGB; accent: RGB; tag: RGB; rule: RGB; soft: RGB }
const THEMES: Record<string, Theme> = {
  classic: { paper: [246, 241, 227], ink: [20, 18, 16], accent: [166, 30, 30], tag: [30, 74, 107], rule: [20, 18, 16], soft: [120, 112, 96] },
  night: { paper: [16, 20, 24], ink: [237, 230, 214], accent: [224, 160, 48], tag: [120, 190, 220], rule: [237, 230, 214], soft: [150, 148, 138] },
  blue: { paper: [234, 240, 246], ink: [16, 35, 58], accent: [176, 42, 32], tag: [18, 90, 140], rule: [16, 35, 58], soft: [100, 118, 138] },
};

// --------------------------------------------------------------- env levers
function envInt(name: string, def: number, lo: number, hi: number): number {
  const raw = process.env[name];
  if (raw === undefined || raw === "") return def;
  const n = Math.floor(Number(raw));
  if (!Number.isFinite(n)) return def;
  return Math.max(lo, Math.min(hi, n));
}
function envPick(name: string, def: string, allowed: string[]): string {
  const raw = (process.env[name] ?? "").trim().toLowerCase();
  return allowed.includes(raw) ? raw : def;
}
const HERO_SCALE = envInt("HERO_SCALE", 5, 4, 6);
const STORY_COUNT = envInt("STORY_COUNT", 45, 10, 45);
const REGION_COUNT = envInt("REGION_COUNT", 10, 1, 10);
const LEAD_LAYOUT = envInt("LEAD_LAYOUT", 1, 1, 2);
const GRID_COLS = envInt("GRID_COLS", 4, 3, 4);
const PALETTE = envPick("PALETTE", "classic", ["classic", "night", "blue"]);
const HERO_WORDING = envPick("HERO_WORDING", "default", ["default", "alt"]);
const DEBUG_FIT = process.env.DEBUG_FIT === "1";

// --------------------------------------------------------------- pictograms
// Small drawn marks inside a 24x24 box. Each is built from the same
// primitives as the sheet, so every variant stays deterministic.
function drawMark(s: Sheet, key: string, x: number, y: number, size: number, ink: RGB, acc: RGB): void {
  const u = size / 24;
  const R = (dx: number, dy: number, w: number, h: number, c: RGB) =>
    s.box(Math.round(x + dx * u), Math.round(y + dy * u), Math.max(1, Math.round(w * u)), Math.max(1, Math.round(h * u)), c);
  const T = (x0: number, y0: number, x1: number, y1: number, x2: number, y2: number, c: RGB) =>
    s.tri(Math.round(x + x0 * u), Math.round(y + y0 * u), Math.round(x + x1 * u), Math.round(y + y1 * u), Math.round(x + x2 * u), Math.round(y + y2 * u), c);
  const D = (cx: number, cy: number, r: number, c: RGB) =>
    s.disc(Math.round(x + cx * u), Math.round(y + cy * u), Math.max(1, Math.round(r * u)), c);
  switch (key) {
    case "blast":
      T(12, 1, 6, 12, 18, 12, acc);
      T(12, 12, 4, 22, 20, 22, ink);
      break;
    case "vote":
      R(3, 4, 18, 14, ink);
      R(6, 7, 12, 2, acc);
      R(6, 11, 8, 2, acc);
      R(3, 20, 18, 2, ink);
      break;
    case "court":
      R(2, 4, 20, 3, ink);
      R(5, 8, 2, 12, ink);
      R(11, 8, 2, 12, ink);
      R(17, 8, 2, 12, ink);
      R(3, 20, 18, 2, ink);
      break;
    case "globe":
      D(12, 12, 10, ink);
      D(12, 12, 7, acc);
      break;
    case "chip":
      R(6, 6, 12, 12, ink);
      R(3, 9, 3, 2, acc); R(3, 13, 3, 2, acc);
      R(18, 9, 3, 2, acc); R(18, 13, 3, 2, acc);
      R(9, 3, 2, 3, acc); R(13, 3, 2, 3, acc);
      R(9, 18, 2, 3, acc); R(13, 18, 2, 3, acc);
      break;
    case "money":
      R(2, 6, 20, 12, ink);
      D(12, 12, 5, acc);
      break;
    case "flag":
      R(6, 2, 2, 20, ink);
      R(8, 3, 14, 8, acc);
      break;
    case "health":
      R(10, 3, 4, 18, acc);
      R(3, 10, 18, 4, acc);
      break;
    case "star":
      T(12, 2, 6, 20, 18, 20, acc);
      T(12, 20, 5, 8, 19, 8, ink);
      break;
    case "sport":
      D(12, 12, 10, ink);
      R(9, 4, 6, 3, acc); R(9, 17, 6, 3, acc);
      R(4, 9, 3, 6, acc); R(17, 9, 3, 6, acc);
      break;
    case "plane":
      R(1, 10, 22, 3, ink);
      R(9, 3, 4, 7, ink);
      R(4, 15, 5, 3, acc);
      R(15, 15, 5, 3, acc);
      break;
    case "ship":
      R(4, 6, 16, 5, ink);
      R(11, 2, 2, 5, ink);
      R(13, 3, 7, 3, acc);
      T(3, 12, 21, 12, 12, 21, ink);
      break;
    case "fire":
      T(12, 2, 4, 18, 20, 18, acc);
      T(12, 10, 8, 22, 16, 22, ink);
      break;
    case "rocket":
      T(12, 1, 7, 12, 17, 12, ink);
      R(9, 11, 6, 9, ink);
      R(4, 14, 3, 5, acc);
      R(17, 14, 3, 5, acc);
      R(10, 20, 4, 4, acc);
      break;
    case "quake":
      // zigzag crack over a ground line
      R(11, 1, 2, 4, acc);
      R(9, 5, 2, 4, acc);
      R(13, 9, 2, 4, acc);
      R(9, 13, 2, 4, acc);
      R(11, 17, 2, 4, ink);
      R(2, 21, 20, 2, ink);
      break;
    default:
      D(12, 12, 6, acc);
      break;
  }
}

// ------------------------------------------------------------------- layout
const W = 1024;
const H = 1024;
const M = 30; // outer margin
const CW = W - 2 * M; // content width = 964

const HERO_LINES: Record<string, string> = {
  default: "MYANMAR AIR STRIKES KILL 60 IN THREE DAYS",
  alt: "60 DEAD AS MYANMAR JETS HIT WEDDING AND MARKET",
};
const LEAD_NOTES: Record<string, string> = {
  spain: "Spaniards vote in a snap election; PP tipped first, Vox may hold the balance.",
  pakistan: "Islamabad sends troops under a defence pact after Houthi missile attacks.",
};
function leadNote(h: string): string {
  if (h.includes("Spain")) return LEAD_NOTES.spain;
  if (h.includes("Pakistan")) return LEAD_NOTES.pakistan;
  return "Reported on Sunday 29 November 2026.";
}

function drawMasthead(s: Sheet, t: Theme): number {
  s.box(12, 12, W - 24, H - 24, t.paper);
  s.hbar(12, 12, W - 24, t.rule, 3);
  s.hbar(12, H - 15, W - 24, t.rule, 3);
  s.vbar(12, 12, H - 24, t.rule, 3);
  s.vbar(W - 15, 12, H - 24, t.rule, 3);
  drawStrCenter(s, "THE WORLD FRONT", W / 2, 30, 10, t.ink);
  drawStrCenter(s, "SUNDAY 29 NOVEMBER 2026", W / 2, 106, 3, t.accent);
  s.hbar(M, 136, CW, t.rule, 4);
  s.hbar(M, 142, CW, t.rule, 1);
  return 152;
}

function drawHero(s: Sheet, t: Theme, y: number, hero: Story): number {
  const headW = CW - 170;
  const headline = HERO_LINES[HERO_WORDING];
  const lines = wrapText(headline, headW, HERO_SCALE);
  const heroH = 20 + lines.length * LINE * HERO_SCALE + 10;
  drawStr(s, "MYANMAR - 60 DEAD IN THREE DAYS", M, y, 2, t.accent);
  let cy = y + 20;
  for (const ln of lines) {
    drawStr(s, ln, M, cy, HERO_SCALE, t.ink);
    cy += LINE * HERO_SCALE;
  }
  const pic = Math.min(150, heroH - 30);
  drawMark(s, hero.m, W - M - pic, y + 20, pic, t.ink, t.accent);
  s.hbar(M, y + heroH, CW, t.rule, 2);
  return y + heroH + 12;
}

function drawLead(s: Sheet, t: Theme, x: number, y: number, w: number, h: number,
    region: string, st: Story): void {
  s.box(x, y, w, h, t.paper);
  s.hbar(x, y, w, t.rule, 1);
  s.hbar(x, y + h - 1, w, t.rule, 1);
  s.vbar(x, y, h, t.rule, 1);
  s.vbar(x + w - 1, y, h, t.rule, 1);
  const pad = 12;
  drawStr(s, region, x + pad, y + 10, 1, t.tag);
  drawMark(s, st.m, x + w - pad - 40, y + 8, 40, t.ink, t.accent);
  const head = wrapText(st.h.toUpperCase(), w - 2 * pad - 52, 3);
  let cy = y + 30;
  for (const ln of head.slice(0, 3)) {
    drawStr(s, ln, x + pad, cy, 3, t.ink);
    cy += LINE * 3;
  }
  cy += 6;
  const sum = wrapText(leadNote(st.h), w - 2 * pad, 2);
  for (const ln of sum.slice(0, 2)) {
    drawStr(s, ln, x + pad, cy, 2, t.soft);
    cy += LINE * 2;
  }
}

function drawLeads(s: Sheet, t: Theme, y: number,
    leads: { region: string; h: string; m: string }[]): number {
  if (LEAD_LAYOUT === 2) {
    const h = 104;
    if (leads[0]) drawLead(s, t, M, y, CW, h, leads[0].region, leads[0]);
    if (leads[1]) drawLead(s, t, M, y + h + 10, CW, h, leads[1].region, leads[1]);
    return y + 2 * h + 20;
  }
  // layout 1: two lead boxes side by side
  const gap = 16;
  const w = Math.floor((CW - gap) / 2);
  const h = 146;
  if (leads[0]) drawLead(s, t, M, y, w, h, leads[0].region, leads[0]);
  if (leads[1]) drawLead(s, t, M + w + gap, y, w, h, leads[1].region, leads[1]);
  return y + h + 10;
}

function drawTicker(s: Sheet, t: Theme, y: number, items: Story[]): void {
  let cx = M;
  const maxX = W - M;
  for (const it of items) {
    const txt = it.h.toUpperCase();
    const w = measure(txt, 2);
    if (cx + w > maxX) break;
    drawStr(s, txt, cx, y + 9, 2, t.ink);
    cx += w + 30;
    if (cx < maxX) s.disc(cx - 15, y + 17, 3, t.accent);
  }
}

function drawGrid(s: Sheet, t: Theme, yTop: number, yBottom: number,
    grid: { region: string; h: string; m: string }[]): boolean {
  const cols = GRID_COLS;
  const rows = Math.max(1, Math.ceil(grid.length / cols));
  const cellW = Math.floor(CW / cols);
  const cellH = Math.floor((yBottom - yTop) / rows);
  const leading = 15; // scale-2 glyphs are 14 px tall; 15 leaves a 1 px gap
  const maxLines = Math.max(1, Math.floor((cellH - 6 - 11 - 14) / leading) + 1);
  let adjusted = false;
  grid.forEach((st, idx) => {
    const col = idx % cols;
    const row = Math.floor(idx / cols);
    const x = M + col * cellW;
    const y = yTop + row * cellH;
    if (col > 0) s.vbar(x, y + 4, cellH - 8, t.soft, 1);
    if (row > 0) s.hbar(x + 4, y, cellW - 8, t.soft, 1);
    const ix = x + 8;
    const iy = y + 6;
    drawStr(s, st.region, ix, iy, 1, t.tag);
    // No pictogram in grid cells: at 4 columns the cell is only ~46 px
    // tall, so a mark beside the tag would overlap the first headline
    // line. Marks stay in the hero and lead boxes, where there is room.
    const lines = wrapText(st.h.toUpperCase(), cellW - 20, 2);
    if (lines.length > maxLines) {
      adjusted = true;
      if (DEBUG_FIT) console.log(`DEBUG_FIT overflow: ${lines.length} lines cellH=${cellH} maxLines=${maxLines}: ${st.h}`);
    }
    let cy = iy + 11;
    for (const ln of lines.slice(0, maxLines)) {
      drawStr(s, ln, ix, cy, 2, t.ink);
      cy += leading;
    }
  });
  return adjusted;
}

function drawFooter(s: Sheet, t: Theme, stories: number, regions: number): void {
  const y = H - 40;
  s.hbar(M, y, CW, t.rule, 2);
  drawStrCenter(s, `${stories} STORIES  -  ${regions} REGIONS  -  ALL VERIFIED 29 NOVEMBER 2026`, W / 2, y + 10, 2, t.ink);
}

// ---------------------------------------------------------------------- main
function main(): void {
  const t = THEMES[PALETTE];
  const groups = REGIONS.slice(0, REGION_COUNT);
  // Hero = first story of the first region; half-leads = first stories of
  // the next two regions; everything else fills the grid.
  const hero = groups[0]
    ? { region: groups[0].region, h: groups[0].stories[0].h, m: groups[0].stories[0].m }
    : null;
  const leads: { region: string; h: string; m: string }[] = [];
  for (let gi = 1; gi <= 2 && gi < groups.length; gi++) {
    leads.push({ region: groups[gi].region, h: groups[gi].stories[0].h, m: groups[gi].stories[0].m });
  }
  const rest: { region: string; h: string; m: string }[] = [];
  groups.forEach((g, gi) => {
    g.stories.forEach((st, si) => {
      if ((gi === 0 && si === 0) || (gi === 1 && si === 0) || (gi === 2 && si === 0)) return;
      rest.push({ region: g.region, h: st.h, m: st.m });
    });
  });
  const all = hero ? [hero, ...leads, ...rest] : [...leads, ...rest];
  const drawn = all.slice(0, STORY_COUNT);
  const heroDrawn = drawn[0];
  const leadsDrawn = drawn.slice(1, 1 + leads.length);
  const grid = drawn.slice(1 + leads.length);
  const regionsSeen = new Set(drawn.map((d) => d.region)).size;

  const page = new Sheet(W, H, t.paper);
  let y = drawMasthead(page, t);
  y = drawHero(page, t, y, heroDrawn);
  const leadsEnd = drawLeads(page, t, y, leadsDrawn);
  let adjusted = false;
  if (LEAD_LAYOUT === 1) {
    // ticker strip between the lead boxes and the grid
    const ty = leadsEnd;
    page.hbar(M, ty, CW, t.rule, 1);
    drawTicker(page, t, ty, grid.slice(0, 6));
    page.hbar(M, ty + 34, CW, t.rule, 1);
    const gridTop = ty + 44;
    const gridBottom = H - 44;
    if (grid.length > 0) adjusted = drawGrid(page, t, gridTop, gridBottom, grid);
  } else {
    const gridTop = leadsEnd;
    const gridBottom = H - 44;
    if (grid.length > 0) adjusted = drawGrid(page, t, gridTop, gridBottom, grid);
  }
  drawFooter(page, t, drawn.length, regionsSeen);

  const outDir = process.env.MAKEFUN_OUTPUT_DIR || "out";
  fs.mkdirSync(outDir, { recursive: true });
  const png = encodePNG(W, H, page.data);
  fs.writeFileSync(path.join(outDir, "entry.png"), png);
  const fit = adjusted ? "FIT:ADJUSTED" : "FIT:OK";
  console.log(`stories=${drawn.length} regions=${regionsSeen} ${fit} bytes=${png.length} hero_scale=${HERO_SCALE} layout=${LEAD_LAYOUT} palette=${PALETTE}`);
  if (DEBUG_FIT) console.log(`DEBUG_FIT ${fit} trunc=${adjusted ? "yes" : "no"} gridRows=${Math.ceil(grid.length / GRID_COLS)}`);
}
main();
