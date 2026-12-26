import { spawn, type ChildProcessWithoutNullStreams } from 'node:child_process';
import readline from 'node:readline';
import path from 'node:path';
import type { ActiveWindowInfo, CaptureConfig, ScreenSnapshot } from '../../shared/types';
import type { ActionResult, CursorPollState, DesktopBridge } from './DesktopBridge';

interface PendingRequest {
  resolve: (value: unknown) => void;
  reject: (reason: Error) => void;
  timer: NodeJS.Timeout;
}

/**
 * Persistent stdio JSON-RPC client for native/win-bridge.ps1.
 * Compiles Win32/UIA C# once at startup (~350ms) and executes subsequent
 * UIA inspections, screen captures, and SendInput actions in <25ms.
 */
export class WindowsNativeBridge implements DesktopBridge {
  private proc: ChildProcessWithoutNullStreams | null = null;
  private rl: readline.Interface | null = null;
  private nextId = 1;
  private pending = new Map<number, PendingRequest>();
  private scriptPath: string;
  private readyPromise: Promise<void> | null = null;

  constructor(scriptPath?: string) {
    this.scriptPath = scriptPath ?? WindowsNativeBridge.resolveScriptPath();
  }

  private static resolveScriptPath(): string {
    // In packaged Electron app, extraResources are placed under process.resourcesPath
    const resourcesPath = (process as NodeJS.Process & { resourcesPath?: string }).resourcesPath;
    if (resourcesPath && !resourcesPath.includes('node_modules')) {
      const packaged = path.join(resourcesPath, 'native', 'win-bridge.ps1');
      return packaged;
    }
    return path.resolve(__dirname, '../../../../native/win-bridge.ps1');
  }

  async start(): Promise<void> {
    if (this.proc && !this.proc.killed && this.readyPromise) {
      return this.readyPromise;
    }

    this.readyPromise = new Promise<void>((resolve, reject) => {
      const child = spawn(
        'powershell.exe',
        ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File', this.scriptPath],
        {
          windowsHide: true,
          stdio: ['pipe', 'pipe', 'pipe'],
        },
      );

      this.proc = child;
      this.rl = readline.createInterface({ input: child.stdout });

      let readyResolved = false;
      const startupTimeout = setTimeout(() => {
        if (!readyResolved) {
          readyResolved = true;
          reject(new Error('Windows native bridge timed out during startup (30s).'));
        }
      }, 30_000);

      let stderrBuffer = '';
      child.stderr.on('data', (chunk: Buffer) => {
        stderrBuffer += chunk.toString('utf8');
      });

      this.rl.on('line', (line: string) => {
        const trimmed = line.trim();
        if (!trimmed) return;

        let msg: { ready?: boolean; id?: number; ok?: boolean; result?: unknown; error?: string };
        try {
          msg = JSON.parse(trimmed);
        } catch {
          return;
        }

        if (msg.ready && !readyResolved) {
          readyResolved = true;
          clearTimeout(startupTimeout);
          resolve();
          return;
        }

        if (typeof msg.id === 'number') {
          const entry = this.pending.get(msg.id);
          if (!entry) return;
          this.pending.delete(msg.id);
          clearTimeout(entry.timer);
          if (msg.ok) {
            entry.resolve(msg.result);
          } else {
            entry.reject(new Error(msg.error || 'Windows bridge returned error'));
          }
        }
      });

      child.on('exit', (code) => {
        clearTimeout(startupTimeout);
        if (!readyResolved) {
          readyResolved = true;
          reject(
            new Error(
              `Windows native bridge exited prematurely (code ${code ?? 'unknown'}): ${stderrBuffer.slice(0, 400)}`,
            ),
          );
        }
        for (const [, entry] of this.pending) {
          clearTimeout(entry.timer);
          entry.reject(new Error('Windows native bridge process terminated'));
        }
        this.pending.clear();
        this.proc = null;
        this.readyPromise = null;
      });
    });

    return this.readyPromise;
  }

