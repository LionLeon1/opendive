import type { ProviderId, ProviderProfile } from '../../shared/types';
import {
  parseSSEStream,
  type AIProvider,
  type ConnectionTestResult,
  type StreamOptions,
} from './types';

const DEFAULT_STUDIO_BASE = 'https://generativelanguage.googleapis.com/v1beta';
const VERTEX_EXPRESS_BASE = 'https://aiplatform.googleapis.com/v1/publishers/google';

export const GEMINI_CURATED_MODELS = [
  'gemini-4-hydrogen',
  'gemini-3.8-flash',
  'gemini-3.5-flash-lite',
  'gemini-4-neon',
  'gemini-4-carbon',
  'gemini-helium',
];

/**
 * Native Google Gemini REST SSE streaming adapter.
 * Supports BOTH:
 *  - Google AI Studio keys (`AQ.` and `AIza...`) via `generativelanguage.googleapis.com` + `x-goog-api-key`
 *  - Google Cloud Vertex AI Express Mode keys (`AQ.`) via automatic fallback to `aiplatform.googleapis.com/v1/publishers/google`
 */
export class GeminiProvider implements AIProvider {
  public readonly id: ProviderId = 'gemini';
  public readonly model: string;
  public readonly supportsVision: boolean;
  private readonly apiKey: string;
  private readonly baseUrl: string;
  private readonly fetchImpl: typeof fetch;
  private resolvedSurface: 'studio' | 'vertex-express' | null = null;

  constructor(profile: ProviderProfile, fetchImpl: typeof fetch = fetch) {
    this.model = profile.model;
    this.supportsVision = profile.supportsVision;
    this.apiKey = profile.apiKey.trim();
    this.baseUrl = (profile.baseUrl || DEFAULT_STUDIO_BASE).replace(/\/+$/, '');
    this.fetchImpl = fetchImpl;
  }

  private isDefaultStudioBase(): boolean {
    return this.baseUrl.includes('generativelanguage.googleapis.com');
  }

  private buildPayload(options: StreamOptions): Record<string, unknown> {
    const systemParts: string[] = [];
    const contents: Array<Record<string, unknown>> = [];

    for (const msg of options.messages) {
      if (msg.role === 'system') {
        systemParts.push(msg.text);
        continue;
      }

      const parts: Array<Record<string, unknown>> = [];
      if (msg.role === 'user' && msg.imageBase64 && this.supportsVision) {
        parts.push({
          inline_data: {
            mime_type: msg.imageMimeType ?? 'image/jpeg',
            data: msg.imageBase64,
          },
        });
      }
      parts.push({ text: msg.text });

      contents.push({
        role: msg.role === 'assistant' ? 'model' : 'user',
        parts,
      });
    }

    const payload: Record<string, unknown> = {
      contents,
      generationConfig: {
        temperature: options.temperature ?? 0.1,
        maxOutputTokens: options.maxTokens ?? 700,
      },
    };

    if (systemParts.length > 0) {
      payload.systemInstruction = {
        parts: [{ text: systemParts.join('\n\n') }],
      };
    }

    return payload;
  }

