import crypto from 'node:crypto';
import type {
  ActionLogEntry,
  AgentMode,
  AgentStateSnapshot,
  AppConfig,
  OverlayAnnotation,
  ScreenSnapshot,
  UIElement,
} from '../../shared/types';
import type { DesktopBridge } from '../bridge/DesktopBridge';
import { ProviderRouter } from '../providers/ProviderRegistry';
import type { ChatMessage } from '../providers/types';
import { SafetyGuard } from '../safety/SafetyGuard';
import { StreamingDSLBuffer, type AgentAction, type TargetRef } from './ActionDSL';
import { matchLocalFastRoute } from './LocalFastRouter';
import { buildSystemPrompt, formatObservationMessage } from './SystemPrompt';

export interface SkydiveAgentDeps {
  bridge: DesktopBridge;
  providerRouter: ProviderRouter;
  safetyGuard: SafetyGuard;
  getConfig: () => AppConfig;
  onStateChange?: (state: AgentStateSnapshot) => void;
}

const DEFAULT_COLORS = {
  accent: '#38bdf8',
  guide: '#a855f7',
  warn: '#f59e0b',
};

/**
 * Core real-time desktop agent orchestrator.
 * Features:
 * - Tier-0 instant local router (<50ms, $0 API cost)
 * - Hybrid Windows UIA Set-of-Marks + Vision perception
 * - Line-by-line streaming DSL dispatch (acts while the model is still streaming)
 * - JIT element re-verification before clicking
 * - Real-time human hardware override & double-Escape / AbortController preemption
 * - Interactive destructive-action approval gate & privacy window exclusions
 * - Act mode & non-destructive Guide (overlay-only) mode
 */
export class SkydiveAgent {
  private readonly bridge: DesktopBridge;
  private readonly providerRouter: ProviderRouter;
  private readonly safetyGuard: SafetyGuard;
  private readonly getConfig: () => AppConfig;
  private readonly onStateChange?: (state: AgentStateSnapshot) => void;

  private abortController: AbortController | null = null;
  private approvalResolver: ((approved: boolean) => void) | null = null;
  private currentTaskId = 0;

  private state: AgentStateSnapshot;

  constructor(deps: SkydiveAgentDeps) {
    this.bridge = deps.bridge;
    this.providerRouter = deps.providerRouter;
    this.safetyGuard = deps.safetyGuard;
    this.getConfig = deps.getConfig;
    this.onStateChange = deps.onStateChange;

    const cfg = this.getConfig();
    this.state = {
      status: 'idle',
      mode: cfg.mode,
      activeProvider: cfg.activeProvider,
      activeModel: cfg.providers[cfg.activeProvider]?.model ?? '',
      currentInstruction: '',
      stepCount: 0,
      cursor: { visible: false, x: 0, y: 0 },
      annotations: [],
      somElements: [],
      showSomOverlay: cfg.showSomOverlay,
      pendingApproval: null,
      logs: [],
    };
  }

  getState(): AgentStateSnapshot {
    const cfg = this.getConfig();
    return {
      ...this.state,
      mode: cfg.mode,
      showSomOverlay: cfg.showSomOverlay,
      annotations: [...this.state.annotations],
      somElements: [...this.state.somElements],
      logs: [...this.state.logs],
    };
  }

  private emit(): void {
    this.pruneExpiredAnnotations();
    this.onStateChange?.(this.getState());
  }

  private addLog(
    kind: ActionLogEntry['kind'],
    text: string,
    extra?: Partial<Pick<ActionLogEntry, 'detail' | 'latencyMs' | 'source'>>,
  ): void {
    const entry: ActionLogEntry = {
      id: crypto.randomUUID(),
      timestamp: Date.now(),
      kind,
      text,
      ...extra,
    };
    this.state.logs = [...this.state.logs.slice(-39), entry];
    this.emit();
  }

  private pruneExpiredAnnotations(): void {
    const now = Date.now();
    this.state.annotations = this.state.annotations.filter(
      (a) => a.ttlMs === undefined || now - a.createdAt < a.ttlMs,
    );
  }

