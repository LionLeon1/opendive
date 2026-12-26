import type { AgentAction } from './ActionDSL';

export interface FastRouteMatch {
  actions: AgentAction[];
  summary: string;
}

const APP_LAUNCH_PATTERNS: Array<{ pattern: RegExp; target: string; label: string }> = [
  { pattern: /^(?:abre|abrir|open|launch)\s+(?:el\s+)?(?:bloc de notas|notepad)$/i, target: 'notepad', label: 'Bloc de notas' },
  { pattern: /^(?:abre|abrir|open|launch)\s+(?:la\s+)?(?:calculadora|calc|calculator)$/i, target: 'calc', label: 'Calculadora' },
  { pattern: /^(?:abre|abrir|open|launch)\s+(?:google\s+)?chrome$/i, target: 'chrome', label: 'Chrome' },
  { pattern: /^(?:abre|abrir|open|launch)\s+(?:microsoft\s+)?edge$/i, target: 'edge', label: 'Edge' },
  { pattern: /^(?:abre|abrir|open|launch)\s+(?:el\s+)?(?:explorador(?:\s+de\s+archivos)?|explorer|archivos)$/i, target: 'explorer', label: 'Explorador de archivos' },
  { pattern: /^(?:abre|abrir|open|launch)\s+(?:la\s+)?(?:configuraci[oó]n|settings|ajustes)$/i, target: 'settings', label: 'Configuración de Windows' },
  { pattern: /^(?:abre|abrir|open|launch)\s+(?:la\s+)?(?:terminal|consola|windows terminal|wt)$/i, target: 'terminal', label: 'Terminal' },
  { pattern: /^(?:abre|abrir|open|launch)\s+(?:vs\s*code|visual studio code|code)$/i, target: 'vscode', label: 'VS Code' },
  { pattern: /^(?:abre|abrir|open|launch)\s+spotify$/i, target: 'spotify', label: 'Spotify' },
  { pattern: /^(?:abre|abrir|open|launch)\s+paint$/i, target: 'paint', label: 'Paint' },
];

/**
 * Tier-0 Local Instant Router (~10ms, $0 API cost).
 * Handles unambiguous single-intent Windows commands immediately without a cloud round-trip.
 * Complex or multi-step instructions return null and proceed to the AI vision/UIA agent.
 */