  private async postStream(
    endpointBase: string,
    payload: Record<string, unknown>,
    useQueryKey: boolean,
    signal?: AbortSignal,
  ): Promise<Response> {
    const base = endpointBase.replace(/\/+$/, '');
    const modelPath = encodeURIComponent(this.model.replace(/^models\//, ''));
    const query = useQueryKey
      ? `alt=sse&key=${encodeURIComponent(this.apiKey)}`
      : 'alt=sse';
    const url = `${base}/models/${modelPath}:streamGenerateContent?${query}`;

    const headers: Record<string, string> = {
      'Content-Type': 'application/json',
    };
    if (!useQueryKey) {
      headers['x-goog-api-key'] = this.apiKey;
    }

    return this.fetchImpl(url, {
      method: 'POST',
      headers,
      body: JSON.stringify(payload),
      signal,
    });
  }

  private formatAuthHint(status: number, bodyText: string): string {
    const trimmed = bodyText.slice(0, 260);
    if (status === 401 || status === 403) {
      if (bodyText.includes('ACCESS_TOKEN_TYPE_UNSUPPORTED')) {
        return `[gemini] HTTP ${status} (ACCESS_TOKEN_TYPE_UNSUPPORTED): tu clave AQ. fue rechazada en AI Studio y Vertex Express. En Google Cloud Console → APIs & Services → Credentials → edita tu clave → en restricciones de API selecciona "Generative Language API" (no "Gemini API") o genera una clave nueva en aistudio.google.com/apikey.`;
      }
      return `[gemini] HTTP ${status}: clave rechazada (${trimmed || 'Unauthorized'}). Verifica que esté activa en aistudio.google.com/apikey (o habilitada para Vertex AI Express Mode) y sin espacios extra.`;
    }
    if (status === 404) {
      return `[gemini] HTTP 404: el modelo "${this.model}" no existe en este endpoint. Pulsa "Cargar modelos" o usa "gemini-4-hydrogen".`;
    }
    return `[gemini] HTTP ${status}: ${trimmed}`;
  }

  async *streamCompletion(options: StreamOptions): AsyncGenerator<string, void, unknown> {
    if (!this.apiKey) {
      throw new Error('[gemini] Falta la API Key.');
    }

    const payload = this.buildPayload(options);
    let res: Response;

    if (this.resolvedSurface === 'vertex-express' && this.isDefaultStudioBase()) {
      res = await this.postStream(VERTEX_EXPRESS_BASE, payload, false, options.signal);
    } else {
      // Primary attempt: x-goog-api-key header (Google's official standard for AQ. & AIza keys)
      res = await this.postStream(this.baseUrl, payload, false, options.signal);

      // Automatic Vertex AI Express Mode fallback when an AQ. key returns 401/403 on AI Studio
      if (
        (res.status === 401 || res.status === 403) &&
        this.isDefaultStudioBase() &&
        this.apiKey.startsWith('AQ.')
      ) {
        const vertexHeaderRes = await this.postStream(
          VERTEX_EXPRESS_BASE,
          payload,
          false,
          options.signal,
        );
        if (vertexHeaderRes.ok) {
          this.resolvedSurface = 'vertex-express';
          res = vertexHeaderRes;
        } else {
          // Some Vertex Express edges accept ?key= instead of x-goog-api-key
          const vertexQueryRes = await this.postStream(
            VERTEX_EXPRESS_BASE,
            payload,
            true,
            options.signal,
          );
          if (vertexQueryRes.ok) {
            this.resolvedSurface = 'vertex-express';
            res = vertexQueryRes;
          }
        }
      } else if (res.ok) {
        this.resolvedSurface = 'studio';
      }
    }

    if (!res.ok) {
      const errText = await res.text().catch(() => '');
      throw new Error(this.formatAuthHint(res.status, errText || res.statusText));
    }

    if (!res.body) {
      throw new Error('[gemini] Respuesta vacía del servidor.');
    }

    for await (const data of parseSSEStream(res.body, options.signal)) {
      try {
        const parsed = JSON.parse(data) as {
          candidates?: Array<{ content?: { parts?: Array<{ text?: string }> } }>;
        };
        const parts = parsed.candidates?.[0]?.content?.parts;
        if (parts) {
          for (const part of parts) {
            if (part.text) yield part.text;
          }
        }
      } catch {
        // Skip non-JSON SSE lines
      }
    }
  }

  async listModels(): Promise<string[]> {
    if (!this.apiKey) return [...GEMINI_CURATED_MODELS];
    if (this.resolvedSurface === 'vertex-express' || this.baseUrl.includes('aiplatform.googleapis.com')) {
      return [...GEMINI_CURATED_MODELS];
    }

    try {
      const url = `${this.baseUrl}/models?pageSize=100`;
      const res = await this.fetchImpl(url, {
        headers: { 'x-goog-api-key': this.apiKey },
      });
      if (!res.ok) {
        return [...GEMINI_CURATED_MODELS];
      }
      const data = (await res.json()) as {
        models?: Array<{ name?: string; supportedGenerationMethods?: string[] }>;
      };
      const names = (data.models ?? [])
        .filter((m) => !m.supportedGenerationMethods || m.supportedGenerationMethods.includes('generateContent'))
        .map((m) => (m.name || '').replace(/^models\//, ''))
        .filter((n) => n.startsWith('gemini-') && !n.includes('embedding') && !n.includes('tts') && !n.includes('imagen'));

      return names.length > 0 ? Array.from(new Set(names)) : [...GEMINI_CURATED_MODELS];
    } catch {
      return [...GEMINI_CURATED_MODELS];
    }
  }

  async testConnection(): Promise<ConnectionTestResult> {
    const started = Date.now();
    try {
      let out = '';
      for await (const chunk of this.streamCompletion({
        messages: [{ role: 'user', text: 'Reply with OK only.' }],
        maxTokens: 16,
        temperature: 0,
      })) {
        out += chunk;
        if (out.length >= 2) break;
      }
      const models = await this.listModels();
      const surfaceLabel =
        this.resolvedSurface === 'vertex-express' ? 'Vertex AI Express' : 'Google AI Studio';
      return {
        ok: true,
        latencyMs: Date.now() - started,
        message: `Conectado a ${surfaceLabel} (${this.model})`,
        availableModels: models,
      };
    } catch (err) {
      return {
        ok: false,
        latencyMs: Date.now() - started,
        message: err instanceof Error ? err.message : String(err),
      };
    }
  }
}