  private pushAnnotation(ann: Omit<OverlayAnnotation, 'id' | 'createdAt'>): void {
    this.state.annotations = [
      ...this.state.annotations.slice(-24),
      {
        ...ann,
        id: crypto.randomUUID(),
        createdAt: Date.now(),
      },
    ];
    this.emit();
  }

  dismissAnnotation(id: string): void {
    this.state.annotations = this.state.annotations.filter((a) => a.id !== id);
    this.emit();
  }

  clearAnnotations(): void {
    this.state.annotations = [];
    this.emit();
  }

  setMode(mode: AgentMode): void {
    this.state.mode = mode;
    this.emit();
  }

  /**
   * Immediately halts any running task, cancels in-flight LLM streams,
   * and rejects pending safety approval dialogs.
   */
  stop(reason = 'Detenido por el usuario.'): void {
    this.currentTaskId++;
    if (this.abortController) {
      this.abortController.abort();
      this.abortController = null;
    }
    if (this.approvalResolver) {
      this.approvalResolver(false);
      this.approvalResolver = null;
    }
    this.state.pendingApproval = null;
    this.state.cursor = { ...this.state.cursor, visible: false, clicking: false };
    this.state.status = 'idle';
    this.addLog('system', reason, { source: 'system' });
  }

  resolveApproval(requestId: string, approved: boolean): void {
    if (this.state.pendingApproval?.id !== requestId) return;
    const resolver = this.approvalResolver;
    this.approvalResolver = null;
    this.state.pendingApproval = null;
    this.emit();
    resolver?.(approved);
  }

