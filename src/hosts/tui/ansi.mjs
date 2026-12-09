export const ANSI = {
  reset: '\x1b[0m',
  bold: '\x1b[1m',
  dim: '\x1b[2m',
  underline: '\x1b[4m',
  inverse: '\x1b[7m',
  red: '\x1b[31m',
  green: '\x1b[32m',
  yellow: '\x1b[33m',
  blue: '\x1b[34m',
  magenta: '\x1b[35m',
  cyan: '\x1b[36m',
  white: '\x1b[37m',
  gray: '\x1b[90m',
  brightRed: '\x1b[91m',
  brightGreen: '\x1b[92m',
  brightYellow: '\x1b[93m',
  brightCyan: '\x1b[96m',
  bgSelected: '\x1b[48;5;237m',
  bgHeader: '\x1b[48;5;235m',
  bgWarn: '\x1b[48;5;52m',
  enterAlt: '\x1b[?1049h',
  exitAlt: '\x1b[?1049l',
  enableMouse: '\x1b[?1000h\x1b[?1006h',
  disableMouse: '\x1b[?1006l\x1b[?1000l',
  hideCursor: '\x1b[?25l',
  showCursor: '\x1b[?25h',
  clearHome: '\x1b[2J\x1b[H',
  home: '\x1b[H',
  clearLine: '\x1b[K',
};

// eslint-disable-next-line no-control-regex
const ANSI_ESCAPE_RE = /\x1b(?:\[[0-?]*[ -/]*[@-~]|\][^\x07\x1b]*(?:\x07|\x1b\\)|[@-Z\\-_])/g;
// eslint-disable-next-line no-control-regex
const CONTROL_CHARS_RE = /[\x00-\x08\x0b-\x1f\x7f-\x9f]/g;

const WIDE_RANGES = [
  [0x1100, 0x115f],
  [0x2329, 0x232a],
  [0x2e80, 0x303e],
  [0x3040, 0xa4cf],
  [0xac00, 0xd7a3],
  [0xf900, 0xfaff],
  [0xfe10, 0xfe19],
  [0xfe30, 0xfe6f],
  [0xff00, 0xff60],
  [0xffe0, 0xffe6],
  [0x1f300, 0x1f9ff],
  [0x1fa70, 0x1faff],
  [0x20000, 0x3fffd],
];

const ZERO_RANGES = [
  [0x0300, 0x036f],
  [0x1ab0, 0x1aff],
  [0x1dc0, 0x1dff],
  [0x200b, 0x200f],
  [0x20d0, 0x20ff],
  [0xfe00, 0xfe0f],
  [0xfe20, 0xfe2f],
];

function inRanges(cp, ranges) {
  for (const [lo, hi] of ranges) {
    if (cp >= lo && cp <= hi) return true;
  }
  return false;
}

export function charWidth(cp) {
  if (cp <= 0x1f || (cp >= 0x7f && cp <= 0x9f)) return 0;
  if (inRanges(cp, ZERO_RANGES)) return 0;
  if (inRanges(cp, WIDE_RANGES)) return 2;
  return 1;
}

export function stripAnsi(text) {
  return String(text ?? '').replace(ANSI_ESCAPE_RE, '');
}

export function sanitizeText(text) {
  return stripAnsi(text)
    .replace(/\r\n/g, '\n')
    .replace(/\r/g, '\n')
    .replace(/\t/g, '  ')
    .replace(CONTROL_CHARS_RE, '');
}

export function sanitizeInline(text) {
  return sanitizeText(text).replace(/\n+/g, ' ').replace(/\s+/g, ' ').trim();
}

export function displayWidth(text) {
  const plain = stripAnsi(text);
  let width = 0;
  for (const ch of plain) {
    width += charWidth(ch.codePointAt(0));
  }
  return width;
}

export function truncatePlain(text, maxWidth, suffix = '…') {
  const clean = String(text ?? '');
  if (maxWidth <= 0) return '';
  if (displayWidth(clean) <= maxWidth) return clean;
  const suffixW = displayWidth(suffix);
  const budget = Math.max(0, maxWidth - suffixW);
  let out = '';
  let used = 0;
  for (const ch of clean) {
    const w = charWidth(ch.codePointAt(0));
    if (used + w > budget) break;
    out += ch;
    used += w;
  }
  return budget === 0 ? suffix.slice(0, maxWidth) : out + suffix;
}

export function clipAnsi(str, maxWidth) {
  if (maxWidth <= 0) return '';
  const input = String(str ?? '');
  let out = '';
  let used = 0;
  let i = 0;
  let hadAnsi = false;
  while (i < input.length) {
    if (input[i] === '\x1b') {
      ANSI_ESCAPE_RE.lastIndex = i;
      const m = ANSI_ESCAPE_RE.exec(input);
      if (m && m.index === i) {
        out += m[0];
        hadAnsi = true;
        i += m[0].length;
        continue;
      }
    }
    const cp = input.codePointAt(i);
    const ch = String.fromCodePoint(cp);
    const w = charWidth(cp);
    if (used + w > maxWidth) break;
    out += ch;
    used += w;
    i += ch.length;
  }
  return hadAnsi ? out + ANSI.reset : out;
}

export function padLine(str, width) {
  if (width <= 0) return '';
  const clipped = clipAnsi(str, width);
  const vis = displayWidth(clipped);
  return vis < width ? clipped + ' '.repeat(width - vis) : clipped;
}

export function wrapParagraph(paragraph, width) {
  if (width <= 0) return [];
  if (!paragraph) return [''];
  const lines = [];
  let cur = '';
  let curW = 0;
  for (const ch of paragraph) {
    const w = charWidth(ch.codePointAt(0));
    if (curW + w > width && cur.length > 0) {
      lines.push(cur);
      cur = ch;
      curW = w;
    } else {
      cur += ch;
      curW += w;
    }
  }
  lines.push(cur);
  return lines;
}

export function wrapText(text, width, maxLines = 2000) {
  if (width <= 0) return [];
  const paragraphs = sanitizeText(text).split('\n');
  const out = [];
  for (const para of paragraphs) {
    for (const line of wrapParagraph(para, width)) {
      out.push(line);
      if (out.length >= maxLines) return out;
    }
  }
  return out;
}

export function style(text, ...codes) {
  if (!codes.length) return String(text ?? '');
  return `${codes.join('')}${text}${ANSI.reset}`;
}
