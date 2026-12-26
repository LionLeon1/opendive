import { contextBridge, ipcRenderer } from 'electron';
import type {
  ApprovalDecisionPayload,
  AudioSubmitPayload,
  OpenDiveAPI,
  ProviderTestResult,
} from '../shared/ipc';
import type { AgentMode, AgentStateSnapshot, AppConfig, ProviderId } from '../shared/types';

/**
 * IMPORTANT: Electron 20+ runs preload scripts in a sandbox by default (`sandbox: true`).
 * Sandboxed preloads may ONLY `require('electron')` — relative runtime imports fail and
 * prevent `window.opendive` from being exposed. Therefore channel literals are inlined here
 * and verified against `src/shared/ipc.ts` by `tests/PreloadSandbox.test.ts`.
 */
const CHANNELS = {
  AGENT_SUBMIT_TEXT: 'agent:submit-text',
  AGENT_SUBMIT_AUDIO: 'agent:submit-audio',
  AGENT_STOP: 'agent:stop',
  AGENT_SET_MODE: 'agent:set-mode',
  AGENT_APPROVAL_DECISION: 'agent:approval-decision',
  AGENT_DISMISS_ANNOTATION: 'agent:dismiss-annotation',
  AGENT_CLEAR_ANNOTATIONS: 'agent:clear-annotations',
  AGENT_GET_STATE: 'agent:get-state',
  OVERLAY_SET_INTERACTIVE: 'overlay:set-interactive',
  OVERLAY_HIDE_BAR: 'overlay:hide-bar',
  OPEN_SETTINGS: 'window:open-settings',
  CONFIG_GET: 'config:get',
  CONFIG_UPDATE: 'config:update',
  CONFIG_TEST_PROVIDER: 'config:test-provider',
  CONFIG_LIST_MODELS: 'config:list-models',
  AGENT_STATE_UPDATED: 'agent:state-updated',
  COMMAND_BAR_TOGGLE: 'command-bar:toggle',
  COMMAND_BAR_START_VOICE: 'command-bar:start-voice',
} as const;

const api: OpenDiveAPI = {
  submitText: (instruction: string) => ipcRenderer.invoke(CHANNELS.AGENT_SUBMIT_TEXT, instruction),
  submitAudio: (payload: AudioSubmitPayload) => ipcRenderer.invoke(CHANNELS.AGENT_SUBMIT_AUDIO, payload),
  stopAgent: () => ipcRenderer.invoke(CHANNELS.AGENT_STOP),
  setMode: (mode: AgentMode) => ipcRenderer.invoke(CHANNELS.AGENT_SET_MODE, mode),
  resolveApproval: (payload: ApprovalDecisionPayload) =>
    ipcRenderer.invoke(CHANNELS.AGENT_APPROVAL_DECISION, payload),
  dismissAnnotation: (id: string) => ipcRenderer.invoke(CHANNELS.AGENT_DISMISS_ANNOTATION, id),
  clearAnnotations: () => ipcRenderer.invoke(CHANNELS.AGENT_CLEAR_ANNOTATIONS),
  getAgentState: () => ipcRenderer.invoke(CHANNELS.AGENT_GET_STATE),

  setOverlayInteractive: (interactive: boolean) => {
    ipcRenderer.send(CHANNELS.OVERLAY_SET_INTERACTIVE, interactive);
  },
  hideCommandBar: () => {
    ipcRenderer.send(CHANNELS.OVERLAY_HIDE_BAR);
  },
  openSettings: () => ipcRenderer.invoke(CHANNELS.OPEN_SETTINGS),

  getConfig: () => ipcRenderer.invoke(CHANNELS.CONFIG_GET),
  updateConfig: (partial: Partial<AppConfig>) => ipcRenderer.invoke(CHANNELS.CONFIG_UPDATE, partial),
  testProvider: (providerId: ProviderId): Promise<ProviderTestResult> =>
    ipcRenderer.invoke(CHANNELS.CONFIG_TEST_PROVIDER, providerId),
  listProviderModels: (providerId: ProviderId): Promise<string[]> =>
    ipcRenderer.invoke(CHANNELS.CONFIG_LIST_MODELS, providerId),

  onAgentStateUpdated: (callback: (state: AgentStateSnapshot) => void) => {
    const handler = (_event: Electron.IpcRendererEvent, state: AgentStateSnapshot) => callback(state);
    ipcRenderer.on(CHANNELS.AGENT_STATE_UPDATED, handler);
    return () => ipcRenderer.removeListener(CHANNELS.AGENT_STATE_UPDATED, handler);
  },

  onCommandBarToggle: (callback: (visible: boolean) => void) => {
    const handler = (_event: Electron.IpcRendererEvent, visible: boolean) => callback(visible);
    ipcRenderer.on(CHANNELS.COMMAND_BAR_TOGGLE, handler);
    return () => ipcRenderer.removeListener(CHANNELS.COMMAND_BAR_TOGGLE, handler);
  },

  onStartVoice: (callback: () => void) => {
    const handler = () => callback();
    ipcRenderer.on(CHANNELS.COMMAND_BAR_START_VOICE, handler);
    return () => ipcRenderer.removeListener(CHANNELS.COMMAND_BAR_START_VOICE, handler);
  },
};

contextBridge.exposeInMainWorld('opendive', api);
