import type { ActiveWindowInfo, CaptureConfig, ScreenSnapshot, UIElement } from '../../shared/types';
import type { ActionResult, CursorPollState, DesktopBridge } from './DesktopBridge';

// 1x1 transparent PNG base64 placeholder for simulated vision frames
const MOCK_PNG_BASE64 =
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==';

export interface MockRecordedAction {
  type: 'move' | 'click' | 'drag' | 'scroll' | 'type' | 'hotkey' | 'launch';
  args: Record<string, unknown>;
  timestamp: number;
}

/**
 * Simulated Windows desktop bridge for unit/integration testing and
 * non-Windows development preview mode.
 */
export class MockDesktopBridge implements DesktopBridge {
  public recordedActions: MockRecordedAction[] = [];
  public activeWindow: ActiveWindowInfo = {
    title: 'Google Chrome - New Tab',
    processName: 'chrome',
    processId: 4242,
    rect: { x: 0, y: 0, width: 1920, height: 1040 },
  };
  public elements: UIElement[] = [
    {
      id: 1,
      name: 'Address and search bar',
      controlType: 'Edit',
      rect: { x: 240, y: 48, width: 1200, height: 34 },
      value: 'https://www.google.com',
      enabled: true,
      focused: false,
    },
    {
      id: 2,
      name: 'New Tab',
      controlType: 'Button',
      rect: { x: 260, y: 8, width: 28, height: 28 },
      enabled: true,
    },
    {
      id: 3,
      name: 'Search',
      controlType: 'Button',
      rect: { x: 910, y: 460, width: 120, height: 38 },
      enabled: true,
    },
    {
      id: 4,
      name: 'Delete Account Permanently',
      controlType: 'Button',
      rect: { x: 1400, y: 820, width: 220, height: 42 },
      enabled: true,
    },
  ];

  public cursorX = 960;
  public cursorY = 540;
  public simulateHumanInterrupt = false;
  private frameCounter = 1;

  async start(): Promise<void> {
    // No-op in mock
  }

  async stop(): Promise<void> {
    // No-op in mock
  }

  async capture(_config: CaptureConfig): Promise<ScreenSnapshot> {
    return {
      imageBase64: MOCK_PNG_BASE64,
      mimeType: 'image/png',
      screenWidth: 1920,
      screenHeight: 1080,
      imageWidth: 1280,
      imageHeight: 720,
      frameHash: `mock-frame-${this.frameCounter.toString(16).padStart(16, '0')}`,
      activeWindow: { ...this.activeWindow },
      elements: this.elements.map((e) => ({ ...e, rect: { ...e.rect } })),
      timestamp: Date.now(),
    };
  }

  async getActiveWindow(): Promise<ActiveWindowInfo> {
    return { ...this.activeWindow };
  }

  async getCursorState(): Promise<CursorPollState> {
    return {
      x: this.cursorX,
      y: this.cursorY,
      lastInputTick: 0,
      currentTick: 10_000,
    };
  }

  async verifyElement(_x: number, _y: number, _expectedName: string): Promise<boolean> {
    return true;
  }

  async move(x: number, y: number, durationMs: number, abortOnHumanMove: boolean): Promise<ActionResult> {
    this.recordedActions.push({ type: 'move', args: { x, y, durationMs, abortOnHumanMove }, timestamp: Date.now() });
    if (this.simulateHumanInterrupt && abortOnHumanMove) {
      return { completed: false, interruptedByHuman: true };
    }
    this.cursorX = x;
    this.cursorY = y;
    return { completed: true };
  }

  async click(
    x: number,
    y: number,
    button: 'left' | 'right' | 'middle',
    clicks: number,
    durationMs: number,
    abortOnHumanMove: boolean,
  ): Promise<ActionResult> {
    this.recordedActions.push({
      type: 'click',
      args: { x, y, button, clicks, durationMs, abortOnHumanMove },
      timestamp: Date.now(),
    });
    if (this.simulateHumanInterrupt && abortOnHumanMove) {
      return { completed: false, interruptedByHuman: true };
    }
    this.cursorX = x;
    this.cursorY = y;
    this.frameCounter++;
    return { completed: true };
  }

  async drag(
    x1: number,
    y1: number,
    x2: number,
    y2: number,
    durationMs: number,
    abortOnHumanMove: boolean,
  ): Promise<ActionResult> {
    this.recordedActions.push({
      type: 'drag',
      args: { x1, y1, x2, y2, durationMs, abortOnHumanMove },
      timestamp: Date.now(),
    });
    this.cursorX = x2;
    this.cursorY = y2;
    this.frameCounter++;
    return { completed: true };
  }

  async scroll(
    x: number | undefined,
    y: number | undefined,
    deltaY: number,
    deltaX = 0,
  ): Promise<ActionResult> {
    this.recordedActions.push({ type: 'scroll', args: { x, y, deltaY, deltaX }, timestamp: Date.now() });
    this.frameCounter++;
    return { completed: true };
  }

  async typeText(text: string, charDelayMs = 6): Promise<ActionResult> {
    this.recordedActions.push({ type: 'type', args: { text, charDelayMs }, timestamp: Date.now() });
    this.frameCounter++;
    return { completed: true };
  }

  async hotkey(keys: string[]): Promise<ActionResult> {
    this.recordedActions.push({ type: 'hotkey', args: { keys }, timestamp: Date.now() });
    this.frameCounter++;
    return { completed: true };
  }

  async launch(target: string): Promise<ActionResult> {
    this.recordedActions.push({ type: 'launch', args: { target }, timestamp: Date.now() });
    this.activeWindow = {
      title: `${target} - Windows`,
      processName: target.toLowerCase(),
      processId: 5000,
      rect: { x: 100, y: 100, width: 1200, height: 800 },
    };
    this.frameCounter++;
    return { completed: true, detail: `Launched ${target}` };
  }
}
