import type { ProviderId, ProviderProfile } from '../../shared/types';
import {
  parseSSEStream,
  type AIProvider,
  type ConnectionTestResult,
  type StreamOptions,
} from './types';

/**
 * Native Google Gemini REST SSE streaming adapter (Gemini 2.5 Flash / Pro / 2.0 Flash).
 */
export class GeminiProvider implements AIProvider {
  public readonly id: ProviderId = 'gemini';
  public readonly model: string;
  public readonly supportsVision: boolean;
  private readonly apiKey: string;
  private readonly baseUrl: string;
  private readonly fetchImpl: typeof fetch;

  constructor(profile: ProviderProfile, fetchImpl: typeof fetch = fetch) {
    this.model = profile.model;
    this.supportsVision = profile.supportsVision;
    this.apiKey = profile.apiKey.trim();
    this.baseUrl = (
      profile.baseUrl || 'https://generativelanguage.googleapis.com/v1beta'
    ).replace(/\/+$/, '');
    this.fetchImpl = fetchImpl;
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

  async *streamCompletion(options: StreamOptions): AsyncGenerator<string, void, unknown> {
    if (!this.apiKey) {
      throw new Error('[gemini] Missing API key');
    }

    const url = `${this.baseUrl}/models/${encodeURIComponent(this.model)}:streamGenerateContent?alt=sse&key=${encodeURIComponent(this.apiKey)}`;

    const res = await this.fetchImpl(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(this.buildPayload(options)),
      signal: options.signal,
    });

    if (!res.ok) {
      const errText = await res.text().catch(() => '');
      throw new Error(`[gemini] HTTP ${res.status}: ${errText.slice(0, 300) || res.statusText}`);
    }

    if (!res.body) {
      throw new Error('[gemini] Empty response body');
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

  async testConnection(): Promise<ConnectionTestResult> {
    const started = Date.now();
    try {
      let out = '';
      for await (const chunk of this.streamCompletion({
        messages: [{ role: 'user', text: 'Reply with OK only.' }],
        maxTokens: 8,
        temperature: 0,
      })) {
        out += chunk;
        if (out.length >= 2) break;
      }
      return {
        ok: true,
        latencyMs: Date.now() - started,
        message: `Connected to Google Gemini (${this.model})`,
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
