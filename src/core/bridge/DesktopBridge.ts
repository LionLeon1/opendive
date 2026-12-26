import type { ActiveWindowInfo, CaptureConfig, ScreenSnapshot } from '../../shared/types';

export interface CursorPollState {
  x: number;
  y: number;
  lastInputTick: number;
  currentTick: number;
}

export interface ActionResult {
  completed: boolean;
  interruptedByHuman?: boolean;
  detail?: string;
}

export interface DesktopBridge {
  start(): Promise<void>;
  stop(): Promise<void>;
  capture(config: CaptureConfig): Promise<ScreenSnapshot>;
  getActiveWindow(): Promise<ActiveWindowInfo>;
  getCursorState(): Promise<CursorPollState>;
  verifyElement(x: number, y: number, expectedName: string): Promise<boolean>;
  move(x: number, y: number, durationMs: number, abortOnHumanMove: boolean): Promise<ActionResult>;
  click(
    x: number,
    y: number,
    button: 'left' | 'right' | 'middle',
    clicks: number,
    durationMs: number,
    abortOnHumanMove: boolean,
  ): Promise<ActionResult>;
  drag(
    x1: number,
    y1: number,
    x2: number,
    y2: number,
    durationMs: number,
    abortOnHumanMove: boolean,
  ): Promise<ActionResult>;
  scroll(x: number | undefined, y: number | undefined, deltaY: number, deltaX?: number): Promise<ActionResult>;
  typeText(text: string, charDelayMs?: number): Promise<ActionResult>;
  hotkey(keys: string[]): Promise<ActionResult>;
  launch(target: string): Promise<ActionResult>;
}
