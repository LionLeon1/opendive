import type { AppConfig } from '../../shared/types';

export interface TranscribeInput {
  audioBase64: string;
  mimeType: string;
}

/**
 * Multi-provider Speech-to-Text engine supporting:
 * - Groq Whisper (whisper-large-v3-turbo — ultra-low latency ~200ms)
 * - OpenAI Whisper (whisper-1)
 * - Google Gemini Audio (direct inline audio transcription)
 * - Local Whisper HTTP server (whisper.cpp / faster-whisper)
 */
export class VoiceTranscriber {
  private readonly fetchImpl: typeof fetch;

  constructor(fetchImpl: typeof fetch = fetch) {
    this.fetchImpl = fetchImpl;
  }

  async transcribe(config: AppConfig, input: TranscribeInput): Promise<string> {
    const provider = this.resolveSTTProvider(config);
    const bytes = Buffer.from(input.audioBase64, 'base64');
    const ext = input.mimeType.includes('wav')
      ? 'wav'
      : input.mimeType.includes('ogg')
        ? 'ogg'
        : 'webm';

    switch (provider) {
      case 'groq':
        return this.transcribeWhisperEndpoint(
          'https://api.groq.com/openai/v1/audio/transcriptions',
          config.providers.groq.apiKey,
          'whisper-large-v3-turbo',
          bytes,
          input.mimeType,
          ext,
          config.voice.language,
        );
      case 'openai':
        return this.transcribeWhisperEndpoint(
          `${(config.providers.openai.baseUrl || 'https://api.openai.com/v1').replace(/\/+$/, '')}/audio/transcriptions`,
          config.providers.openai.apiKey,
          'whisper-1',
          bytes,
          input.mimeType,
          ext,
          config.voice.language,
        );
      case 'gemini':
        return this.transcribeWithGemini(
          config.providers.gemini.apiKey,
          config.providers.gemini.baseUrl || 'https://generativelanguage.googleapis.com/v1beta',
          input.audioBase64,
          input.mimeType,
          config.voice.language,
        );
      case 'local-whisper':
        return this.transcribeWhisperEndpoint(
          config.voice.localWhisperUrl,
          '',
          'whisper-1',
          bytes,
          input.mimeType,
          ext,
          config.voice.language,
        );
      default:
        throw new Error(
          'No Speech-to-Text provider configured. Add a Groq, OpenAI, or Gemini API key, or configure Local Whisper in Settings.',
        );
    }
  }

  private resolveSTTProvider(config: AppConfig): AppConfig['voice']['sttProvider'] {
    const selected = config.voice.sttProvider;
    if (selected === 'groq' && config.providers.groq.apiKey.trim()) return 'groq';
    if (selected === 'openai' && config.providers.openai.apiKey.trim()) return 'openai';
    if (selected === 'gemini' && config.providers.gemini.apiKey.trim()) return 'gemini';
    if (selected === 'local-whisper' && config.voice.localWhisperUrl.trim()) return 'local-whisper';

    // Smart auto-fallback based on whichever key the user already entered
    if (config.providers.groq.apiKey.trim()) return 'groq';
    if (config.providers.openai.apiKey.trim()) return 'openai';
    if (config.providers.gemini.apiKey.trim()) return 'gemini';
    return 'none';
  }

  private async transcribeWhisperEndpoint(
    url: string,
    apiKey: string,
    model: string,
    bytes: Buffer,
    mimeType: string,
    ext: string,
    language: string,
  ): Promise<string> {
    const form = new FormData();
    const blob = new Blob([new Uint8Array(bytes)], { type: mimeType });
    form.append('file', blob, `command.${ext}`);
    form.append('model', model);
    if (language && language !== 'auto') {
      form.append('language', language);
    }

    const headers: Record<string, string> = {};
    if (apiKey.trim()) {
      headers['Authorization'] = `Bearer ${apiKey.trim()}`;
    }

    const res = await this.fetchImpl(url, {
      method: 'POST',
      headers,
      body: form,
    });

    if (!res.ok) {
      const txt = await res.text().catch(() => '');
      throw new Error(`STT HTTP ${res.status}: ${txt.slice(0, 200)}`);
    }

    const data = (await res.json()) as { text?: string };
    return (data.text || '').trim();
  }

  private async transcribeWithGemini(
    apiKey: string,
    baseUrl: string,
    audioBase64: string,
    mimeType: string,
    language: string,
  ): Promise<string> {
    const key = apiKey.trim();
    const cleanBase = baseUrl.replace(/\/+$/, '');
    const langHint = language && language !== 'auto' ? ` Language hint: ${language}.` : '';
    const body = JSON.stringify({
      contents: [
        {
          role: 'user',
          parts: [
            {
              inline_data: {
                mime_type: mimeType.split(';')[0] || 'audio/webm',
                data: audioBase64,
              },
            },
            {
              text: `Transcribe the spoken desktop command verbatim. Output ONLY the transcript text with no quotes or commentary.${langHint}`,
            },
          ],
        },
      ],
      generationConfig: { temperature: 0, maxOutputTokens: 200 },
    });

    const post = (endpoint: string) =>
      this.fetchImpl(endpoint, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'x-goog-api-key': key,
        },
        body,
      });

    let res = await post(`${cleanBase}/models/gemini-4-hydrogen:generateContent`);
    if (
      (res.status === 401 || res.status === 403) &&
      cleanBase.includes('generativelanguage.googleapis.com') &&
      key.startsWith('AQ.')
    ) {
      res = await post(
        'https://aiplatform.googleapis.com/v1/publishers/google/models/gemini-4-hydrogen:generateContent',
      );
    }

    if (!res.ok) {
      const txt = await res.text().catch(() => '');
      throw new Error(`Gemini STT HTTP ${res.status}: ${txt.slice(0, 200)}`);
    }

    const data = (await res.json()) as {
      candidates?: Array<{ content?: { parts?: Array<{ text?: string }> } }>;
    };
    return (data.candidates?.[0]?.content?.parts?.[0]?.text || '').trim();
  }
}