  async stop(): Promise<void> {
    if (!this.proc) return;
    try {
      await this.call('shutdown', {}, 1500);
    } catch {
      // Ignore shutdown errors
    }
    this.rl?.close();
    this.proc?.kill();
    this.proc = null;
    this.readyPromise = null;
  }

  private async call<T>(method: string, params: Record<string, unknown>, timeoutMs = 10_000): Promise<T> {
    if (!this.proc || this.proc.killed) {
      await this.start();
    }
    const id = this.nextId++;
    const payload = JSON.stringify({ id, method, params }) + '\n';

    return new Promise<T>((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pending.delete(id);
        reject(new Error(`Windows bridge call '${method}' timed out after ${timeoutMs}ms`));
      }, timeoutMs);

      this.pending.set(id, {
        resolve: resolve as (v: unknown) => void,
        reject,
        timer,
      });

      this.proc!.stdin.write(payload, 'utf8');
    });
  }

  async capture(config: CaptureConfig): Promise<ScreenSnapshot> {
    const raw = await this.call<ScreenSnapshot>('capture', {
      maxImageWidth: config.maxImageWidth,
      jpegQuality: config.jpegQuality,
      burnSetOfMarks: config.burnSetOfMarks,
      maxUiaElements: config.maxUiaElements,
      excludePid: process.pid,
    });
    return {
      ...raw,
      elements: Array.isArray(raw.elements) ? raw.elements : [],
    };
  }

  async getActiveWindow(): Promise<ActiveWindowInfo> {
    return this.call<ActiveWindowInfo>('getActiveWindow', { excludePid: process.pid });
  }

  async getCursorState(): Promise<CursorPollState> {
    return this.call<CursorPollState>('getCursorState', {});
  }

  async verifyElement(x: number, y: number, expectedName: string): Promise<boolean> {
    const res = await this.call<{ verified: boolean }>('verifyElement', { x, y, expectedName });
    return res.verified;
  }

  async move(x: number, y: number, durationMs: number, abortOnHumanMove: boolean): Promise<ActionResult> {
    const res = await this.call<{ completed: boolean }>('move', { x, y, durationMs, abortOnHumanMove });
    return { completed: res.completed, interruptedByHuman: !res.completed };
  }

  async click(
    x: number,
    y: number,
    button: 'left' | 'right' | 'middle',
    clicks: number,
    durationMs: number,
    abortOnHumanMove: boolean,
  ): Promise<ActionResult> {
    const res = await this.call<{ completed: boolean }>('click', {
      x,
      y,
      button,
      clicks,
      durationMs,
      abortOnHumanMove,
    });
    return { completed: res.completed, interruptedByHuman: !res.completed };
  }

  async drag(
    x1: number,
    y1: number,
    x2: number,
    y2: number,
    durationMs: number,
    abortOnHumanMove: boolean,
  ): Promise<ActionResult> {
    const res = await this.call<{ completed: boolean }>('drag', {
      x1,
      y1,
      x2,
      y2,
      durationMs,
      abortOnHumanMove,
    });
    return { completed: res.completed, interruptedByHuman: !res.completed };
  }

  async scroll(
    x: number | undefined,
    y: number | undefined,
    deltaY: number,
    deltaX = 0,
  ): Promise<ActionResult> {
    const res = await this.call<{ completed: boolean }>('scroll', {
      x: x ?? -1,
      y: y ?? -1,
      deltaY,
      deltaX,
    });
    return { completed: res.completed };
  }

  async typeText(text: string, charDelayMs = 6): Promise<ActionResult> {
    const res = await this.call<{ completed: boolean }>('type', { text, charDelayMs });
    return { completed: res.completed };
  }

  async hotkey(keys: string[]): Promise<ActionResult> {
    const res = await this.call<{ completed: boolean }>('hotkey', { keys });
    return { completed: res.completed };
  }

  async launch(target: string): Promise<ActionResult> {
    const res = await this.call<{ launched: string }>('launch', { target });
    return { completed: true, detail: `Launched ${res.launched}` };
  }
}
