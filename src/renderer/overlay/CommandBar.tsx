import React, { useEffect, useRef, useState } from 'react';
import {
  Compass,
  Eraser,
  GripHorizontal,
  Mic,
  MicOff,
  Send,
  Settings,
  Square,
  X,
  Zap,
} from 'lucide-react';
import type { AgentStateSnapshot } from '../../shared/types';
import { VoiceRecorder } from '../audio/VoiceRecorder';

interface CommandBarProps {
  state: AgentStateSnapshot;
  visible: boolean;
  silenceTimeoutMs: number;
  voiceTriggerCount: number;
  onHoverInteractive: (interactive: boolean) => void;
}

const STATUS_LABELS: Record<AgentStateSnapshot['status'], string> = {
  idle: 'Listo',
  listening: 'Escuchando…',
  transcribing: 'Transcribiendo…',
  observing: 'Observando pantalla…',
  thinking: 'Planificando…',
  acting: 'Actuando…',
  awaiting_approval: 'Esperando confirmación',
  paused_human_override: 'Pausado (control manual)',
  error: 'Error',
};

export const CommandBar: React.FC<CommandBarProps> = ({
  state,
  visible,
  silenceTimeoutMs,
  voiceTriggerCount,
  onHoverInteractive,
}) => {
  const [input, setInput] = useState('');
  const [listening, setListening] = useState(false);
  const [transcribing, setTranscribing] = useState(false);
  const [audioLevel, setAudioLevel] = useState(0);
  const [voiceError, setVoiceError] = useState<string | null>(null);
  const [history, setHistory] = useState<string[]>([]);
  const [historyIdx, setHistoryIdx] = useState(-1);

  const inputRef = useRef<HTMLInputElement>(null);
  const recorderRef = useRef<VoiceRecorder | null>(null);
  const feedRef = useRef<HTMLDivElement>(null);

  const isBusy =
    state.status === 'observing' ||
    state.status === 'thinking' ||
    state.status === 'acting' ||
    state.status === 'awaiting_approval';

  useEffect(() => {
    if (visible) {
      setTimeout(() => inputRef.current?.focus(), 40);
    }
  }, [visible]);

  useEffect(() => {
    if (feedRef.current) {
      feedRef.current.scrollTop = feedRef.current.scrollHeight;
    }
  }, [state.logs.length]);

  const toggleVoice = async () => {
    setVoiceError(null);
    if (listening) {
      recorderRef.current?.stop();
      setListening(false);
      setAudioLevel(0);
      return;
    }

    const recorder = new VoiceRecorder();
    recorderRef.current = recorder;
    setListening(true);
    await recorder.start(silenceTimeoutMs, {
      onLevel: (lvl) => setAudioLevel(lvl),
      onError: (msg) => {
        setListening(false);
        setAudioLevel(0);
        setVoiceError(msg);
      },
      onComplete: async (audioBase64, mimeType) => {
        setListening(false);
        setAudioLevel(0);
        setTranscribing(true);
        try {
          const res = await window.opendive.submitAudio({ audioBase64, mimeType });
          if (res.transcript) {
            setHistory((h) => [res.transcript, ...h.slice(0, 29)]);
          }
        } catch (err) {
          setVoiceError(err instanceof Error ? err.message : String(err));
        } finally {
          setTranscribing(false);
        }
      },
    });
  };

  useEffect(() => {
    if (voiceTriggerCount > 0) {
      void toggleVoice();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [voiceTriggerCount]);

  const handleSubmit = async (e?: React.FormEvent) => {
    e?.preventDefault();
    const text = input.trim();
    if (!text) return;
    setInput('');
    setVoiceError(null);
    setHistory((h) => [text, ...h.slice(0, 29)]);
    setHistoryIdx(-1);
    await window.opendive.submitText(text);
  };

  const handleKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'ArrowUp' && history.length > 0) {
      e.preventDefault();
      const next = Math.min(history.length - 1, historyIdx + 1);
      setHistoryIdx(next);
      setInput(history[next]);
    } else if (e.key === 'ArrowDown') {
      e.preventDefault();
      if (historyIdx <= 0) {
        setHistoryIdx(-1);
        setInput('');
      } else {
        const next = historyIdx - 1;
        setHistoryIdx(next);
        setInput(history[next]);
      }
    }
  };

  if (!visible) return null;

  const recentLogs = state.logs.slice(-6);
  const displayStatus = listening
    ? 'Escuchando…'
    : transcribing
      ? 'Transcribiendo…'
      : STATUS_LABELS[state.status];

  return (
    <div
      className="command-dock interactive-zone"
      onMouseEnter={() => onHoverInteractive(true)}
      onMouseLeave={() => onHoverInteractive(false)}
    >
      {/* Live streaming action & response ticker */}
      {recentLogs.length > 0 && (
        <div className="live-feed" ref={feedRef}>
          {recentLogs.map((entry) => (
            <div key={entry.id} className="feed-item">
              <span className={`feed-badge ${entry.kind}`}>
                {entry.kind === 'user'
                  ? 'Tú'
                  : entry.kind === 'say'
                    ? 'OpenDive'
                    : entry.kind === 'action'
                      ? 'Acción'
                      : entry.kind === 'safety'
                        ? 'Seguridad'
                        : entry.kind === 'error'
                          ? 'Error'
                          : 'Info'}
              </span>
              <span style={{ color: entry.kind === 'error' ? '#fca5a5' : '#e2e8f0' }}>
                {entry.text}
              </span>
            </div>
          ))}
        </div>
      )}

      {/* Main glassmorphism floating pill */}
      <form
        className={`command-pill ${state.mode === 'guide' ? 'guide-mode' : ''}`}
        onSubmit={handleSubmit}
      >
        <div className="command-row">
          <button
            type="button"
            className={`pill-btn ${listening ? 'listening' : ''}`}
            onClick={() => void toggleVoice()}
            title="Hablar (Ctrl+Shift+Space)"
          >
            {listening ? <MicOff size={15} /> : <Mic size={15} />}
          </button>

          {listening ? (
            <div className="waveform" style={{ flex: 1 }}>
              {Array.from({ length: 18 }).map((_, idx) => {
                const wave = Math.max(
                  4,
                  Math.min(22, Math.round(5 + audioLevel * 18 * (0.5 + 0.5 * Math.sin(idx * 0.9 + audioLevel * 8)))),
                );
                return <span key={idx} className="waveform-bar" style={{ height: wave }} />;
              })}
              <span style={{ marginLeft: 10, fontSize: 13, color: '#94a3b8' }}>
                Habla ahora… (se detiene al pausar)
              </span>
            </div>
          ) : (
            <input
              ref={inputRef}
              className="command-input"
              value={input}
              onChange={(e) => setInput(e.target.value)}
              onKeyDown={handleKeyDown}
              placeholder={
                isBusy
                  ? 'Escribe para redirigir al agente en tiempo real…'
                  : state.mode === 'guide'
                    ? 'Modo Guía: pregúntame dónde hacer clic o pídeme que señale algo…'
                    : 'Dile a OpenDive qué hacer en Windows… (Enter para enviar)'
              }
            />
          )}

          <button
            type="button"
            className={`pill-btn ${state.mode === 'guide' ? 'mode-guide' : ''}`}
            onClick={() => void window.opendive.setMode(state.mode === 'act' ? 'guide' : 'act')}
            title="Cambiar entre Acción directa y Modo Guía (solo overlay)"
          >
            {state.mode === 'act' ? <Zap size={14} /> : <Compass size={14} />}
            <span>{state.mode === 'act' ? 'Actuar' : 'Guía'}</span>
          </button>

          {state.annotations.length > 0 && (
            <button
              type="button"
              className="pill-btn"
              onClick={() => void window.opendive.clearAnnotations()}
              title="Limpiar anotaciones en pantalla"
            >
              <Eraser size={14} />
            </button>
          )}

          {isBusy ? (
            <button
              type="button"
              className="pill-btn danger"
              onClick={() => void window.opendive.stopAgent()}
              title="Detener inmediatamente (Doble Esc)"
            >
              <Square size={13} fill="currentColor" />
              <span>Parar</span>
            </button>
          ) : (
            <button type="submit" className="pill-btn primary" title="Enviar instrucción">
              <Send size={14} />
            </button>
          )}

          <button
            type="button"
            className="pill-btn"
            onClick={() => void window.opendive.openSettings()}
            title="Configuración y API Keys"
          >
            <Settings size={14} />
          </button>

          <button
            type="button"
            className="pill-btn"
            onClick={() => window.opendive.hideCommandBar()}
            title="Ocultar barra (Ctrl+Space para volver a abrir)"
          >
            <X size={14} />
          </button>
        </div>

        <div className="command-meta drag-handle">
          <span className="status-chip">
            <GripHorizontal size={13} color="#64748b" />
            <span
              className={`status-dot ${
                state.status === 'error' ? 'error' : isBusy || listening ? 'busy' : ''
              }`}
            />
            <span>{voiceError || displayStatus}</span>
            {state.lastLatencyMs !== undefined && (
              <span style={{ color: '#64748b' }}>· {state.lastLatencyMs}ms</span>
            )}
          </span>
          <span>
            {state.activeProvider} / {state.activeModel || 'sin modelo'} · Doble Esc para parar
          </span>
        </div>
      </form>
    </div>
  );
};