  /**
   * Starts or mid-stream steers the agent with a new user instruction.
   */
  async runInstruction(instruction: string): Promise<void> {
    const cleanInstruction = instruction.trim();
    if (!cleanInstruction) return;

    // Preempt any in-flight run (mid-task steering!)
    if (this.abortController) {
      this.abortController.abort();
    }
    if (this.approvalResolver) {
      this.approvalResolver(false);
      this.approvalResolver = null;
      this.state.pendingApproval = null;
    }

    const taskId = ++this.currentTaskId;
    const ac = new AbortController();
    this.abortController = ac;

    const cfg = this.getConfig();
    this.state.currentInstruction = cleanInstruction;
    this.state.stepCount = 0;
    this.state.errorMessage = undefined;
    this.state.mode = cfg.mode;
    this.state.activeProvider = cfg.activeProvider;
    this.state.activeModel = cfg.providers[cfg.activeProvider]?.model ?? '';

    this.addLog('user', cleanInstruction);

    const taskStarted = Date.now();

    try {
      // ---- Tier 0: Local Instant Fast Router (~10ms, $0 API cost) ----
      if (cfg.mode === 'act') {
        const fastMatch = matchLocalFastRoute(cleanInstruction);
        if (fastMatch) {
          this.state.status = 'acting';
          this.emit();

          for (const action of fastMatch.actions) {
            if (ac.signal.aborted || taskId !== this.currentTaskId) return;
            await this.executeAction(action, null, cfg, ac.signal, 'local-router');
          }

          this.state.lastLatencyMs = Date.now() - taskStarted;
          this.state.status = 'idle';
          this.state.cursor = { ...this.state.cursor, visible: false };
          this.emit();
          return;
        }
      }

      // ---- Tier 1 + 2: Real-Time Observe -> Stream DSL -> Dispatch -> Verify Loop ----
      const systemPrompt = buildSystemPrompt(cfg.mode, cfg.customInstructions);
      const history: ChatMessage[] = [];
      let previousSummary = '';

      for (let step = 1; step <= cfg.safety.maxStepsPerTask; step++) {
        if (ac.signal.aborted || taskId !== this.currentTaskId) return;
        this.state.stepCount = step;
        this.state.status = 'observing';
        this.emit();

        // Check privacy exclusions BEFORE capturing the screen!
        const activeWindow = await this.bridge.getActiveWindow();
        const privacy = this.safetyGuard.checkPrivacyExclusion(activeWindow, cfg.safety);
        if (privacy.blocked) {
          this.state.status = 'idle';
          this.addLog(
            'safety',
            `Captura bloqueada por privacidad: ventana "${activeWindow.title}" coincide con "${privacy.matchedRule}".`,
            { source: 'system' },
          );
          return;
        }

        const snapshot = await this.bridge.capture(cfg.capture);
        if (ac.signal.aborted || taskId !== this.currentTaskId) return;

        this.state.somElements = snapshot.elements;
        this.state.status = 'thinking';
        this.emit();

        const obsText = formatObservationMessage(cleanInstruction, snapshot, step, previousSummary);
        const turnMessages: ChatMessage[] = [
          { role: 'system', text: systemPrompt },
          ...history.slice(-6),
          {
            role: 'user',
            text: obsText,
            imageBase64: snapshot.imageBase64,
            imageMimeType: snapshot.mimeType,
          },
        ];

        const dslBuffer = new StreamingDSLBuffer();
        const rawAssistantLines: string[] = [];
        const executedSummaries: string[] = [];
        let shouldFinish = false;
        let humanInterrupted = false;
        const turnStart = Date.now();
        let recordedFirstActionLatency = false;

        const stream = this.providerRouter.streamWithFailover(
          cfg,
          { messages: turnMessages, signal: ac.signal, maxTokens: 650, temperature: 0.1 },
          (meta) => {
            this.state.activeProvider = meta.providerId;
            this.state.activeModel = meta.model;
            if (meta.failedOverFrom) {
              this.addLog(
                'system',
                `Failover automático: ${meta.failedOverFrom} → ${meta.providerId} (${meta.model})`,
                { source: 'system' },
              );
            }
            this.emit();
          },
        );

        for await (const chunk of stream) {
          if (ac.signal.aborted || taskId !== this.currentTaskId) return;
          const actions = dslBuffer.push(chunk);
          for (const action of actions) {
            if (!recordedFirstActionLatency) {
              recordedFirstActionLatency = true;
              this.state.lastLatencyMs = Date.now() - turnStart;
            }
            rawAssistantLines.push(action.raw);
            const outcome = await this.executeAction(action, snapshot, cfg, ac.signal, 'ai-stream');
            executedSummaries.push(outcome.summary);
            if (outcome.humanInterrupted) {
              humanInterrupted = true;
              break;
            }
            if (outcome.stopLoop) {
              shouldFinish = true;
              break;
            }
          }
          if (shouldFinish || humanInterrupted) break;
        }

        if (!shouldFinish && !humanInterrupted && !ac.signal.aborted && taskId === this.currentTaskId) {
          for (const action of dslBuffer.flush()) {
            rawAssistantLines.push(action.raw);
            const outcome = await this.executeAction(action, snapshot, cfg, ac.signal, 'ai-stream');
            executedSummaries.push(outcome.summary);
            if (outcome.humanInterrupted) {
              humanInterrupted = true;
              break;
            }
            if (outcome.stopLoop) {
              shouldFinish = true;
              break;
            }
          }
        }

        if (humanInterrupted) {
          this.state.status = 'paused_human_override';
          this.state.cursor = { ...this.state.cursor, visible: false, clicking: false };
          this.addLog(
            'safety',
            'Pausado automáticamente: detectamos que tomaste el control del mouse.',
            { source: 'system' },
          );
          return;
        }

        if (shouldFinish || rawAssistantLines.length === 0) {
          if (rawAssistantLines.length === 0) {
            this.addLog('system', 'El modelo no devolvió acciones ejecutables.', { source: 'system' });
          }
          break;
        }

        previousSummary = executedSummaries.join('; ');
        history.push(
          { role: 'user', text: `Step ${step} active window: ${snapshot.activeWindow.title}` },
          { role: 'assistant', text: rawAssistantLines.join('\n') },
        );

        // Brief settle pause before next observation
        await this.sleep(160, ac.signal);
      }

      if (taskId === this.currentTaskId && !ac.signal.aborted) {
        this.state.status = 'idle';
        this.state.cursor = { ...this.state.cursor, visible: false, clicking: false };
        this.emit();
      }
    } catch (err) {
      if (ac.signal.aborted || taskId !== this.currentTaskId) return;
      const msg = err instanceof Error ? err.message : String(err);
      this.state.status = 'error';
      this.state.errorMessage = msg;
      this.state.cursor = { ...this.state.cursor, visible: false, clicking: false };
      this.addLog('error', msg, { source: 'system' });
    } finally {
      if (this.abortController === ac) {
        this.abortController = null;
      }
    }
  }

