import { contextBridge, ipcRenderer } from 'electron';
import {
  IPC_CHANNELS,
  type ApprovalDecisionPayload,
  type AudioSubmitPayload,
  type OpenDiveAPI,
  type ProviderTestResult,
} from '../shared/ipc';
import type { AgentMode, AgentStateSnapshot, AppConfig, ProviderId } from '../shared/types';

const api: OpenDiveAPI = {
  submitText: (instruction: string) => ipcRenderer.invoke(IPC_CHANNELS.AGENT_SUBMIT_TEXT, instruction),
  submitAudio: (payload: AudioSubmitPayload) => ipcRenderer.invoke(IPC_CHANNELS.AGENT_SUBMIT_AUDIO, payload),
  stopAgent: () => ipcRenderer.invoke(IPC_CHANNELS.AGENT_STOP),
  setMode: (mode: AgentMode) => ipcRenderer.invoke(IPC_CHANNELS.AGENT_SET_MODE, mode),
  resolveApproval: (payload: ApprovalDecisionPayload) =>
    ipcRenderer.invoke(IPC_CHANNELS.AGENT_APPROVAL_DECISION, payload),
  dismissAnnotation: (id: string) => ipcRenderer.invoke(IPC_CHANNELS.AGENT_DISMISS_ANNOTATION, id),
  clearAnnotations: () => ipcRenderer.invoke(IPC_CHANNELS.AGENT_CLEAR_ANNOTATIONS),
  getAgentState: () => ipcRenderer.invoke(IPC_CHANNELS.AGENT_GET_STATE),

  setOverlayInteractive: (interactive: boolean) => {
    ipcRenderer.send(IPC_CHANNELS.OVERLAY_SET_INTERACTIVE, interactive);
  },
  hideCommandBar: () => {
    ipcRenderer.send(IPC_CHANNELS.OVERLAY_HIDE_BAR);
  },
  openSettings: () => ipcRenderer.invoke(IPC_CHANNELS.OPEN_SETTINGS),

  getConfig: () => ipcRenderer.invoke(IPC_CHANNELS.CONFIG_GET),
  updateConfig: (partial: Partial<AppConfig>) => ipcRenderer.invoke(IPC_CHANNELS.CONFIG_UPDATE, partial),
  testProvider: (providerId: ProviderId): Promise<ProviderTestResult> =>
    ipcRenderer.invoke(IPC_CHANNELS.CONFIG_TEST_PROVIDER, providerId),

  onAgentStateUpdated: (callback: (state: AgentStateSnapshot) => void) => {
    const handler = (_event: Electron.IpcRendererEvent, state: AgentStateSnapshot) => callback(state);
    ipcRenderer.on(IPC_CHANNELS.AGENT_STATE_UPDATED, handler);
    return () => ipcRenderer.removeListener(IPC_CHANNELS.AGENT_STATE_UPDATED, handler);
  },

  onCommandBarToggle: (callback: (visible: boolean) => void) => {
    const handler = (_event: Electron.IpcRendererEvent, visible: boolean) => callback(visible);
    ipcRenderer.on(IPC_CHANNELS.COMMAND_BAR_TOGGLE, handler);
    return () => ipcRenderer.removeListener(IPC_CHANNELS.COMMAND_BAR_TOGGLE, handler);
  },

  onStartVoice: (callback: () => void) => {
    const handler = () => callback();
    ipcRenderer.on(IPC_CHANNELS.COMMAND_BAR_START_VOICE, handler);
    return () => ipcRenderer.removeListener(IPC_CHANNELS.COMMAND_BAR_START_VOICE, handler);
  },
};

contextBridge.exposeInMainWorld('opendive', api);
