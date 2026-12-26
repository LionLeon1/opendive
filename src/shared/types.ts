export type ProviderId =
  | 'openai'
  | 'anthropic'
  | 'gemini'
  | 'openrouter'
  | 'groq'
  | 'ollama'
  | 'custom';

export type STTProviderId = 'groq' | 'openai' | 'gemini' | 'local-whisper' | 'none';

export type AgentMode = 'act' | 'guide';

export type AgentStatus =
  | 'idle'
  | 'listening'
  | 'transcribing'
  | 'observing'
  | 'thinking'
  | 'acting'
  | 'awaiting_approval'
  | 'paused_human_override'
  | 'error';

export interface ProviderProfile {
  id: ProviderId;
  name: string;
  enabled: boolean;
  apiKey: string;
  baseUrl?: string;
  model: string;
  supportsVision: boolean;
  priority: number;
}

export interface Rect {
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface UIElement {
  id: number;
  name: string;
  controlType: string;
  rect: Rect;
  value?: string;
  automationId?: string;
  enabled: boolean;
  focused?: boolean;
}

export interface ActiveWindowInfo {
  title: string;
  processName: string;
  processId: number;
  rect: Rect;
}

export interface ScreenSnapshot {
  /** Base64 encoded JPEG image (optionally annotated with Set-of-Marks badges) */
  imageBase64: string;
  mimeType: 'image/jpeg' | 'image/png';
  /** Logical screen width in pixels (matches OS input coordinate space) */
  screenWidth: number;
  /** Logical screen height in pixels */
  screenHeight: number;
  /** Actual image width sent to the model */
  imageWidth: number;
  /** Actual image height sent to the model */
  imageHeight: number;
  /** Lightweight perceptual hash to detect whether the screen visually changed */
  frameHash: string;
  /** Active foreground window metadata */
  activeWindow: ActiveWindowInfo;
  /** Numbered interactive Windows UI Automation elements (#1..#N) */
  elements: UIElement[];
  timestamp: number;
}

export type AnnotationType = 'pointer' | 'circle' | 'rect' | 'arrow' | 'note' | 'ripple';

export interface OverlayAnnotation {
  id: string;
  type: AnnotationType;
  x: number;
  y: number;
  x2?: number;
  y2?: number;
  width?: number;
  height?: number;
  radius?: number;
  text?: string;
  color: string;
  createdAt: number;
  /** Auto-expire duration in ms (undefined = stays until user closes or CLEAR) */
  ttlMs?: number;
}

export interface AgentCursorState {
  visible: boolean;
  x: number;
  y: number;
  label?: string;
  clicking?: boolean;
}

export interface SafetyApprovalRequest {
  id: string;
  actionSummary: string;
  reason: string;
  riskLevel: 'medium' | 'high';
  rawCommand: string;
  targetDescription?: string;
  createdAt: number;
}

export interface ActionLogEntry {
  id: string;
  timestamp: number;
  kind: 'user' | 'action' | 'say' | 'system' | 'safety' | 'error';
  text: string;
  detail?: string;
  latencyMs?: number;
  source?: 'local-router' | 'ai-stream' | 'system';
}

export interface SafetyConfig {
  /** Require confirmation for destructive actions (delete, send, pay, format, etc.) */
  confirmDestructive: boolean;
  /** Pause immediately when physical mouse/keyboard input is detected */
  humanOverrideEnabled: boolean;
  /** Window titles or process names that OpenDive refuses to capture or act on */
  excludedWindows: string[];
  /** Maximum consecutive AI turns per user instruction */
  maxStepsPerTask: number;
}

export interface CaptureConfig {
  /** Max JPEG width sent to vision models (smaller = faster & cheaper tokens) */
  maxImageWidth: number;
  /** JPEG quality 1-100 */
  jpegQuality: number;
  /** Burn #1..#N Set-of-Marks badges onto the screenshot for vision models */
  burnSetOfMarks: boolean;
  /** Exclude OpenDive's own overlay from screen capture (Windows 10 2004+ / 11) */
  excludeOverlayFromCapture: boolean;
  /** Maximum UIA elements extracted from foreground window */
  maxUiaElements: number;
}

export interface VoiceConfig {
  sttProvider: STTProviderId;
  language: string;
  /** Noise-escape silence duration in ms before auto-ending speech turn */
  silenceTimeoutMs: number;
  /** Local Whisper HTTP endpoint (e.g., http://127.0.0.1:8178/inference) */
  localWhisperUrl: string;
}

export interface AppConfig {
  activeProvider: ProviderId;
  enableFailover: boolean;
  providers: Record<ProviderId, ProviderProfile>;
  mode: AgentMode;
  hotkey: string;
  /** Mouse glide duration in ms (0 = instant, 120 = Skydive fast, 350 = slow/observable) */
  mouseSpeedMs: number;
  showSomOverlay: boolean;
  customInstructions: string;
  safety: SafetyConfig;
  capture: CaptureConfig;
  voice: VoiceConfig;
}

export interface AgentStateSnapshot {
  status: AgentStatus;
  mode: AgentMode;
  activeProvider: ProviderId;
  activeModel: string;
  currentInstruction: string;
  stepCount: number;
  lastLatencyMs?: number;
  cursor: AgentCursorState;
  annotations: OverlayAnnotation[];
  somElements: UIElement[];
  showSomOverlay: boolean;
  pendingApproval: SafetyApprovalRequest | null;
  logs: ActionLogEntry[];
  errorMessage?: string;
}
