import { describe, expect, it } from 'vitest';
import { SkydiveAgent } from '../src/core/agent/SkydiveAgent';
import { MockDesktopBridge } from '../src/core/bridge/MockDesktopBridge';
import { createDefaultConfig } from '../src/core/config/ConfigStore';
import { ProviderRouter } from '../src/core/providers/ProviderRegistry';
import { SafetyGuard } from '../src/core/safety/SafetyGuard';

function createMockStreamFetch(dslScript: string): typeof fetch {
  return async () => {
    const encoder = new TextEncoder();
    const lines = dslScript.split('\n').map((l) => l + '\n');
    const stream = new ReadableStream<Uint8Array>({
      start(controller) {
        for (const chunk of lines) {
          const payload = JSON.stringify({
            candidates: [{ content: { parts: [{ text: chunk }] } }],
          });
          controller.enqueue(encoder.encode(`data: ${payload}\n\n`));
        }
        controller.close();
      },
    });
    return new Response(stream, { status: 200, headers: { 'Content-Type': 'text/event-stream' } });
  };
}

describe('SkydiveAgent end-to-end flows', () => {
  it('executes Tier-0 local fast route without calling any AI provider', async () => {
    const bridge = new MockDesktopBridge();
    const cfg = createDefaultConfig();
    let fetchCalled = false;
    const router = new ProviderRouter(async () => {
      fetchCalled = true;
      throw new Error('Should not be called');
    });

    const agent = new SkydiveAgent({
      bridge,
      providerRouter: router,
      safetyGuard: new SafetyGuard(),
      getConfig: () => cfg,
    });

    await agent.runInstruction('abre la calculadora');
    expect(fetchCalled).toBe(false);
    expect(bridge.recordedActions).toHaveLength(1);
    expect(bridge.recordedActions[0]).toMatchObject({ type: 'launch', args: { target: 'calc' } });
    expect(agent.getState().status).toBe('idle');
  });

  it('streams and dispatches UIA actions line-by-line from an AI provider', async () => {
    const bridge = new MockDesktopBridge();
    const cfg = createDefaultConfig();
    cfg.providers.gemini.apiKey = 'test-key';

    const router = new ProviderRouter(
      createMockStreamFetch(
        'SAY "Buscando OpenDive"\nCLICK #1\nTYPE "OpenDive GitHub"\nPRESS Enter\nDONE "Búsqueda lanzada."',
      ),
    );

    const agent = new SkydiveAgent({
      bridge,
      providerRouter: router,
      safetyGuard: new SafetyGuard(),
      getConfig: () => cfg,
    });

    await agent.runInstruction('busca OpenDive en Chrome');

    expect(bridge.recordedActions.map((a) => a.type)).toEqual(['click', 'type', 'hotkey']);
    expect(bridge.recordedActions[0].args).toMatchObject({ x: 840, y: 65 });
    expect(bridge.recordedActions[1].args).toMatchObject({ text: 'OpenDive GitHub' });
    expect(bridge.recordedActions[2].args).toMatchObject({ keys: ['Enter'] });
    expect(agent.getState().status).toBe('idle');
  });

  it('blocks screen capture when an excluded private window is active', async () => {
    const bridge = new MockDesktopBridge();
    bridge.activeWindow = {
      title: '1Password — Personal Vault',
      processName: '1Password',
      processId: 999,
      rect: { x: 0, y: 0, width: 1000, height: 700 },
    };

    const cfg = createDefaultConfig();
    cfg.providers.gemini.apiKey = 'test-key';
    let fetchCalled = false;
    const router = new ProviderRouter(async () => {
      fetchCalled = true;
      throw new Error('Should not call AI on private window');
    });

    const agent = new SkydiveAgent({
      bridge,
      providerRouter: router,
      safetyGuard: new SafetyGuard(),
      getConfig: () => cfg,
    });

    await agent.runInstruction('copia mi contraseña');
    expect(fetchCalled).toBe(false);
    expect(agent.getState().logs.some((l) => l.kind === 'safety')).toBe(true);
  });

  it('pauses for interactive approval before clicking destructive buttons', async () => {
    const bridge = new MockDesktopBridge();
    const cfg = createDefaultConfig();
    cfg.providers.gemini.apiKey = 'test-key';

    const router = new ProviderRouter(createMockStreamFetch('CLICK #4\nDONE "Borrado"'));
    let agentRef: SkydiveAgent;

    agentRef = new SkydiveAgent({
      bridge,
      providerRouter: router,
      safetyGuard: new SafetyGuard(),
      getConfig: () => cfg,
      onStateChange: (s) => {
        if (s.pendingApproval) {
          // Simulate user clicking Cancel
          setTimeout(() => agentRef.resolveApproval(s.pendingApproval!.id, false), 10);
        }
      },
    });

    await agentRef.runInstruction('elimina la cuenta');
    expect(bridge.recordedActions).toHaveLength(0);
    expect(agentRef.getState().logs.some((l) => l.text.includes('bloqueada/cancelada'))).toBe(true);
  });

  it('converts clicks into non-destructive on-screen pointers in Guide mode', async () => {
    const bridge = new MockDesktopBridge();
    const cfg = createDefaultConfig();
    cfg.mode = 'guide';
    cfg.providers.gemini.apiKey = 'test-key';

    const router = new ProviderRouter(createMockStreamFetch('CLICK #3\nDONE "Te lo señalé en pantalla."'));
    const agent = new SkydiveAgent({
      bridge,
      providerRouter: router,
      safetyGuard: new SafetyGuard(),
      getConfig: () => cfg,
    });

    await agent.runInstruction('muéstrame dónde buscar');
    expect(bridge.recordedActions).toHaveLength(0);
    expect(agent.getState().annotations.some((a) => a.type === 'pointer')).toBe(true);
  });

  it('pauses immediately when human physical mouse takeover is detected', async () => {
    const bridge = new MockDesktopBridge();
    bridge.simulateHumanInterrupt = true;
    const cfg = createDefaultConfig();
    cfg.providers.gemini.apiKey = 'test-key';

    const router = new ProviderRouter(createMockStreamFetch('CLICK #1\nTYPE "should not happen"\nDONE "Ok"'));
    const agent = new SkydiveAgent({
      bridge,
      providerRouter: router,
      safetyGuard: new SafetyGuard(),
      getConfig: () => cfg,
    });

    await agent.runInstruction('haz clic en la barra');
    expect(agent.getState().status).toBe('paused_human_override');
    expect(bridge.recordedActions).toHaveLength(1);
  });
});
