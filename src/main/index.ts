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
let settingsWin: BrowserWindow | null = null;
let tray: Tray | null = null;
let commandBarVisible = true;

let configStore: ConfigStore;
let bridge: DesktopBridge;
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
  // Crisp embedded 16x16 sky-blue diamond PNG/SVG icon (zero external file dependency)
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="32" height="32" viewBox="0 0 32 32">
    <defs><linearGradient id="g" x1="0" y1="0" x2="1" y2="1"><stop offset="0%" stop-color="#38bdf8"/><stop offset="100%" stop-color="#6366f1"/></linearGradient></defs>
    <rect width="32" height="32" rx="8" fill="#0f172a"/>
    <path d="M16 5 L26 16 L16 27 L6 16 Z" fill="url(#g)"/>
    <circle cx="16" cy="16" r="4" fill="#ffffff"/>
  </svg>`;
  return nativeImage.createFromDataURL(`data:image/svg+xml;base64,${Buffer.from(svg).toString('base64')}`);
}

function broadcastState(state: AgentStateSnapshot): void {
  if (overlayWin && !overlayWin.isDestroyed()) {
    overlayWin.webContents.send(IPC_CHANNELS.AGENT_STATE_UPDATED, state);
  }
  if (settingsWin && !settingsWin.isDestroyed()) {
    settingsWin.webContents.send(IPC_CHANNELS.AGENT_STATE_UPDATED, state);
  }
}

function createOverlayWindow(): BrowserWindow {
  const display = screen.getPrimaryDisplay();
  const { x, y, width, height } = display.bounds;
  const cfg = configStore.get();

  const win = new BrowserWindow({
    x,
    y,
    width,
    height,
    transparent: true,
    frame: false,
    alwaysOnTop: true,
    skipTaskbar: true,
    resizable: false,
    movable: false,
    fullscreenable: false,
    hasShadow: false,
    focusable: true,
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
    },
  });

  // Stay above full-screen Windows apps and taskbar
  win.setAlwaysOnTop(true, 'screen-saver');
  win.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true });
  // Start click-through; renderer enables interactive region when hovering bar/modals
  win.setIgnoreMouseEvents(true, { forward: true });

  // Exclude OpenDive overlay from Windows screen capture (WDA_EXCLUDEFROMCAPTURE)
  if (cfg.capture.excludeOverlayFromCapture) {
    win.setContentProtection(true);
  }

  if (isDev && process.env.VITE_DEV_SERVER_URL) {
    void win.loadURL(`${process.env.VITE_DEV_SERVER_URL}/index.html`);
  } else {
    void win.loadFile(path.resolve(__dirname, '../../renderer/index.html'));
  }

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

  if (isDev && process.env.VITE_DEV_SERVER_URL) {
    void settingsWin.loadURL(`${process.env.VITE_DEV_SERVER_URL}/settings.html`);
  } else {
    void settingsWin.loadFile(path.resolve(__dirname, '../../renderer/settings.html'));
  }

  settingsWin.on('closed', () => {
    settingsWin = null;
  });
}

function toggleCommandBar(forceVisible?: boolean): void {
  commandBarVisible = forceVisible ?? !commandBarVisible;
  if (!overlayWin || overlayWin.isDestroyed()) return;
  overlayWin.webContents.send(IPC_CHANNELS.COMMAND_BAR_TOGGLE, commandBarVisible);
  if (commandBarVisible) {
    overlayWin.setIgnoreMouseEvents(false);
    overlayWin.focus();
  } else {
    overlayWin.setIgnoreMouseEvents(true, { forward: true });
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

  // Instant voice shortcut
  try {
    globalShortcut.register('Control+Shift+Space', () => {
      toggleCommandBar(true);
      overlayWin?.webContents.send(IPC_CHANNELS.COMMAND_BAR_START_VOICE);
    });
  } catch {
    // ignore
  }

  // Global emergency stop shortcut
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
          overlayWin?.webContents.send(IPC_CHANNELS.COMMAND_BAR_START_VOICE);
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
        click: () => app.quit(),
      },
    ]);
    tray?.setContextMenu(menu);
  };

  rebuildMenu();
  tray.on('click', () => toggleCommandBar(true));
}

function registerIPC(): void {
  ipcMain.handle(IPC_CHANNELS.AGENT_SUBMIT_TEXT, async (_e, instruction: string) => {
    // Let the overlay go click-through while the agent operates underlying Windows apps
    overlayWin?.setIgnoreMouseEvents(true, { forward: true });
    void agent.runInstruction(instruction);
  });

  ipcMain.handle(IPC_CHANNELS.AGENT_SUBMIT_AUDIO, async (_e, payload: AudioSubmitPayload) => {
    const transcript = await transcriber.transcribe(configStore.get(), payload);
    if (transcript) {
      overlayWin?.setIgnoreMouseEvents(true, { forward: true });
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

  ipcMain.on(IPC_CHANNELS.OVERLAY_SET_INTERACTIVE, (_e, interactive: boolean) => {
    if (!overlayWin || overlayWin.isDestroyed()) return;
    if (interactive) {
      overlayWin.setIgnoreMouseEvents(false);
    } else {
      overlayWin.setIgnoreMouseEvents(true, { forward: true });
    }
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
    if (overlayWin && !overlayWin.isDestroyed()) {
      overlayWin.setContentProtection(updated.capture.excludeOverlayFromCapture);
    }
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

  app.whenReady().then(async () => {
    const configPath = path.join(app.getPath('userData'), 'opendive-config.json');
    configStore = new ConfigStore(configPath, createElectronCipher());

    bridge = process.platform === 'win32' ? new WindowsNativeBridge() : new MockDesktopBridge();
    await bridge.start();

    transcriber = new VoiceTranscriber();
    agent = new SkydiveAgent({
      bridge,
      providerRouter: new ProviderRouter(),
      safetyGuard: new SafetyGuard(),
      getConfig: () => configStore.get(),
      onStateChange: broadcastState,
    });

    registerIPC();
    overlayWin = createOverlayWindow();
    setupTray();
    registerShortcuts();

    // If user hasn't added any API key yet, open Settings automatically on first launch
    const cfg = configStore.get();
    const hasAnyKey = Object.values(cfg.providers).some(
      (p) => (p.enabled && p.apiKey.trim().length > 0) || (p.id === 'ollama' && p.enabled),
    );
    if (!hasAnyKey) {
      openSettingsWindow();
    }
  });

  app.on('will-quit', async () => {
    globalShortcut.unregisterAll();
    await bridge?.stop();
  });

  app.on('window-all-closed', () => {
    // Keep OpenDive running quietly in the Windows System Tray
  });
}
