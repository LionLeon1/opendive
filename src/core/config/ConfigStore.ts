import fs from 'node:fs';
import path from 'node:path';
import type { AppConfig, ProviderId, ProviderProfile } from '../../shared/types';
import { DEFAULT_PROVIDERS } from '../providers/ProviderRegistry';

export interface SecretCipher {
  encrypt(plain: string): string;
  decrypt(encoded: string): string;
}

const PASS_THROUGH_CIPHER: SecretCipher = {
  encrypt: (p) => p,
  decrypt: (e) => e,
};

export function createDefaultConfig(): AppConfig {
  const providers = {} as Record<ProviderId, ProviderProfile>;
  for (const [k, v] of Object.entries(DEFAULT_PROVIDERS)) {
    providers[k as ProviderId] = { ...v };
  }

  return {
    activeProvider: 'gemini',
    enableFailover: true,
    providers,
    mode: 'act',
    hotkey: 'Control+Space',
    mouseSpeedMs: 110,
    showSomOverlay: false,
    customInstructions: '',
    safety: {
      confirmDestructive: true,
      humanOverrideEnabled: true,
      excludedWindows: [
        '1Password',
        'Bitwarden',
        'KeePass',
        'LastPass',
        'InPrivate',
        'Incognito',
      ],
      maxStepsPerTask: 14,
    },
    capture: {
      maxImageWidth: 1280,
      jpegQuality: 72,
      burnSetOfMarks: true,
      excludeOverlayFromCapture: true,
      maxUiaElements: 75,
    },
    voice: {
      sttProvider: 'groq',
      language: 'es',
      silenceTimeoutMs: 850,
      localWhisperUrl: 'http://127.0.0.1:8178/inference',
    },
  };
}

/**
 * Persistent configuration store with encrypted API key storage via Electron safeStorage.
 */
export class ConfigStore {
  private readonly filePath: string;
  private readonly cipher: SecretCipher;
  private config: AppConfig;

  constructor(filePath: string, cipher: SecretCipher = PASS_THROUGH_CIPHER) {
    this.filePath = filePath;
    this.cipher = cipher;
    this.config = this.load();
  }

  get(): AppConfig {
    return structuredClone(this.config);
  }

  update(partial: Partial<AppConfig>): AppConfig {
    const mergedProviders = { ...this.config.providers };
    if (partial.providers) {
      for (const [id, profile] of Object.entries(partial.providers)) {
        const key = id as ProviderId;
        mergedProviders[key] = {
          ...mergedProviders[key],
          ...profile,
        };
      }
    }

    this.config = {
      ...this.config,
      ...partial,
      providers: mergedProviders,
      safety: { ...this.config.safety, ...(partial.safety ?? {}) },
      capture: { ...this.config.capture, ...(partial.capture ?? {}) },
      voice: { ...this.config.voice, ...(partial.voice ?? {}) },
    };

    this.save();
    return this.get();
  }

  private load(): AppConfig {
    const defaults = createDefaultConfig();
    const retiredModelMap: Record<string, string> = {
      'gemini-2.5-flash': 'gemini-4-hydrogen',
      'gemini-2.5-pro': 'gemini-4-neon',
      'gemini-2.0-flash': 'gemini-3.8-flash',
      'claude-sonnet-4-20250514': 'claude-sonnet-5-6',
      'claude-3-5-haiku-latest': 'claude-haiku-5-5',
      'claude-opus-4-20250514': 'claude-opus-5-6',
      'google/gemini-2.5-flash': 'google/gemini-4-hydrogen',
    };

    try {
      if (!fs.existsSync(this.filePath)) {
        return defaults;
      }
      const raw = JSON.parse(fs.readFileSync(this.filePath, 'utf8')) as Partial<AppConfig>;
      const mergedProviders = { ...defaults.providers };
      if (raw.providers) {
        for (const [id, profile] of Object.entries(raw.providers)) {
          const key = id as ProviderId;
          if (!mergedProviders[key]) continue;
          const decryptedKey = profile.apiKey ? this.cipher.decrypt(profile.apiKey) : '';
          const rawModel = profile.model ?? mergedProviders[key].model;
          const migratedModel = retiredModelMap[rawModel] ?? rawModel;
          mergedProviders[key] = {
            ...mergedProviders[key],
            ...profile,
            model: migratedModel,
            apiKey: decryptedKey,
          };
        }
      }

      return {
        ...defaults,
        ...raw,
        providers: mergedProviders,
        safety: { ...defaults.safety, ...(raw.safety ?? {}) },
        capture: { ...defaults.capture, ...(raw.capture ?? {}) },
        voice: { ...defaults.voice, ...(raw.voice ?? {}) },
      };
    } catch {
      return defaults;
    }
  }

  private save(): void {
    const dir = path.dirname(this.filePath);
    if (!fs.existsSync(dir)) {
      fs.mkdirSync(dir, { recursive: true });
    }

    const toPersist = structuredClone(this.config);
    for (const profile of Object.values(toPersist.providers)) {
      if (profile.apiKey) {
        profile.apiKey = this.cipher.encrypt(profile.apiKey);
      }
    }

    fs.writeFileSync(this.filePath, JSON.stringify(toPersist, null, 2), 'utf8');
  }
}
