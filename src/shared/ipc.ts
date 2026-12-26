import type {
  AgentMode,
  AgentStateSnapshot,
  AppConfig,
  ProviderId,
} from './types';

export const IPC_CHANNELS = {
  // Renderer -> Main commands
  AGENT_SUBMIT_TEXT: 'agent:submit-text',
  AGENT_SUBMIT_AUDIO: 'agent:submit-audio',
  AGENT_STOP: 'agent:stop',
  AGENT_SET_MODE: 'agent:set-mode',
  AGENT_APPROVAL_DECISION: 'agent:approval-decision',
  AGENT_DISMISS_ANNOTATION: 'agent:dismiss-annotation',
  AGENT_CLEAR_ANNOTATIONS: 'agent:clear-annotations',
  AGENT_GET_STATE: 'agent:get-state',

  // Overlay interaction
  OVERLAY_SET_INTERACTIVE: 'overlay:set-interactive',
  OVERLAY_HIDE_BAR: 'overlay:hide-bar',
  OPEN_SETTINGS: 'window:open-settings',

  // Config & providers
  CONFIG_GET: 'config:get',
  CONFIG_UPDATE: 'config:update',
  CONFIG_TEST_PROVIDER: 'config:test-provider',
  CONFIG_LIST_MODELS: 'config:list-models',

  // Main -> Renderer push events
  AGENT_STATE_UPDATED: 'agent:state-updated',
  COMMAND_BAR_TOGGLE: 'command-bar:toggle',
  COMMAND_BAR_START_VOICE: 'command-bar:start-voice',
} as const;

export interface AudioSubmitPayload {
  audioBase64: string;
  mimeType: string;
}

export interface ApprovalDecisionPayload {
  requestId: string;
  approved: boolean;
}

export interface ProviderTestResult {
  ok: boolean;
  latencyMs: number;
  message: string;
  availableModels?: string[];
}

export interface OpenDiveAPI {
  submitText(instruction: string): Promise<void>;
  submitAudio(payload: AudioSubmitPayload): Promise<{ transcript: string }>;
  stopAgent(): Promise<void>;
  setMode(mode: AgentMode): Promise<void>;
  resolveApproval(payload: ApprovalDecisionPayload): Promise<void>;
  dismissAnnotation(id: string): Promise<void>;
  clearAnnotations(): Promise<void>;
  getAgentState(): Promise<AgentStateSnapshot>;

  setOverlayInteractive(interactive: boolean): void;
  hideCommandBar(): void;
  openSettings(): Promise<void>;

  getConfig(): Promise<AppConfig>;
  updateConfig(partial: Partial<AppConfig>): Promise<AppConfig>;
  testProvider(providerId: ProviderId): Promise<ProviderTestResult>;
  listProviderModels(providerId: ProviderId): Promise<string[]>;

  onAgentStateUpdated(callback: (state: AgentStateSnapshot) => void): () => void;
  onCommandBarToggle(callback: (visible: boolean) => void): () => void;
  onStartVoice(callback: () => void): () => void;
}
