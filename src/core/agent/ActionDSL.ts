export type TargetRef =
  | { kind: 'element'; elementId: number }
  | { kind: 'point'; x: number; y: number };

export type AgentAction =
  | { type: 'click'; target: TargetRef; button: 'left' | 'right' | 'middle'; clicks: number; raw: string }
  | { type: 'hover'; target: TargetRef; raw: string }
  | { type: 'drag'; x1: number; y1: number; x2: number; y2: number; raw: string }
  | { type: 'type'; target?: TargetRef; text: string; raw: string }
  | { type: 'hotkey'; keys: string[]; raw: string }
  | { type: 'scroll'; x?: number; y?: number; direction: 'up' | 'down' | 'left' | 'right'; amount: number; raw: string }
  | { type: 'launch'; target: string; raw: string }
  | { type: 'wait'; ms: number; raw: string }
  | { type: 'wait_change'; timeoutMs: number; raw: string }
  | { type: 'point'; target: TargetRef; text?: string; color?: string; raw: string }
  | { type: 'circle'; target: TargetRef; radius?: number; color?: string; raw: string }
  | { type: 'rect'; x: number; y: number; width: number; height: number; color?: string; raw: string }
  | { type: 'arrow'; x1: number; y1: number; x2: number; y2: number; color?: string; raw: string }
  | { type: 'note'; x: number; y: number; text: string; color?: string; raw: string }
  | { type: 'clear'; raw: string }
  | { type: 'say'; text: string; raw: string }
  | { type: 'done'; text: string; raw: string }
  | { type: 'ask'; text: string; raw: string };

/**
 * Unquotes a double-quoted or single-quoted string supporting escaped quotes and \n / \t.
 */
function unquote(input: string): string {
  const trimmed = input.trim();
  if (
    (trimmed.startsWith('"') && trimmed.endsWith('"')) ||
    (trimmed.startsWith("'") && trimmed.endsWith("'"))
  ) {
    return trimmed
      .slice(1, -1)
      .replace(/\\n/g, '\n')
      .replace(/\\t/g, '\t')
      .replace(/\\"/g, '"')
      .replace(/\\'/g, "'")
      .replace(/\\\\/g, '\\');
  }
  return trimmed;
}

function extractColor(tokens: string[]): { color?: string; rest: string[] } {
  const rest: string[] = [];
  let color: string | undefined;
  for (const tok of tokens) {
    if (!color && /^#([0-9a-fA-F]{3}|[0-9a-fA-F]{6})$/.test(tok)) {
      color = tok;
    } else {
      rest.push(tok);
    }
  }
  return { color, rest };
}

function parseQuotedSuffix(s: string): { before: string; quoted?: string; after: string } {
  const match = s.match(/"((?:[^"\\]|\\.)*)"/);
  if (!match || match.index === undefined) {
    return { before: s.trim(), after: '' };
  }
  return {
    before: s.slice(0, match.index).trim(),
    quoted: unquote(match[0]),
    after: s.slice(match.index + match[0].length).trim(),
  };
}

function parseTarget(tokens: string[]): { target: TargetRef; consumed: number } | null {
  if (tokens.length === 0) return null;
  const first = tokens[0];
  if (first.startsWith('#')) {
    const id = Number.parseInt(first.slice(1), 10);
    if (Number.isFinite(id) && id > 0) {
      return { target: { kind: 'element', elementId: id }, consumed: 1 };
    }
  }
  if (tokens.length >= 2) {
    const x = Number.parseFloat(tokens[0]);
    const y = Number.parseFloat(tokens[1]);
    if (Number.isFinite(x) && Number.isFinite(y)) {
      return { target: { kind: 'point', x: Math.round(x), y: Math.round(y) }, consumed: 2 };
    }
  }
  return null;
}

/**
 * Parses a single line of OpenDive's compact streaming Action DSL.
 * Returns null for blank lines, markdown fences, or commentary lines.
 */