export function matchLocalFastRoute(instruction: string): FastRouteMatch | null {
  const text = instruction.trim();
  if (!text) return null;

  // Never intercept multi-step instructions containing connectors
  if (/\b(?:y luego|despu[eé]s|and then|then |y busca|y escribe|y haz|and search|and type)\b/i.test(text)) {
    return null;
  }

  // Clear on-screen annotations
  if (/^(?:limpia(?:r)?(?:\s+la)?\s+pantalla|borra(?:r)?\s+(?:las\s+)?(?:marcas|anotaciones|dibujos)|clear(?:\s+(?:screen|marks|overlay|annotations))?)$/i.test(text)) {
    return {
      summary: 'Limpiar anotaciones en pantalla',
      actions: [
        { type: 'clear', raw: 'CLEAR' },
        { type: 'done', text: 'Anotaciones limpiadas.', raw: 'DONE "Anotaciones limpiadas."' },
      ],
    };
  }

  // Scroll commands
  if (/^(?:baja(?:r)?|scroll\s+down|desplaza(?:r)?\s+(?:hacia\s+)?abajo)(?:\s+(\d+))?$/i.test(text)) {
    const m = text.match(/(\d+)$/);
    const amount = m ? Math.min(20, Math.max(1, Number(m[1]))) : 5;
    return {
      summary: `Scroll hacia abajo (${amount})`,
      actions: [
        { type: 'scroll', direction: 'down', amount, raw: `SCROLL down ${amount}` },
        { type: 'done', text: 'Listo.', raw: 'DONE "Listo."' },
      ],
    };
  }

  if (/^(?:sube|subir|scroll\s+up|desplaza(?:r)?\s+(?:hacia\s+)?arriba)(?:\s+(\d+))?$/i.test(text)) {
    const m = text.match(/(\d+)$/);
    const amount = m ? Math.min(20, Math.max(1, Number(m[1]))) : 5;
    return {
      summary: `Scroll hacia arriba (${amount})`,
      actions: [
        { type: 'scroll', direction: 'up', amount, raw: `SCROLL up ${amount}` },
        { type: 'done', text: 'Listo.', raw: 'DONE "Listo."' },
      ],
    };
  }

  // Instant app launchers
  for (const app of APP_LAUNCH_PATTERNS) {
    if (app.pattern.test(text)) {
      return {
        summary: `Abrir ${app.label}`,
        actions: [
          { type: 'launch', target: app.target, raw: `LAUNCH "${app.target}"` },
          { type: 'done', text: `Abriendo ${app.label}.`, raw: `DONE "Abriendo ${app.label}."` },
        ],
      };
    }
  }

  // Common instant Windows hotkeys
  const hotkeyRules: Array<{ pattern: RegExp; keys: string[]; summary: string }> = [
    { pattern: /^(?:copia(?:r)?|copy)$/i, keys: ['Ctrl', 'C'], summary: 'Copiar (Ctrl+C)' },
    { pattern: /^(?:pega(?:r)?|paste)$/i, keys: ['Ctrl', 'V'], summary: 'Pegar (Ctrl+V)' },
    { pattern: /^(?:corta(?:r)?|cut)$/i, keys: ['Ctrl', 'X'], summary: 'Cortar (Ctrl+X)' },
    { pattern: /^(?:deshacer|undo)$/i, keys: ['Ctrl', 'Z'], summary: 'Deshacer (Ctrl+Z)' },
    { pattern: /^(?:rehacer|redo)$/i, keys: ['Ctrl', 'Y'], summary: 'Rehacer (Ctrl+Y)' },
    { pattern: /^(?:selecciona(?:r)?\s+todo|select\s+all)$/i, keys: ['Ctrl', 'A'], summary: 'Seleccionar todo (Ctrl+A)' },
    { pattern: /^(?:guarda(?:r)?|save)$/i, keys: ['Ctrl', 'S'], summary: 'Guardar (Ctrl+S)' },
    { pattern: /^(?:nueva\s+pesta[ñn]a|new\s+tab)$/i, keys: ['Ctrl', 'T'], summary: 'Nueva pestaña (Ctrl+T)' },
    { pattern: /^(?:cierra|cerrar)\s+pesta[ñn]a|close\s+tab$/i, keys: ['Ctrl', 'W'], summary: 'Cerrar pestaña (Ctrl+W)' },
    { pattern: /^(?:recarga(?:r)?|actualiza(?:r)?|refresh|reload)$/i, keys: ['Ctrl', 'R'], summary: 'Recargar (Ctrl+R)' },
    { pattern: /^(?:atr[aá]s|volver|go\s+back)$/i, keys: ['Alt', 'Left'], summary: 'Atrás (Alt+Left)' },
    { pattern: /^(?:adelante|go\s+forward)$/i, keys: ['Alt', 'Right'], summary: 'Adelante (Alt+Right)' },
    { pattern: /^(?:mostrar\s+escritorio|minimizar\s+todo|show\s+desktop)$/i, keys: ['Win', 'D'], summary: 'Mostrar escritorio (Win+D)' },
    { pattern: /^(?:cambia(?:r)?\s+(?:de\s+)?ventana|switch\s+window|alt\s+tab)$/i, keys: ['Alt', 'Tab'], summary: 'Cambiar ventana (Alt+Tab)' },
    { pattern: /^(?:sube|subir)\s+(?:el\s+)?volumen|volume\s+up$/i, keys: ['VolumeUp'], summary: 'Subir volumen' },
    { pattern: /^(?:baja|bajar)\s+(?:el\s+)?volumen|volume\s+down$/i, keys: ['VolumeDown'], summary: 'Bajar volumen' },
    { pattern: /^(?:silencia(?:r)?|mute)$/i, keys: ['VolumeMute'], summary: 'Silenciar volumen' },
    { pattern: /^(?:pausa(?:r)?|reproducir|play\s*\/?\s*pause)\s*(?:m[uú]sica|audio|video)?$/i, keys: ['PlayPause'], summary: 'Reproducir / Pausar' },
  ];

  for (const rule of hotkeyRules) {
    if (rule.pattern.test(text)) {
      return {
        summary: rule.summary,
        actions: [
          { type: 'hotkey', keys: rule.keys, raw: `HOTKEY ${rule.keys.join('+')}` },
          { type: 'done', text: rule.summary, raw: `DONE "${rule.summary}"` },
        ],
      };
    }
  }

  // Direct dictation: "escribe <texto>" / "type <text>"
  const typeMatch = text.match(/^(?:escribe|dicta|type)\s+(.+)$/i);
  if (typeMatch && typeMatch[1].trim().length > 0) {
    const payload = typeMatch[1].trim().replace(/^["']|["']$/g, '');
    return {
      summary: `Escribir "${payload.slice(0, 40)}"`,
      actions: [
        { type: 'type', text: payload, raw: `TYPE "${payload}"` },
        { type: 'done', text: 'Texto escrito.', raw: 'DONE "Texto escrito."' },
      ],
    };
  }

  return null;
}
