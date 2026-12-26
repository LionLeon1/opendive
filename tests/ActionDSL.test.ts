import { describe, expect, it } from 'vitest';
import { parseActionLine, StreamingDSLBuffer } from '../src/core/agent/ActionDSL';

describe('ActionDSL parser', () => {
  it('parses UIA element clicks and coordinate clicks', () => {
    expect(parseActionLine('CLICK #14')).toMatchObject({
      type: 'click',
      target: { kind: 'element', elementId: 14 },
      button: 'left',
      clicks: 1,
    });
    expect(parseActionLine('DOUBLE_CLICK 640 320')).toMatchObject({
      type: 'click',
      target: { kind: 'point', x: 640, y: 320 },
      button: 'left',
      clicks: 2,
    });
    expect(parseActionLine('RIGHT_CLICK #3')).toMatchObject({
      type: 'click',
      target: { kind: 'element', elementId: 3 },
      button: 'right',
      clicks: 1,
    });
  });

  it('parses TYPE with and without target and handles Spanish Unicode characters', () => {
    expect(parseActionLine('TYPE #1 "Configuración rápida ñandú"')).toMatchObject({
      type: 'type',
      target: { kind: 'element', elementId: 1 },
      text: 'Configuración rápida ñandú',
    });
    expect(parseActionLine('TYPE "Hola \\"mundo\\""')).toMatchObject({
      type: 'type',
      target: undefined,
      text: 'Hola "mundo"',
    });
  });

  it('parses hotkeys, scroll, launch, and visual overlay annotations', () => {
    expect(parseActionLine('HOTKEY Ctrl+Shift+T')).toMatchObject({
      type: 'hotkey',
      keys: ['Ctrl', 'Shift', 'T'],
    });
    expect(parseActionLine('SCROLL 500 300 down 8')).toMatchObject({
      type: 'scroll',
      x: 500,
      y: 300,
      direction: 'down',
      amount: 8,
    });
    expect(parseActionLine('POINT #5 "Haz clic aquí" #a855f7')).toMatchObject({
      type: 'point',
      target: { kind: 'element', elementId: 5 },
      text: 'Haz clic aquí',
      color: '#a855f7',
    });
    expect(parseActionLine('ARROW 100 200 400 500 #f59e0b')).toMatchObject({
      type: 'arrow',
      x1: 100,
      y1: 200,
      x2: 400,
      y2: 500,
      color: '#f59e0b',
    });
    expect(parseActionLine('NOTE 300 180 "Revisa este campo" #22c55e')).toMatchObject({
      type: 'note',
      x: 300,
      y: 180,
      text: 'Revisa este campo',
      color: '#22c55e',
    });
  });

  it('streams actions immediately across chunk boundaries and ignores code fences', () => {
    const buf = new StreamingDSLBuffer();
    expect(buf.push('```text\nSAY "Abriendo')).toEqual([]);
    const batch1 = buf.push(' barra"\nCLI');
    expect(batch1).toHaveLength(1);
    expect(batch1[0]).toMatchObject({ type: 'say', text: 'Abriendo barra' });

    const batch2 = buf.push('CK #1\nPRESS Enter\n```');
    expect(batch2).toHaveLength(2);
    expect(batch2[0]).toMatchObject({ type: 'click', target: { kind: 'element', elementId: 1 } });
    expect(batch2[1]).toMatchObject({ type: 'hotkey', keys: ['Enter'] });
    expect(buf.flush()).toEqual([]);
  });
});
