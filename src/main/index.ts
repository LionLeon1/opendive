import path from 'node:path';
import {
  app,
  BrowserWindow,
  globalShortcut,
  ipcMain,
  Menu,
  nativeImage,
  safeStorage,
  screen,
  Tray,
} from 'electron';
import {
  IPC_CHANNELS,
  type ApprovalDecisionPayload,
  type AudioSubmitPayload,
} from '../shared/ipc';
import type { AgentMode, AgentStateSnapshot, AppConfig, ProviderId } from '../shared/types';
import { SkydiveAgent } from '../core/agent/SkydiveAgent';
import type { DesktopBridge } from '../core/bridge/DesktopBridge';
import { MockDesktopBridge } from '../core/bridge/MockDesktopBridge';
import { WindowsNativeBridge } from '../core/bridge/WindowsNativeBridge';
import { ConfigStore, type SecretCipher } from '../core/config/ConfigStore';
import { createProviderAdapter, ProviderRouter } from '../core/providers/ProviderRegistry';
import { VoiceTranscriber } from '../core/providers/VoiceTranscriber';
import { SafetyGuard } from '../core/safety/SafetyGuard';

let overlayWin: BrowserWindow | null = null;
let commandBarWin: BrowserWindow | null = null;
let safetyWin: BrowserWindow | null = null;
let settingsWin: BrowserWindow | null = null;
let tray: Tray | null = null;
let isQuitting = false;

let configStore: ConfigStore;
let bridge: DesktopBridge;
let bridgeReadyPromise: Promise<void> | null = null;
let agent: SkydiveAgent;
let transcriber: VoiceTranscriber;

const isDev = !app.isPackaged && Boolean(process.env.VITE_DEV_SERVER_URL);

function createElectronCipher(): SecretCipher {
  return {
    encrypt(plain: string): string {
      if (!plain) return '';
      if (safeStorage.isEncryptionAvailable()) {
        return 'enc:' + safeStorage.encryptString(plain).toString('base64');
      }
      return 'plain:' + plain;
    },
    decrypt(encoded: string): string {
      if (!encoded) return '';
      if (encoded.startsWith('enc:') && safeStorage.isEncryptionAvailable()) {
        try {
          return safeStorage.decryptString(Buffer.from(encoded.slice(4), 'base64'));
        } catch {
          return '';
        }
      }
      if (encoded.startsWith('plain:')) return encoded.slice(6);
      return encoded;
    },
  };
}

