import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { IPC_CHANNELS } from '../src/shared/ipc';

describe('Electron preload sandbox safety', () => {
  const preloadSource = fs.readFileSync(
    path.resolve(__dirname, '../src/main/preload.ts'),
    'utf8',
  );

  it('has zero runtime imports other than electron (required by Electron 20+ sandbox)', () => {
    const importLines = preloadSource
      .split('\n')
      .map((l) => l.trim())
      .filter((l) => l.startsWith('import ') && !l.startsWith('import type '));

    expect(importLines).toEqual(["import { contextBridge, ipcRenderer } from 'electron';"]);
    expect(preloadSource).not.toMatch(/require\s*\(\s*['"]\./);
  });

  it('keeps every IPC channel string synchronized with src/shared/ipc.ts', () => {
    for (const [key, channel] of Object.entries(IPC_CHANNELS)) {
      expect(preloadSource).toContain(`${key}: '${channel}'`);
    }
  });
});
