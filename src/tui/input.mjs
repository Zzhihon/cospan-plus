const KEY_SEQUENCES = {
  '\x03': 'quit',
  '\x1b[A': 'up',
  '\x1bOA': 'up',
  '\x1b[B': 'down',
  '\x1bOB': 'down',
  '\x1b[C': 'next_tab',
  '\x1bOC': 'next_tab',
  '\x1b[D': 'prev_tab',
  '\x1bOD': 'prev_tab',
  '\x1b[5~': 'pgup',
  '\x1b[6~': 'pgdn',
  '\x1b[H': 'scroll_top',
  '\x1bOH': 'scroll_top',
  '\x1b[F': 'scroll_bottom',
  '\x1bOF': 'scroll_bottom',
  '\x1b[Z': 'prev_tab',
  '\x1bOq': 'tab_overview',
  '\x1bOr': 'tab_result',
  '\x1bOs': 'tab_log',
  '\t': 'next_tab',
  '\x1b': 'escape',
};

const CHAR_KEYS = {
  q: 'quit',
  Q: 'quit',
  r: 'refresh',
  R: 'refresh',
  f: 'cycle_filter',
  F: 'cycle_filter',
  c: 'request_cancel',
  C: 'request_cancel',
  y: 'confirm_yes',
  Y: 'confirm_yes',
  n: 'confirm_no',
  N: 'confirm_no',
  j: 'scroll_down',
  k: 'scroll_up',
  h: 'prev_tab',
  l: 'next_tab',
  '[': 'prev_tab',
  ']': 'next_tab',
  g: 'scroll_top',
  G: 'scroll_bottom',
  1: 'tab_overview',
  2: 'tab_result',
  3: 'tab_log',
  '１': 'tab_overview',
  '２': 'tab_result',
  '３': 'tab_log',
};

// eslint-disable-next-line no-control-regex
const SGR_MOUSE_RE = /^\x1b\[<(\d+);(\d+);(\d+)([Mm])/;
// eslint-disable-next-line no-control-regex
const CSI_U_RE = /^\x1b\[(\d+)(?::\d+)*(?:;(\d+)(?::\d+)*)?u/;
// eslint-disable-next-line no-control-regex
const MODIFY_OTHER_KEYS_RE = /^\x1b\[27;(\d+);(\d+)~/;
// eslint-disable-next-line no-control-regex
const GENERIC_CSI_RE = /^\x1b(?:\[[0-?]*[ -/]*[@-~]|O[@-~])/;

function mapCodepointAction(codepoint, mod = 1) {
  const shift = mod > 1 && ((mod - 1) & 1) !== 0;
  const ctrl = mod > 1 && ((mod - 1) & 4) !== 0;
  if (ctrl && (codepoint === 99 || codepoint === 67)) return 'quit';
  if (codepoint === 9) return shift ? 'prev_tab' : 'next_tab';
  if (codepoint === 27) return 'escape';
  if (codepoint >= 32 && codepoint <= 0x10ffff) {
    const ch = String.fromCodePoint(codepoint);
    if (Object.hasOwn(CHAR_KEYS, ch)) return CHAR_KEYS[ch];
  }
  return null;
}

function parseSgrMouse(match) {
  const btn = Number(match[1]);
  const col = Number(match[2]);
  const row = Number(match[3]);
  const pressed = match[4] === 'M';
  if (btn === 64) return { type: 'mouse_wheel', dir: -1, col, row };
  if (btn === 65) return { type: 'mouse_wheel', dir: 1, col, row };
  if (pressed && (btn & 3) === 0 && (btn & 32) === 0) {
    return { type: 'mouse_click', col, row };
  }
  return null;
}

function consumeEscapeToken(rest) {
  const mouse = SGR_MOUSE_RE.exec(rest);
  if (mouse) return { consumed: mouse[0].length, event: parseSgrMouse(mouse) };

  const csiU = CSI_U_RE.exec(rest);
  if (csiU) {
    const action = mapCodepointAction(Number(csiU[1]), Number(csiU[2] || 1));
    return { consumed: csiU[0].length, event: action ? { type: 'key', action } : null };
  }

  const mok = MODIFY_OTHER_KEYS_RE.exec(rest);
  if (mok) {
    const action = mapCodepointAction(Number(mok[2]), Number(mok[1] || 1));
    return { consumed: mok[0].length, event: action ? { type: 'key', action } : null };
  }

  const csi = GENERIC_CSI_RE.exec(rest);
  if (csi) {
    const seq = csi[0];
    const action = Object.hasOwn(KEY_SEQUENCES, seq) ? KEY_SEQUENCES[seq] : null;
    return { consumed: seq.length, event: action ? { type: 'key', action } : null };
  }

  return { consumed: 1, event: { type: 'key', action: 'escape' } };
}

export function parseInputEvents(chunk) {
  const raw = Buffer.isBuffer(chunk) ? chunk.toString('utf8') : String(chunk ?? '');
  const events = [];
  let i = 0;
  while (i < raw.length) {
    const rest = raw.slice(i);
    if (raw[i] === '\x1b') {
      const { consumed, event } = consumeEscapeToken(rest);
      if (event) events.push(event);
      i += consumed;
      continue;
    }
    if (Object.hasOwn(KEY_SEQUENCES, raw[i])) {
      events.push({ type: 'key', action: KEY_SEQUENCES[raw[i]] });
      i += 1;
      continue;
    }
    const cp = raw.codePointAt(i);
    const ch = String.fromCodePoint(cp);
    if (Object.hasOwn(CHAR_KEYS, ch)) {
      events.push({ type: 'key', action: CHAR_KEYS[ch] });
    }
    i += ch.length;
  }
  return events;
}

export function parseKeyInput(chunk) {
  const first = parseInputEvents(chunk).find((e) => e.type === 'key');
  return first ? first.action : null;
}