  private resolveTargetCoords(
    target: TargetRef,
    snapshot: ScreenSnapshot | null,
  ): { x: number; y: number; element?: UIElement } | null {
    if (target.kind === 'point') {
      return { x: target.x, y: target.y };
    }
    const el = snapshot?.elements.find((e) => e.id === target.elementId);
    if (!el) return null;
    return {
      x: Math.round(el.rect.x + el.rect.width / 2),
      y: Math.round(el.rect.y + el.rect.height / 2),
      element: el,
    };
  }

  private async requestUserApproval(
    rawCommand: string,
    actionSummary: string,
    reason: string,
    riskLevel: 'medium' | 'high',
    targetDescription?: string,
  ): Promise<boolean> {
    const req = {
      id: crypto.randomUUID(),
      actionSummary,
      reason,
      riskLevel,
      rawCommand,
      targetDescription,
      createdAt: Date.now(),
    };
    this.state.status = 'awaiting_approval';
    this.state.pendingApproval = req;
    this.addLog('safety', `Esperando confirmación: ${actionSummary}`, { detail: reason, source: 'system' });

    return new Promise<boolean>((resolve) => {
      this.approvalResolver = resolve;
    });
  }

  private async executeAction(
    action: AgentAction,
    snapshot: ScreenSnapshot | null,
    cfg: AppConfig,
    signal: AbortSignal,
    source: 'local-router' | 'ai-stream',
  ): Promise<{ stopLoop: boolean; humanInterrupted?: boolean; summary: string }> {
    if (signal.aborted) {
      return { stopLoop: true, summary: 'aborted' };
    }

    // Enforce Guide (Dry-Run) mode strictly: transform OS-mutating actions into visual highlights!
    if (cfg.mode === 'guide' && (action.type === 'click' || action.type === 'type' || action.type === 'drag')) {
      if (action.type === 'click' || (action.type === 'type' && action.target)) {
        const ref = action.type === 'click' ? action.target : action.target!;
        const resolved = this.resolveTargetCoords(ref, snapshot);
        if (resolved) {
          this.pushAnnotation({
            type: 'pointer',
            x: resolved.x,
            y: resolved.y,
            text:
              action.type === 'type'
                ? `Escribe aquí: "${action.text}"`
                : `Haz clic aquí${resolved.element?.name ? ` (${resolved.element.name})` : ''}`,
            color: DEFAULT_COLORS.guide,
          });
          this.addLog('action', `[Guía] Señalando (${resolved.x}, ${resolved.y})`, { source });
        }
      }
      return { stopLoop: false, summary: `guided:${action.raw}` };
    }

    // Run local safety policy check before any OS-level action
    const safety = this.safetyGuard.evaluateAction(action, snapshot?.elements ?? [], cfg.safety);
    if (!safety.allowed && safety.requiresApproval) {
      const approved = await this.requestUserApproval(
        action.raw,
        safety.actionSummary || action.raw,
        safety.reason || 'Acción potencialmente destructiva.',
        safety.riskLevel || 'high',
        safety.targetDescription,
      );
      if (!approved || signal.aborted) {
        this.addLog('safety', `Acción bloqueada/cancelada: ${safety.actionSummary || action.raw}`, {
          source: 'system',
        });
        return { stopLoop: true, summary: `denied:${action.raw}` };
      }
      this.state.status = 'acting';
      this.emit();
    }

    switch (action.type) {
      case 'say':
        this.addLog('say', action.text, { source });
        return { stopLoop: false, summary: `say` };

      case 'done':
        this.addLog('say', action.text, { source });
        return { stopLoop: true, summary: `done` };

      case 'ask':
        this.addLog('say', action.text, { source });
        return { stopLoop: true, summary: `ask` };

      case 'clear':
        this.clearAnnotations();
        this.addLog('action', 'Anotaciones limpiadas', { source });
        return { stopLoop: false, summary: 'clear' };

      case 'point': {
        const resolved = this.resolveTargetCoords(action.target, snapshot);
        if (resolved) {
          this.pushAnnotation({
            type: 'pointer',
            x: resolved.x,
            y: resolved.y,
            text: action.text || resolved.element?.name,
            color: action.color || DEFAULT_COLORS.accent,
          });
          this.addLog('action', `Señalando "${action.text || resolved.element?.name || 'objetivo'}"`, { source });
        }
        return { stopLoop: false, summary: action.raw };
      }

      case 'circle': {
        const resolved = this.resolveTargetCoords(action.target, snapshot);
        if (resolved) {
          const radius =
            action.radius ??
            (resolved.element
              ? Math.max(22, Math.round(Math.max(resolved.element.rect.width, resolved.element.rect.height) / 2) + 8)
              : 32);
          this.pushAnnotation({
            type: 'circle',
            x: resolved.x,
            y: resolved.y,
            radius,
            color: action.color || DEFAULT_COLORS.accent,
          });
          this.addLog('action', `Resaltando área (${resolved.x}, ${resolved.y})`, { source });
        }
        return { stopLoop: false, summary: action.raw };
      }

      case 'rect':
        this.pushAnnotation({
          type: 'rect',
          x: action.x,
          y: action.y,
          width: action.width,
          height: action.height,
          color: action.color || DEFAULT_COLORS.accent,
        });
        return { stopLoop: false, summary: action.raw };

      case 'arrow':
        this.pushAnnotation({
          type: 'arrow',
          x: action.x1,
          y: action.y1,
          x2: action.x2,
          y2: action.y2,
          color: action.color || DEFAULT_COLORS.warn,
        });
        return { stopLoop: false, summary: action.raw };

      case 'note':
        this.pushAnnotation({
          type: 'note',
          x: action.x,
          y: action.y,
          text: action.text,
          color: action.color || DEFAULT_COLORS.accent,
        });
        return { stopLoop: false, summary: action.raw };

      case 'click': {
        const resolved = this.resolveTargetCoords(action.target, snapshot);
        if (!resolved) {
          this.addLog('system', `Elemento no encontrado para ${action.raw}`, { source });
          return { stopLoop: false, summary: `missing:${action.raw}` };
        }

        // JIT re-verification before clicking a UIA element
        if (resolved.element && resolved.element.name) {
          const stillValid = await this.bridge.verifyElement(resolved.x, resolved.y, resolved.element.name);
          if (!stillValid) {
            this.addLog(
              'system',
              `Re-verificación JIT: "${resolved.element.name}" se movió — recapturando pantalla.`,
              { source: 'system' },
            );
            return { stopLoop: false, summary: `jit-stale:${action.raw}` };
          }
        }

        this.state.status = 'acting';
        this.state.cursor = {
          visible: true,
          x: resolved.x,
          y: resolved.y,
          label: resolved.element?.name || 'Clic',
          clicking: true,
        };
        this.pushAnnotation({
          type: 'ripple',
          x: resolved.x,
          y: resolved.y,
          color: DEFAULT_COLORS.accent,
          ttlMs: 750,
        });

        const res = await this.bridge.click(
          resolved.x,
          resolved.y,
          action.button,
          action.clicks,
          cfg.mouseSpeedMs,
          cfg.safety.humanOverrideEnabled,
        );
        this.state.cursor = { ...this.state.cursor, clicking: false };
        this.addLog(
          'action',
          `${action.clicks === 2 ? 'Doble clic' : action.button === 'right' ? 'Clic derecho' : 'Clic'} en ${
            resolved.element ? `#${resolved.element.id} "${resolved.element.name}"` : `(${resolved.x}, ${resolved.y})`
          }`,
          { source },
        );
        return { stopLoop: false, humanInterrupted: res.interruptedByHuman, summary: action.raw };
      }

      case 'hover': {
        const resolved = this.resolveTargetCoords(action.target, snapshot);
        if (!resolved) return { stopLoop: false, summary: `missing:${action.raw}` };
        this.state.status = 'acting';
        this.state.cursor = { visible: true, x: resolved.x, y: resolved.y, label: resolved.element?.name };
        this.emit();
        const res = await this.bridge.move(
          resolved.x,
          resolved.y,
          cfg.mouseSpeedMs,
          cfg.safety.humanOverrideEnabled,
        );
        return { stopLoop: false, humanInterrupted: res.interruptedByHuman, summary: action.raw };
      }

      case 'drag': {
        this.state.status = 'acting';
        this.state.cursor = { visible: true, x: action.x2, y: action.y2, label: 'Arrastrar' };
        this.emit();
        const res = await this.bridge.drag(
          action.x1,
          action.y1,
          action.x2,
          action.y2,
          Math.max(180, cfg.mouseSpeedMs),
          cfg.safety.humanOverrideEnabled,
        );
        this.addLog('action', `Arrastrar (${action.x1},${action.y1}) → (${action.x2},${action.y2})`, { source });
        return { stopLoop: false, humanInterrupted: res.interruptedByHuman, summary: action.raw };
      }

      case 'type': {
        this.state.status = 'acting';
        if (action.target) {
          const resolved = this.resolveTargetCoords(action.target, snapshot);
          if (resolved) {
            const clickRes = await this.bridge.click(
              resolved.x,
              resolved.y,
              'left',
              1,
              cfg.mouseSpeedMs,
              cfg.safety.humanOverrideEnabled,
            );
            if (clickRes.interruptedByHuman) {
              return { stopLoop: false, humanInterrupted: true, summary: action.raw };
            }
            await this.sleep(40, signal);
          }
        }
        await this.bridge.typeText(action.text);
        this.addLog('action', `Escribir "${action.text.slice(0, 50)}"`, { source });
        return { stopLoop: false, summary: action.raw };
      }

      case 'hotkey': {
        this.state.status = 'acting';
        await this.bridge.hotkey(action.keys);
        this.addLog('action', `Teclas: ${action.keys.join('+')}`, { source });
        return { stopLoop: false, summary: action.raw };
      }

      case 'scroll': {
        this.state.status = 'acting';
        const deltaY = action.direction === 'up' ? action.amount : action.direction === 'down' ? -action.amount : 0;
        const deltaX = action.direction === 'right' ? action.amount : action.direction === 'left' ? -action.amount : 0;
        await this.bridge.scroll(action.x, action.y, deltaY, deltaX);
        this.addLog('action', `Scroll ${action.direction} (${action.amount})`, { source });
        return { stopLoop: false, summary: action.raw };
      }

      case 'launch': {
        this.state.status = 'acting';
        const res = await this.bridge.launch(action.target);
        this.addLog('action', `Abrir "${action.target}"`, { detail: res.detail, source });
        return { stopLoop: false, summary: action.raw };
      }

      case 'wait':
        await this.sleep(action.ms, signal);
        return { stopLoop: false, summary: action.raw };

      case 'wait_change': {
        const baselineHash = snapshot?.frameHash;
        const deadline = Date.now() + action.timeoutMs;
        while (Date.now() < deadline && !signal.aborted) {
          await this.sleep(220, signal);
          if (!baselineHash) break;
          const probe = await this.bridge.capture({ ...cfg.capture, burnSetOfMarks: false, maxUiaElements: 1 });
          if (probe.frameHash !== baselineHash) break;
        }
        return { stopLoop: false, summary: action.raw };
      }
    }
  }

  private sleep(ms: number, signal: AbortSignal): Promise<void> {
    return new Promise((resolve) => {
      if (signal.aborted) return resolve();
      const timer = setTimeout(() => {
        signal.removeEventListener('abort', onAbort);
        resolve();
      }, ms);
      const onAbort = () => {
        clearTimeout(timer);
        resolve();
      };
      signal.addEventListener('abort', onAbort, { once: true });
    });
  }
}
