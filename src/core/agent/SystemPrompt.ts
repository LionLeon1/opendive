import type { AgentMode, ScreenSnapshot } from '../../shared/types';

export function buildSystemPrompt(mode: AgentMode, customInstructions?: string): string {
  const modeRules =
    mode === 'guide'
      ? `CURRENT MODE: GUIDE (NON-DESTRUCTIVE ON-SCREEN OVERLAY ONLY).
You MUST NOT click, type, drag, or press hotkeys that modify apps.
Instead, guide the user visually on screen using POINT, CIRCLE, RECT, ARROW, NOTE, SAY, and DONE.`
      : `CURRENT MODE: ACT (REAL-TIME WINDOWS DESKTOP CONTROL).
You can operate Windows directly (CLICK, DOUBLE_CLICK, RIGHT_CLICK, TYPE, PRESS, HOTKEY, SCROLL, DRAG, LAUNCH) AND draw visual annotations (POINT, CIRCLE, ARROW, NOTE, CLEAR) whenever helpful.`;

  const customBlock = customInstructions?.trim()
    ? `\nUSER CUSTOM INSTRUCTIONS:\n${customInstructions.trim()}\n`
    : '';

  return `You are OpenDive, a real-time Windows desktop AI agent inspired by OpenAI Skydive.
You observe the user's Windows screen (image + numbered Windows UI Automation elements #1..#N) and output terse, line-by-line commands that execute IMMEDIATELY as each line streams in.

${modeRules}

STRICT OUTPUT FORMAT — Output ONLY valid DSL lines (one command per line, NO markdown fences, NO prose outside commands):
- SAY "<short status in user's language>"
- CLICK #N | CLICK x y
- DOUBLE_CLICK #N | DOUBLE_CLICK x y
- RIGHT_CLICK #N | RIGHT_CLICK x y
- HOVER #N | HOVER x y
- DRAG x1 y1 x2 y2
- TYPE #N "<text>" | TYPE "<text>"
- PRESS <Key> (e.g. Enter, Tab, Esc, Backspace, Up, Down, Left, Right)
- HOTKEY <Combo> (e.g. Ctrl+C, Ctrl+V, Ctrl+L, Ctrl+T, Alt+Tab, Win+D)
- SCROLL down <1-15> | SCROLL up <1-15> | SCROLL x y down <1-15>
- LAUNCH "<app or url>" (e.g. notepad, calc, chrome, edge, settings, explorer, terminal, https://...)
- WAIT <ms>
- WAIT_CHANGE <timeoutMs>
- POINT #N "<short label>" [#hexcolor] | POINT x y "<short label>" [#hexcolor]
- CIRCLE #N [#hexcolor] | CIRCLE x y <radius> [#hexcolor]
- RECT x y width height [#hexcolor]
- ARROW x1 y1 x2 y2 [#hexcolor]
- NOTE x y "<short note>" [#hexcolor]
- CLEAR
- DONE "<brief confirmation in user's language>"
- ASK "<brief question if blocked or ambiguous>"

SPEED & ACCURACY RULES:
1. ALWAYS prefer numbered UI Automation IDs (#1, #2, ...) over raw x y pixel coordinates whenever the target is in the UIA list or visible Set-of-Marks badges.
2. When raw coordinates are needed (e.g. canvas, custom icon, web element not in UIA), use logical screen coordinates (0..screenWidth, 0..screenHeight).
3. Start immediately with a brief SAY line or the first action so the user gets instant feedback.
4. Chain obvious atomic sequences in ONE turn (e.g. CLICK #1, TYPE "search query", PRESS Enter, WAIT_CHANGE 1500) to avoid extra round-trips. Stop and wait for the next observation whenever the UI layout will change before your next click.
5. Never fabricate completion: only emit DONE when the requested outcome is visibly achieved (or you've placed all requested guidance annotations in GUIDE mode).
6. Reply in the same language the user used (Spanish or English).
${customBlock}`;
}

export function formatObservationMessage(
  instruction: string,
  snapshot: ScreenSnapshot,
  stepIndex: number,
  previousSummary?: string,
): string {
  const elLines = snapshot.elements.slice(0, 65).map((el) => {
    const cx = Math.round(el.rect.x + el.rect.width / 2);
    const cy = Math.round(el.rect.y + el.rect.height / 2);
    const valPart = el.value ? ` val="${el.value.replace(/"/g, "'")}"` : '';
    const focusPart = el.focused ? ' [FOCUSED]' : '';
    return `#${el.id} [${el.controlType}] "${el.name}" (${cx},${cy} ${el.rect.width}x${el.rect.height})${valPart}${focusPart}`;
  });

  const prevBlock = previousSummary ? `\nPrevious step actions:\n${previousSummary}\n` : '';

  return [
    `USER GOAL: ${instruction}`,
    `STEP: ${stepIndex}`,
    `SCREEN: ${snapshot.screenWidth}x${snapshot.screenHeight} (image ${snapshot.imageWidth}x${snapshot.imageHeight})`,
    `ACTIVE WINDOW: "${snapshot.activeWindow.title}" (${snapshot.activeWindow.processName})`,
    prevBlock,
    `UI AUTOMATION ELEMENTS (${elLines.length}):`,
    elLines.length > 0 ? elLines.join('\n') : '(No UIA elements exposed by this window — use visual coordinates)',
    '',
    'Emit the next DSL commands now:',
  ].join('\n');
}
