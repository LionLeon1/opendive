import { describe, expect, it } from 'vitest';
import { createDefaultConfig } from '../src/core/config/ConfigStore';
import { SafetyGuard } from '../src/core/safety/SafetyGuard';
import type { UIElement } from '../src/shared/types';

describe('SafetyGuard', () => {
  const guard = new SafetyGuard();
  const cfg = createDefaultConfig().safety;

  const elements: UIElement[] = [
    { id: 1, name: 'Search', controlType: 'Button', rect: { x: 0, y: 0, width: 100, height: 30 }, enabled: true },
    { id: 4, name: 'Delete Account Permanently', controlType: 'Button', rect: { x: 0, y: 0, width: 160, height: 30 }, enabled: true },
    { id: 5, name: 'Confirmar pago $250', controlType: 'Button', rect: { x: 0, y: 0, width: 160, height: 30 }, enabled: true },
  ];

  it('blocks screen capture on privacy-excluded windows', () => {
    const res = guard.checkPrivacyExclusion(
      { title: 'Vault — 1Password', processName: '1Password', processId: 100, rect: { x: 0, y: 0, width: 800, height: 600 } },
      cfg,
    );
    expect(res.blocked).toBe(true);
    expect(res.matchedRule).toBe('1Password');

    const safe = guard.checkPrivacyExclusion(
      { title: 'Visual Studio Code', processName: 'Code', processId: 101, rect: { x: 0, y: 0, width: 800, height: 600 } },
      cfg,
    );
    expect(safe.blocked).toBe(false);
  });

  it('flags destructive button clicks, hotkeys, and terminal commands for approval', () => {
    expect(
      guard.evaluateAction(
        { type: 'click', target: { kind: 'element', elementId: 1 }, button: 'left', clicks: 1, raw: 'CLICK #1' },
        elements,
        cfg,
      ).allowed,
    ).toBe(true);

    const delEval = guard.evaluateAction(
      { type: 'click', target: { kind: 'element', elementId: 4 }, button: 'left', clicks: 1, raw: 'CLICK #4' },
      elements,
      cfg,
    );
    expect(delEval.allowed).toBe(false);
    expect(delEval.requiresApproval).toBe(true);
    expect(delEval.riskLevel).toBe('high');

    const payEval = guard.evaluateAction(
      { type: 'click', target: { kind: 'element', elementId: 5 }, button: 'left', clicks: 1, raw: 'CLICK #5' },
      elements,
      cfg,
    );
    expect(payEval.requiresApproval).toBe(true);

    const altF4 = guard.evaluateAction(
      { type: 'hotkey', keys: ['Alt', 'F4'], raw: 'HOTKEY Alt+F4' },
      elements,
      cfg,
    );
    expect(altF4.requiresApproval).toBe(true);

    const rmRf = guard.evaluateAction(
      { type: 'type', text: 'rm -rf /tmp/project', raw: 'TYPE "rm -rf /tmp/project"' },
      elements,
      cfg,
    );
    expect(rmRf.requiresApproval).toBe(true);
  });
});
