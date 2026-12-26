import type { ActiveWindowInfo, SafetyConfig, UIElement } from '../../shared/types';
import type { AgentAction } from '../agent/ActionDSL';

export interface SafetyEvaluation {
  allowed: boolean;
  requiresApproval: boolean;
  riskLevel?: 'medium' | 'high';
  reason?: string;
  actionSummary?: string;
  targetDescription?: string;
}

const DESTRUCTIVE_UI_PATTERNS: Array<{ re: RegExp; reason: string; risk: 'medium' | 'high' }> = [
  { re: /\b(?:delete|eliminar|borrar|permanently|definitivamente|empty\s+trash|vaciar\s+papelera|remove\s+account)\b/i, reason: 'Esta acción parece eliminar datos de forma permanente.', risk: 'high' },
  { re: /\b(?:format|formatear|erase|wipe|factory\s+reset|restablecer)\b/i, reason: 'Esta acción puede formatear o borrar discos/configuración.', risk: 'high' },
  { re: /\b(?:uninstall|desinstalar)\b/i, reason: 'Esta acción desinstalará software del equipo.', risk: 'medium' },
  { re: /\b(?:pay|pagar|purchase|comprar|place\s+order|confirmar\s+pago|checkout|transfer|transferir|wire)\b/i, reason: 'Esta acción parece confirmar un pago o transferencia financiera.', risk: 'high' },
  { re: /\b(?:send|enviar|publish|publicar|post\s+now|submit\s+order|reply\s+all)\b/i, reason: 'Esta acción enviará o publicará contenido hacia terceros.', risk: 'medium' },
  { re: /\b(?:shut\s*down|apagar|restart|reiniciar|sign\s+out|cerrar\s+sesi[oó]n)\b/i, reason: 'Esta acción apagará o reiniciará el sistema o cerrará sesión.', risk: 'high' },
];

const DANGEROUS_TYPED_PATTERNS: Array<{ re: RegExp; reason: string; risk: 'medium' | 'high' }> = [
  { re: /\b(?:rm\s+-rf|del\s+\/[fqs]|rd\s+\/s|rmdir\s+\/s|remove-item\s+.*-recurse|format\s+[a-z]:|diskpart|reg\s+delete)\b/i, reason: 'El texto a escribir contiene un comando destructivo de terminal.', risk: 'high' },
  { re: /\b(?:shutdown\s+\/[sr]|stop-computer|restart-computer)\b/i, reason: 'El texto a escribir apaga o reinicia Windows.', risk: 'high' },
];

const DANGEROUS_LAUNCH_PATTERNS: Array<{ re: RegExp; reason: string; risk: 'medium' | 'high' }> = [
  { re: /\b(?:diskpart|regedit|format|bcdedit|cipher)\b/i, reason: 'Se solicitó abrir una utilidad administrativa sensible de Windows.', risk: 'high' },
];

/**
 * Local real-time safety & privacy policy layer that sits directly in front of
 * Win32 input execution — independent of the cloud AI model.
 */
export class SafetyGuard {
  /**
   * Checks whether the currently focused Windows app is on the user's privacy exclusion list.
   */
  checkPrivacyExclusion(activeWindow: ActiveWindowInfo, config: SafetyConfig): { blocked: boolean; matchedRule?: string } {
    const titleLower = (activeWindow.title || '').toLowerCase();
    const procLower = (activeWindow.processName || '').toLowerCase();

    for (const rawRule of config.excludedWindows) {
      const rule = rawRule.trim().toLowerCase();
      if (!rule) continue;
      if (titleLower.includes(rule) || procLower.includes(rule)) {
        return { blocked: true, matchedRule: rawRule };
      }
    }
    return { blocked: false };
  }

  /**
   * Inspects an action before OS execution to decide if it requires explicit user approval.
   */
  evaluateAction(
    action: AgentAction,
    elements: UIElement[],
    config: SafetyConfig,
  ): SafetyEvaluation {
    if (!config.confirmDestructive) {
      return { allowed: true, requiresApproval: false };
    }

    if (action.type === 'click') {
      if (action.target.kind === 'element') {
        const targetId = action.target.elementId;
        const el = elements.find((e) => e.id === targetId);
        const label = `${el?.name ?? ''} ${el?.automationId ?? ''}`.trim();
        for (const rule of DESTRUCTIVE_UI_PATTERNS) {
          if (rule.re.test(label)) {
            return {
              allowed: false,
              requiresApproval: true,
              riskLevel: rule.risk,
              reason: rule.reason,
              actionSummary: `Clic en #${targetId} ("${el?.name || 'elemento'}")`,
              targetDescription: el ? `${el.controlType}: ${el.name}` : undefined,
            };
          }
        }
      }
    }

    if (action.type === 'hotkey') {
      const normalized = action.keys.map((k) => k.toLowerCase()).sort().join('+');
      if (normalized === 'alt+f4') {
        return {
          allowed: false,
          requiresApproval: true,
          riskLevel: 'medium',
          reason: 'Alt+F4 cerrará la ventana o aplicación activa.',
          actionSummary: 'Atajo Alt+F4 (cerrar ventana)',
        };
      }
      if (normalized === 'delete+shift' || normalized === 'ctrl+delete+shift') {
        return {
          allowed: false,
          requiresApproval: true,
          riskLevel: 'high',
          reason: 'Este atajo elimina archivos de forma permanente sin pasar por la Papelera.',
          actionSummary: `Atajo ${action.keys.join('+')}`,
        };
      }
    }

    if (action.type === 'type') {
      for (const rule of DANGEROUS_TYPED_PATTERNS) {
        if (rule.re.test(action.text)) {
          return {
            allowed: false,
            requiresApproval: true,
            riskLevel: rule.risk,
            reason: rule.reason,
            actionSummary: `Escribir "${action.text.slice(0, 60)}"`,
          };
        }
      }
    }

    if (action.type === 'launch') {
      for (const rule of DANGEROUS_LAUNCH_PATTERNS) {
        if (rule.re.test(action.target)) {
          return {
            allowed: false,
            requiresApproval: true,
            riskLevel: rule.risk,
            reason: rule.reason,
            actionSummary: `Abrir "${action.target}"`,
          };
        }
      }
    }

    return { allowed: true, requiresApproval: false };
  }
}