export function parseActionLine(rawLine: string): AgentAction | null {
  const line = rawLine.trim();
  if (!line || line.startsWith('```') || line.startsWith('//') || line.startsWith('--')) {
    return null;
  }

  // Strip optional leading bullet/numbering like "- CLICK #1" or "1. CLICK #1"
  const cleaned = line.replace(/^(?:[-*•]\s+|\d+\.\s+)/, '').trim();
  const spaceIdx = cleaned.search(/\s/);
  const verb = (spaceIdx === -1 ? cleaned : cleaned.slice(0, spaceIdx)).toUpperCase();
  const argsStr = spaceIdx === -1 ? '' : cleaned.slice(spaceIdx + 1).trim();

  switch (verb) {
    case 'CLICK':
    case 'DOUBLE_CLICK':
    case 'DBLCLICK':
    case 'RIGHT_CLICK':
    case 'RCLICK':
    case 'MIDDLE_CLICK': {
      const tokens = argsStr.split(/\s+/).filter(Boolean);
      const parsed = parseTarget(tokens);
      if (!parsed) return null;
      const button =
        verb === 'RIGHT_CLICK' || verb === 'RCLICK'
          ? 'right'
          : verb === 'MIDDLE_CLICK'
            ? 'middle'
            : 'left';
      const clicks = verb === 'DOUBLE_CLICK' || verb === 'DBLCLICK' ? 2 : 1;
      return { type: 'click', target: parsed.target, button, clicks, raw: cleaned };
    }

    case 'HOVER':
    case 'MOVE': {
      const tokens = argsStr.split(/\s+/).filter(Boolean);
      const parsed = parseTarget(tokens);
      if (!parsed) return null;
      return { type: 'hover', target: parsed.target, raw: cleaned };
    }

    case 'DRAG': {
      const nums = argsStr.split(/\s+/).map(Number);
      if (nums.length >= 4 && nums.slice(0, 4).every(Number.isFinite)) {
        return {
          type: 'drag',
          x1: Math.round(nums[0]),
          y1: Math.round(nums[1]),
          x2: Math.round(nums[2]),
          y2: Math.round(nums[3]),
          raw: cleaned,
        };
      }
      return null;
    }

    case 'TYPE': {
      const { before, quoted } = parseQuotedSuffix(argsStr);
      if (quoted !== undefined) {
        const beforeTokens = before ? before.split(/\s+/).filter(Boolean) : [];
        const parsedTarget = beforeTokens.length > 0 ? parseTarget(beforeTokens) : null;
        return {
          type: 'type',
          target: parsedTarget?.target,
          text: quoted,
          raw: cleaned,
        };
      }
      // Fallback: unquoted TYPE #3 hello world OR TYPE hello world
      const tokens = argsStr.split(/\s+/).filter(Boolean);
      if (tokens.length === 0) return null;
      if (tokens[0].startsWith('#') && tokens.length >= 2) {
        const parsedTarget = parseTarget([tokens[0]]);
        if (parsedTarget) {
          return {
            type: 'type',
            target: parsedTarget.target,
            text: tokens.slice(1).join(' '),
            raw: cleaned,
          };
        }
      }
      return { type: 'type', text: unquote(argsStr), raw: cleaned };
    }

    case 'PRESS':
    case 'KEY':
    case 'HOTKEY': {
      if (!argsStr) return null;
      const keys = argsStr
        .replace(/^["']|["']$/g, '')
        .split(/[+\s]+/)
        .map((k) => k.trim())
        .filter(Boolean);
      if (keys.length === 0) return null;
      return { type: 'hotkey', keys, raw: cleaned };
    }

    case 'SCROLL': {
      const tokens = argsStr.split(/\s+/).filter(Boolean);
      let x: number | undefined;
      let y: number | undefined;
      let idx = 0;
      if (tokens.length >= 3 && Number.isFinite(Number(tokens[0])) && Number.isFinite(Number(tokens[1]))) {
        x = Math.round(Number(tokens[0]));
        y = Math.round(Number(tokens[1]));
        idx = 2;
      }
      const dirRaw = (tokens[idx] || 'down').toLowerCase();
      const direction: 'up' | 'down' | 'left' | 'right' =
        dirRaw === 'up' || dirRaw === 'down' || dirRaw === 'left' || dirRaw === 'right'
          ? dirRaw
          : 'down';
      const amtRaw = Number(tokens[idx + 1]);
      const amount = Number.isFinite(amtRaw) && amtRaw > 0 ? Math.min(25, Math.round(amtRaw)) : 4;
      return { type: 'scroll', x, y, direction, amount, raw: cleaned };
    }

    case 'LAUNCH':
    case 'OPEN': {
      const target = unquote(argsStr);
      if (!target) return null;
      return { type: 'launch', target, raw: cleaned };
    }

    case 'WAIT': {
      const ms = Number.parseInt(argsStr, 10);
      return {
        type: 'wait',
        ms: Number.isFinite(ms) ? Math.max(50, Math.min(5000, ms)) : 500,
        raw: cleaned,
      };
    }

    case 'WAIT_CHANGE': {
      const timeoutMs = Number.parseInt(argsStr, 10);
      return {
        type: 'wait_change',
        timeoutMs: Number.isFinite(timeoutMs) ? Math.max(200, Math.min(6000, timeoutMs)) : 1500,
        raw: cleaned,
      };
    }

    case 'POINT': {
      const { before, quoted, after } = parseQuotedSuffix(argsStr);
      const tokens = before.split(/\s+/).filter(Boolean);
      const parsed = parseTarget(tokens);
      if (!parsed) return null;
      const tailTokens = [...tokens.slice(parsed.consumed), ...after.split(/\s+/).filter(Boolean)];
      const { color } = extractColor(tailTokens);
      return { type: 'point', target: parsed.target, text: quoted, color, raw: cleaned };
    }

    case 'CIRCLE': {
      const tokens = argsStr.split(/\s+/).filter(Boolean);
      const parsed = parseTarget(tokens);
      if (!parsed) return null;
      const remaining = tokens.slice(parsed.consumed);
      const { color, rest } = extractColor(remaining);
      const radiusNum = rest.length > 0 ? Number(rest[0]) : undefined;
      return {
        type: 'circle',
        target: parsed.target,
        radius: radiusNum && Number.isFinite(radiusNum) ? Math.round(radiusNum) : undefined,
        color,
        raw: cleaned,
      };
    }

    case 'RECT': {
      const tokens = argsStr.split(/\s+/).filter(Boolean);
      const { color, rest } = extractColor(tokens);
      const nums = rest.map(Number);
      if (nums.length >= 4 && nums.slice(0, 4).every(Number.isFinite)) {
        return {
          type: 'rect',
          x: Math.round(nums[0]),
          y: Math.round(nums[1]),
          width: Math.round(nums[2]),
          height: Math.round(nums[3]),
          color,
          raw: cleaned,
        };
      }
      return null;
    }

    case 'ARROW': {
      const tokens = argsStr.split(/\s+/).filter(Boolean);
      const { color, rest } = extractColor(tokens);
      const nums = rest.map(Number);
      if (nums.length >= 4 && nums.slice(0, 4).every(Number.isFinite)) {
        return {
          type: 'arrow',
          x1: Math.round(nums[0]),
          y1: Math.round(nums[1]),
          x2: Math.round(nums[2]),
          y2: Math.round(nums[3]),
          color,
          raw: cleaned,
        };
      }
      return null;
    }

    case 'NOTE': {
      const { before, quoted, after } = parseQuotedSuffix(argsStr);
      const nums = before.split(/\s+/).filter(Boolean).map(Number);
      if (nums.length >= 2 && Number.isFinite(nums[0]) && Number.isFinite(nums[1]) && quoted) {
        const { color } = extractColor(after.split(/\s+/).filter(Boolean));
        return {
          type: 'note',
          x: Math.round(nums[0]),
          y: Math.round(nums[1]),
          text: quoted,
          color,
          raw: cleaned,
        };
      }
      return null;
    }

    case 'CLEAR':
    case 'CLEAR_OVERLAY':
      return { type: 'clear', raw: cleaned };

    case 'SAY':
      return { type: 'say', text: unquote(argsStr), raw: cleaned };

    case 'DONE':
      return { type: 'done', text: unquote(argsStr) || 'Listo.', raw: cleaned };

    case 'ASK':
      return { type: 'ask', text: unquote(argsStr) || '¿Cómo quieres continuar?', raw: cleaned };

    default:
      return null;
  }
}

/**
 * Buffers streaming LLM tokens and yields complete parsed AgentAction objects
 * the moment each newline arrives — enabling sub-second time-to-first-action.
 */
export class StreamingDSLBuffer {
  private buffer = '';

  push(chunk: string): AgentAction[] {
    this.buffer += chunk;
    const actions: AgentAction[] = [];

    let idx = this.buffer.indexOf('\n');
    while (idx !== -1) {
      const line = this.buffer.slice(0, idx);
      this.buffer = this.buffer.slice(idx + 1);
      const parsed = parseActionLine(line);
      if (parsed) actions.push(parsed);
      idx = this.buffer.indexOf('\n');
    }

    return actions;
  }

  flush(): AgentAction[] {
    if (!this.buffer.trim()) {
      this.buffer = '';
      return [];
    }
    const parsed = parseActionLine(this.buffer);
    this.buffer = '';
    return parsed ? [parsed] : [];
  }
}