function createTrayIcon(): Electron.NativeImage {
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="32" height="32" viewBox="0 0 32 32">
    <defs><linearGradient id="g" x1="0" y1="0" x2="1" y2="1"><stop offset="0%" stop-color="#38bdf8"/><stop offset="100%" stop-color="#6366f1"/></linearGradient></defs>
    <rect width="32" height="32" rx="8" fill="#0f172a"/>
    <path d="M16 5 L26 16 L16 27 L6 16 Z" fill="url(#g)"/>
    <circle cx="16" cy="16" r="4" fill="#ffffff"/>
  </svg>`;
  return nativeImage.createFromDataURL(`data:image/svg+xml;base64,${Buffer.from(svg).toString('base64')}`);
}

function loadRendererPage(win: BrowserWindow, htmlFile: string): void {
  if (isDev && process.env.VITE_DEV_SERVER_URL) {
    void win.loadURL(`${process.env.VITE_DEV_SERVER_URL}/${htmlFile}`);
  } else {
    void win.loadFile(path.resolve(__dirname, `../../renderer/${htmlFile}`));
  }
}

function syncAuxiliaryWindows(state: AgentStateSnapshot): void {
  // Show passive fullscreen annotation overlay ONLY while something is drawn on screen
  const needsOverlay =
    state.cursor.visible ||
    state.annotations.length > 0 ||
    (state.showSomOverlay && state.somElements.length > 0);

  if (overlayWin && !overlayWin.isDestroyed()) {
    if (needsOverlay && !overlayWin.isVisible()) {
      overlayWin.showInactive();
    } else if (!needsOverlay && overlayWin.isVisible()) {
      overlayWin.hide();
    }
  }

  // Show compact Safety confirmation window ONLY when approval is pending
  if (safetyWin && !safetyWin.isDestroyed()) {
    if (state.pendingApproval && !safetyWin.isVisible()) {
      safetyWin.center();
      safetyWin.show();
      safetyWin.focus();
    } else if (!state.pendingApproval && safetyWin.isVisible()) {
      safetyWin.hide();
    }
  }
}

function broadcastState(state: AgentStateSnapshot): void {
  syncAuxiliaryWindows(state);
  const targets = [overlayWin, commandBarWin, safetyWin, settingsWin];
  for (const win of targets) {
    if (win && !win.isDestroyed()) {
      win.webContents.send(IPC_CHANNELS.AGENT_STATE_UPDATED, state);
    }
  }
}

/**
 * Fullscreen 100% passive visual annotation canvas.
 * NEVER focusable and ALWAYS click-through (setIgnoreMouseEvents(true)) so it
 * can physically NEVER block clicks or freeze the Windows desktop.
 * Hidden automatically when idle to avoid any Windows DWM/GPU overhead.
 */
function createOverlayWindow(): BrowserWindow {
  const display = screen.getPrimaryDisplay();
  const { x, y, width, height } = display.bounds;
  const cfg = configStore.get();

  const win = new BrowserWindow({
    x,
    y,
    width,
    height,
    show: false,
    transparent: true,
    frame: false,
    alwaysOnTop: true,
    skipTaskbar: true,
    resizable: false,
    movable: false,
    fullscreenable: false,
    hasShadow: false,
    focusable: false,
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
    },
  });

  win.setAlwaysOnTop(true, 'floating');
  win.setIgnoreMouseEvents(true);

  if (cfg.capture.excludeOverlayFromCapture) {
    win.setContentProtection(true);
  }

  loadRendererPage(win, 'index.html');
  return win;
}

/**
 * Compact floating bottom-center command bar window (740x285).
 * Only occupies a small pill region — never covers or blocks the rest of Windows!
 */
function createCommandBarWindow(): BrowserWindow {
  const { x, y, width, height } = screen.getPrimaryDisplay().workArea;
  const cfg = configStore.get();
  const barWidth = Math.min(740, width - 32);
  const barHeight = 285;
  const barX = Math.round(x + (width - barWidth) / 2);
  const barY = Math.round(y + height - barHeight - 12);

  const win = new BrowserWindow({
    x: barX,
    y: barY,
    width: barWidth,
    height: barHeight,
    show: true,
    transparent: true,
    frame: false,
    alwaysOnTop: true,
    skipTaskbar: false,
    resizable: false,
    movable: true,
    fullscreenable: false,
    hasShadow: false,
    title: 'OpenDive',
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
    },
  });

  win.setAlwaysOnTop(true, 'floating');
  if (cfg.capture.excludeOverlayFromCapture) {
    win.setContentProtection(true);
  }

  loadRendererPage(win, 'commandbar.html');

  win.on('close', (e) => {
    if (!isQuitting) {
      e.preventDefault();
      win.hide();
    }
  });

  return win;
}

/**
 * Compact centered modal dialog used solely for destructive action confirmations.
 */
function createSafetyWindow(): BrowserWindow {
  const win = new BrowserWindow({
    width: 480,
    height: 290,
    show: false,
    transparent: true,
    frame: false,
    alwaysOnTop: true,
    skipTaskbar: true,
    resizable: false,
    center: true,
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
    },
  });

  win.setAlwaysOnTop(true, 'floating');
  loadRendererPage(win, 'safety.html');
  return win;
}

function openSettingsWindow(): void {
  if (settingsWin && !settingsWin.isDestroyed()) {
    settingsWin.show();
    settingsWin.focus();
    return;
  }

  settingsWin = new BrowserWindow({
    width: 920,
    height: 680,
    minWidth: 760,
    minHeight: 560,
    title: 'OpenDive — Configuración',
    backgroundColor: '#0b1120',
    autoHideMenuBar: true,
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
    },
  });

  loadRendererPage(settingsWin, 'settings.html');

  settingsWin.on('closed', () => {
    settingsWin = null;
  });
}

function toggleCommandBar(forceVisible?: boolean): void {
  if (!commandBarWin || commandBarWin.isDestroyed()) return;
  const shouldShow = forceVisible ?? !commandBarWin.isVisible();
  if (shouldShow) {
    commandBarWin.show();
    commandBarWin.focus();
    commandBarWin.webContents.send(IPC_CHANNELS.COMMAND_BAR_TOGGLE, true);
  } else {
    commandBarWin.hide();
    commandBarWin.webContents.send(IPC_CHANNELS.COMMAND_BAR_TOGGLE, false);
  }
}

function registerShortcuts(): void {
  globalShortcut.unregisterAll();
  const cfg = configStore.get();

  try {
    globalShortcut.register(cfg.hotkey || 'Control+Space', () => {
      toggleCommandBar();
    });
  } catch {
    globalShortcut.register('Control+Space', () => toggleCommandBar());
  }

  try {
    globalShortcut.register('Control+Shift+Space', () => {
      toggleCommandBar(true);
      commandBarWin?.webContents.send(IPC_CHANNELS.COMMAND_BAR_START_VOICE);
    });
  } catch {
    // ignore
  }

  try {
    globalShortcut.register('Control+Shift+Escape', () => {
      agent.stop('Detención de emergencia (Ctrl+Shift+Esc).');
    });
  } catch {
    // ignore
  }
}

function setupTray(): void {
  tray = new Tray(createTrayIcon());
  tray.setToolTip('OpenDive — AI Desktop Agent');

  const rebuildMenu = () => {
    const cfg = configStore.get();
    const menu = Menu.buildFromTemplate([
      {
        label: `Mostrar / Ocultar Barra (${cfg.hotkey})`,
        click: () => toggleCommandBar(),
      },
      {
        label: 'Hablar ahora (Ctrl+Shift+Space)',
        click: () => {
          toggleCommandBar(true);
          commandBarWin?.webContents.send(IPC_CHANNELS.COMMAND_BAR_START_VOICE);
        },
      },
      { type: 'separator' },
      {
        label: `Modo actual: ${cfg.mode === 'act' ? 'Acción directa' : 'Guía (sin clics)'}`,
        click: () => {
          const next: AgentMode = cfg.mode === 'act' ? 'guide' : 'act';
          configStore.update({ mode: next });
          agent.setMode(next);
          rebuildMenu();
        },
      },
      {
        label: 'Detener agente',
        click: () => agent.stop('Detenido desde la bandeja del sistema.'),
      },
      {
        label: 'Limpiar marcas en pantalla',
        click: () => agent.clearAnnotations(),
      },
      { type: 'separator' },
      {
        label: 'Configuración y API Keys…',
        click: () => openSettingsWindow(),
      },
      {
        label: 'Salir de OpenDive',
        click: () => {
          isQuitting = true;
          app.quit();
        },
      },
    ]);
    tray?.setContextMenu(menu);
  };

  rebuildMenu();
  tray.on('click', () => toggleCommandBar(true));
}

async function ensureBridgeReady(): Promise<void> {
  if (!bridgeReadyPromise) {
    bridgeReadyPromise = bridge.start();
  }
  await bridgeReadyPromise;
}

function registerIPC(): void {
  ipcMain.handle(IPC_CHANNELS.AGENT_SUBMIT_TEXT, async (_e, instruction: string) => {
    // Release keyboard focus from CommandBar so Windows returns focus to the target app
    commandBarWin?.blur();
    try {
      await ensureBridgeReady();
    } catch (err) {
      agent.stop(
        `No se pudo iniciar el puente de Windows: ${err instanceof Error ? err.message : String(err)}`,
      );
      return;
    }
    void agent.runInstruction(instruction);
  });

  ipcMain.handle(IPC_CHANNELS.AGENT_SUBMIT_AUDIO, async (_e, payload: AudioSubmitPayload) => {
    const transcript = await transcriber.transcribe(configStore.get(), payload);
    if (transcript) {
      commandBarWin?.blur();
      await ensureBridgeReady();
      void agent.runInstruction(transcript);
    }
    return { transcript };
  });

  ipcMain.handle(IPC_CHANNELS.AGENT_STOP, () => {
    agent.stop('Detenido por el usuario.');
  });

  ipcMain.handle(IPC_CHANNELS.AGENT_SET_MODE, (_e, mode: AgentMode) => {
    configStore.update({ mode });
    agent.setMode(mode);
  });

  ipcMain.handle(IPC_CHANNELS.AGENT_APPROVAL_DECISION, (_e, payload: ApprovalDecisionPayload) => {
    agent.resolveApproval(payload.requestId, payload.approved);
  });

  ipcMain.handle(IPC_CHANNELS.AGENT_DISMISS_ANNOTATION, (_e, id: string) => {
    agent.dismissAnnotation(id);
  });

  ipcMain.handle(IPC_CHANNELS.AGENT_CLEAR_ANNOTATIONS, () => {
    agent.clearAnnotations();
  });

  ipcMain.handle(IPC_CHANNELS.AGENT_GET_STATE, () => agent.getState());

  // Overlay is permanently click-through now; keep IPC listener as safe no-op
  ipcMain.on(IPC_CHANNELS.OVERLAY_SET_INTERACTIVE, () => {
    // no-op: overlayWin is permanently non-interactive by design
  });

  ipcMain.on(IPC_CHANNELS.OVERLAY_HIDE_BAR, () => {
    toggleCommandBar(false);
  });

  ipcMain.handle(IPC_CHANNELS.OPEN_SETTINGS, () => {
    openSettingsWindow();
  });

  ipcMain.handle(IPC_CHANNELS.CONFIG_GET, () => configStore.get());

  ipcMain.handle(IPC_CHANNELS.CONFIG_UPDATE, (_e, partial: Partial<AppConfig>) => {
    const updated = configStore.update(partial);
    const protect = updated.capture.excludeOverlayFromCapture;
    if (overlayWin && !overlayWin.isDestroyed()) overlayWin.setContentProtection(protect);
    if (commandBarWin && !commandBarWin.isDestroyed()) commandBarWin.setContentProtection(protect);
    registerShortcuts();
    agent.setMode(updated.mode);
    broadcastState(agent.getState());
    return updated;
  });

  ipcMain.handle(IPC_CHANNELS.CONFIG_TEST_PROVIDER, async (_e, providerId: ProviderId) => {
    const cfg = configStore.get();
    const profile = cfg.providers[providerId];
    if (!profile) {
      return { ok: false, latencyMs: 0, message: `Unknown provider: ${providerId}` };
    }
    const adapter = createProviderAdapter(profile);
    return adapter.testConnection();
  });
}

const gotSingleInstanceLock = app.requestSingleInstanceLock();
if (!gotSingleInstanceLock) {
  app.quit();
} else {
  app.on('second-instance', () => {
    toggleCommandBar(true);
  });

  app.whenReady().then(() => {
    const configPath = path.join(app.getPath('userData'), 'opendive-config.json');
    configStore = new ConfigStore(configPath, createElectronCipher());

    bridge = process.platform === 'win32' ? new WindowsNativeBridge() : new MockDesktopBridge();
    transcriber = new VoiceTranscriber();
    agent = new SkydiveAgent({
      bridge,
      providerRouter: new ProviderRouter(),
      safetyGuard: new SafetyGuard(),
      getConfig: () => configStore.get(),
      onStateChange: broadcastState,
    });

    registerIPC();

    // Create lightweight windows immediately — NEVER block app launch on bridge compilation!
    overlayWin = createOverlayWindow();
    commandBarWin = createCommandBarWindow();
    safetyWin = createSafetyWindow();
    setupTray();
    registerShortcuts();

    // Warm up the Windows native bridge quietly in the background
    bridgeReadyPromise = bridge.start().catch((err) => {
      bridgeReadyPromise = null;
      console.error('Windows bridge warm-up failed:', err);
    });

    const cfg = configStore.get();
    const hasAnyKey = Object.values(cfg.providers).some(
      (p) => (p.enabled && p.apiKey.trim().length > 0) || (p.id === 'ollama' && p.enabled),
    );
    if (!hasAnyKey) {
      openSettingsWindow();
    }
  });

  app.on('before-quit', () => {
    isQuitting = true;
  });

  app.on('will-quit', async () => {
    globalShortcut.unregisterAll();
    await bridge?.stop();
  });

  app.on('window-all-closed', () => {
    // Keep OpenDive alive quietly in System Tray
  });
}
