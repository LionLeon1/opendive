/**
 * Adaptive Voice Activity Detection (VAD) recorder with Noise-Escape.
 * Learns ambient noise floor (e.g., laptop fans) in the first ~250ms so steady
 * background hum never causes the recording to hang open indefinitely.
 */
export interface VoiceRecorderCallbacks {
  onLevel: (level: number) => void;
  onComplete: (audioBase64: string, mimeType: string) => void;
  onError: (message: string) => void;
}

export class VoiceRecorder {
  private stream: MediaStream | null = null;
  private audioCtx: AudioContext | null = null;
  private mediaRecorder: MediaRecorder | null = null;
  private chunks: Blob[] = [];
  private rafId = 0;
  private active = false;

  async start(silenceTimeoutMs: number, callbacks: VoiceRecorderCallbacks): Promise<void> {
    if (this.active) return;
    this.active = true;
    this.chunks = [];

    try {
      this.stream = await navigator.mediaDevices.getUserMedia({
        audio: {
          echoCancellation: true,
          noiseSuppression: true,
          autoGainControl: true,
        },
      });

      const mimeType = MediaRecorder.isTypeSupported('audio/webm;codecs=opus')
        ? 'audio/webm;codecs=opus'
        : 'audio/webm';

      this.mediaRecorder = new MediaRecorder(this.stream, { mimeType });
      this.mediaRecorder.ondataavailable = (evt) => {
        if (evt.data.size > 0) this.chunks.push(evt.data);
      };
      this.mediaRecorder.onstop = async () => {
        const blob = new Blob(this.chunks, { type: mimeType });
        this.cleanupTracks();
        if (blob.size < 400) return;
        const base64 = await this.blobToBase64(blob);
        callbacks.onComplete(base64, mimeType);
      };

      this.audioCtx = new AudioContext();
      const source = this.audioCtx.createMediaStreamSource(this.stream);
      const analyser = this.audioCtx.createAnalyser();
      analyser.fftSize = 1024;
      source.connect(analyser);

      const samples = new Float32Array(analyser.fftSize);
      const startedAt = performance.now();
      let noiseFloor = 0.012;
      let floorSamples = 0;
      let speechDetected = false;
      let lastSpeechTime = startedAt;
      const maxDurationMs = 25_000;

      const tick = () => {
        if (!this.active) return;
        analyser.getFloatTimeDomainData(samples);
        let sumSq = 0;
        for (let i = 0; i < samples.length; i++) {
          sumSq += samples[i] * samples[i];
        }
        const rms = Math.sqrt(sumSq / samples.length);
        const now = performance.now();

        // Calibrate ambient noise floor during first 250ms
        if (now - startedAt < 250) {
          floorSamples++;
          noiseFloor = ((noiseFloor * (floorSamples - 1)) + rms) / floorSamples;
        } else {
          // Noise-escape: slowly adapt floor downward or when steady low hum persists
          const speechThreshold = Math.max(0.018, noiseFloor * 2.4);
          if (rms > speechThreshold) {
            speechDetected = true;
            lastSpeechTime = now;
          } else {
            noiseFloor = noiseFloor * 0.98 + rms * 0.02;
          }

          if (speechDetected && now - lastSpeechTime >= silenceTimeoutMs) {
            this.stop();
            return;
          }
          if (!speechDetected && now - startedAt >= 6000) {
            this.cancel();
            return;
          }
        }

        if (now - startedAt >= maxDurationMs) {
          this.stop();
          return;
        }

        callbacks.onLevel(Math.min(1, rms * 10));
        this.rafId = requestAnimationFrame(tick);
      };

      this.mediaRecorder.start(150);
      this.rafId = requestAnimationFrame(tick);
    } catch (err) {
      this.active = false;
      this.cleanupTracks();
      callbacks.onError(
        err instanceof Error ? err.message : 'No se pudo acceder al micrófono.',
      );
    }
  }

  stop(): void {
    if (!this.active) return;
    this.active = false;
    cancelAnimationFrame(this.rafId);
    if (this.mediaRecorder && this.mediaRecorder.state !== 'inactive') {
      this.mediaRecorder.stop();
    } else {
      this.cleanupTracks();
    }
  }

  cancel(): void {
    this.active = false;
    cancelAnimationFrame(this.rafId);
    if (this.mediaRecorder) {
      this.mediaRecorder.onstop = null;
      if (this.mediaRecorder.state !== 'inactive') {
        this.mediaRecorder.stop();
      }
    }
    this.chunks = [];
    this.cleanupTracks();
  }

  private cleanupTracks(): void {
    this.stream?.getTracks().forEach((t) => t.stop());
    this.stream = null;
    void this.audioCtx?.close();
    this.audioCtx = null;
    this.mediaRecorder = null;
  }

  private blobToBase64(blob: Blob): Promise<string> {
    return new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onloadend = () => {
        const result = String(reader.result || '');
        const comma = result.indexOf(',');
        resolve(comma >= 0 ? result.slice(comma + 1) : result);
      };
      reader.onerror = () => reject(new Error('Failed to encode audio'));
      reader.readAsDataURL(blob);
    });
  }
}
