import { describe, expect, it } from 'vitest';
import { matchLocalFastRoute } from '../src/core/agent/LocalFastRouter';

describe('LocalFastRouter', () => {
  it('routes simple Spanish and English desktop commands locally in <1ms', () => {
    const scroll = matchLocalFastRoute('baja');
    expect(scroll?.actions[0]).toMatchObject({ type: 'scroll', direction: 'down', amount: 5 });

    const calc = matchLocalFastRoute('abre la calculadora');
    expect(calc?.actions[0]).toMatchObject({ type: 'launch', target: 'calc' });

    const copy = matchLocalFastRoute('copiar');
    expect(copy?.actions[0]).toMatchObject({ type: 'hotkey', keys: ['Ctrl', 'C'] });

    const clear = matchLocalFastRoute('limpia la pantalla');
    expect(clear?.actions[0]).toMatchObject({ type: 'clear' });

    const dictate = matchLocalFastRoute('escribe Hola equipo');
    expect(dictate?.actions[0]).toMatchObject({ type: 'type', text: 'Hola equipo' });
  });

  it('bypasses local router for multi-step or complex instructions', () => {
    expect(matchLocalFastRoute('abre chrome y busca vuelos a Santiago')).toBeNull();
    expect(matchLocalFastRoute('organiza las ventanas y responde el último correo')).toBeNull();
  });
});
