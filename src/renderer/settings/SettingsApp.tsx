import React, { useEffect, useState } from 'react';
import {
  CheckCircle2,
  Cpu,
  KeyRound,
  Mic,
  RefreshCw,
  Save,
  Shield,
  Sliders,
  XCircle,
} from 'lucide-react';
import type { ProviderTestResult } from '../../shared/ipc';
import type { AppConfig, ProviderId, STTProviderId } from '../../shared/types';

type Tab = 'providers' | 'voice' | 'behavior' | 'safety';

const PROVIDER_ORDER: ProviderId[] = [
  'gemini',
  'openai',
  'anthropic',
  'openrouter',
  'groq',
  'ollama',
  'custom',
];

const MODEL_SUGGESTIONS: Record<ProviderId, string[]> = {
  gemini: [
    'gemini-4-hydrogen',
    'gemini-3.8-flash',
    'gemini-3.5-flash-lite',
    'gemini-4-neon',
    'gemini-4-carbon',
    'gemini-helium',
  ],
  openai: [
    'gpt-6.1-terra',
    'gpt-6.1-sol',
    'gpt-6-luna',
    'gpt-5.6-sol',
    'gpt-5',
    'gpt-4.1',
    'gpt-4.1-mini',
    'gpt-4o',
  ],
  anthropic: [
    'claude-sonnet-5-6',
    'claude-haiku-5-5',
    'claude-opus-5-6',
    'claude-fable-5-2',
    'claude-sonnet-4-6',
    'claude-haiku-4-5',
  ],
  openrouter: [
    'google/gemini-4-hydrogen',
    'google/gemini-3.8-flash',
    'anthropic/claude-sonnet-5.6',
    'openai/gpt-6.1-terra',
    'qwen/qwen2.5-vl-72b-instruct',
  ],
  groq: [
    'llama-3.3-70b-versatile',
    'openai/gpt-oss-120b',
    'meta-llama/llama-4-scout-17b-16e-instruct',
  ],
  ollama: ['qwen2.5vl:7b', 'llama3.2-vision:11b', 'gemma3:12b'],
  custom: ['local-model'],
};

export const SettingsApp: React.FC = () => {
  const [tab, setTab] = useState<Tab>('providers');
  const [config, setConfig] = useState<AppConfig | null>(null);
  const [saving, setSaving] = useState(false);
  const [savedNotice, setSavedNotice] = useState(false);
  const [testResults, setTestResults] = useState<Partial<Record<ProviderId, ProviderTestResult>>>({});
  const [testingId, setTestingId] = useState<ProviderId | null>(null);
  const [liveModels, setLiveModels] = useState<Partial<Record<ProviderId, string[]>>>({});
  const [loadingModelsId, setLoadingModelsId] = useState<ProviderId | null>(null);

  useEffect(() => {
    void window.opendive.getConfig().then(setConfig);
  }, []);

  if (!config) {
    return (
      <div style={{ padding: 32, color: '#94a3b8' }}>Cargando configuración de OpenDive…</div>
    );
  }

  const persist = async (next: AppConfig) => {
    setConfig(next);
    setSaving(true);
    try {
      const updated = await window.opendive.updateConfig(next);
      setConfig(updated);
      setSavedNotice(true);
      setTimeout(() => setSavedNotice(false), 1800);
    } finally {
      setSaving(false);
    }
  };

  const updateProvider = (
    id: ProviderId,
    patch: Partial<AppConfig['providers'][ProviderId]>,
  ) => {
    setConfig((prev) =>
      prev
        ? {
            ...prev,
            providers: {
              ...prev.providers,
              [id]: { ...prev.providers[id], ...patch },
            },
          }
        : prev,
    );
  };

  const runTest = async (id: ProviderId) => {
    await persist(config);
    setTestingId(id);
    try {
      const res = await window.opendive.testProvider(id);
      setTestResults((prev) => ({ ...prev, [id]: res }));
      if (res.availableModels && res.availableModels.length > 0) {
        setLiveModels((prev) => ({ ...prev, [id]: res.availableModels }));
      }
    } finally {
      setTestingId(null);
    }
  };

  const loadLiveModels = async (id: ProviderId) => {
    await persist(config);
    setLoadingModelsId(id);
    try {
      const list = await window.opendive.listProviderModels(id);
      if (list.length > 0) {
        setLiveModels((prev) => ({ ...prev, [id]: list }));
      }
    } finally {
      setLoadingModelsId(null);
    }
  };

  return (
    <div className="settings-layout">
      <aside className="settings-sidebar">
        <div className="brand-header">
          <div className="brand-logo">OD</div>
          <div>
            <div style={{ fontWeight: 700, fontSize: 15 }}>OpenDive</div>
            <div style={{ fontSize: 11, color: '#64748b' }}>Open-Source Skydive</div>
          </div>
        </div>

        <button
          className={`nav-btn ${tab === 'providers' ? 'active' : ''}`}
          onClick={() => setTab('providers')}
        >
          <KeyRound size={16} /> Proveedores y API Keys
        </button>
        <button
          className={`nav-btn ${tab === 'voice' ? 'active' : ''}`}
          onClick={() => setTab('voice')}
        >
          <Mic size={16} /> Voz y Micrófono
        </button>
        <button
          className={`nav-btn ${tab === 'behavior' ? 'active' : ''}`}
          onClick={() => setTab('behavior')}
        >
          <Sliders size={16} /> Velocidad y Captura
        </button>
        <button
          className={`nav-btn ${tab === 'safety' ? 'active' : ''}`}
          onClick={() => setTab('safety')}
        >
          <Shield size={16} /> Seguridad y Privacidad
        </button>

        <div style={{ marginTop: 'auto', padding: '10px 6px' }}>
          <button
            className="pill-btn primary"
            style={{ width: '100%' }}
            disabled={saving}
            onClick={() => void persist(config)}
          >
            <Save size={14} />
            <span>{saving ? 'Guardando…' : savedNotice ? '¡Guardado!' : 'Guardar cambios'}</span>
          </button>
        </div>
      </aside>

      <main className="settings-content">
        {tab === 'providers' && (
          <>
            <div>
              <h2 style={{ fontSize: 20, fontWeight: 700 }}>Proveedores de IA (BYOK)</h2>
              <p style={{ color: '#94a3b8', fontSize: 13, marginTop: 4 }}>
                Conecta tu propia API key de cualquier IA. Las claves se cifran localmente con Windows DPAPI (Electron safeStorage).
              </p>
            </div>

            <div className="card">
              <div className="field-grid">
                <div className="field">
                  <label>Proveedor activo principal</label>
                  <select
                    value={config.activeProvider}
                    onChange={(e) =>
                      setConfig({ ...config, activeProvider: e.target.value as ProviderId })
                    }
                  >
                    {PROVIDER_ORDER.map((id) => (
                      <option key={id} value={id}>
                        {config.providers[id].name}
                      </option>
                    ))}
                  </select>
                </div>

                <div className="toggle-row" style={{ alignSelf: 'end' }}>
                  <div>
                    <strong style={{ fontSize: 13 }}>Failover automático</strong>
                    <small>Si un proveedor falla o llega a rate-limit, salta al siguiente habilitado.</small>
                  </div>
                  <input
                    type="checkbox"
                    checked={config.enableFailover}
                    onChange={(e) => setConfig({ ...config, enableFailover: e.target.checked })}
                  />
                </div>
              </div>
            </div>

            {PROVIDER_ORDER.map((id) => {
              const p = config.providers[id];
              const test = testResults[id];
              const needsKey = id !== 'ollama';
              return (
                <div key={id} className="card">
                  <div className="card-title">
                    <span style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                      <Cpu size={16} color="#38bdf8" />
                      {p.name}
                      {config.activeProvider === id && (
                        <span
                          style={{
                            fontSize: 10.5,
                            padding: '2px 7px',
                            borderRadius: 99,
                            background: 'rgba(56,189,248,0.2)',
                            color: '#7dd3fc',
                          }}
                        >
                          Principal
                        </span>
                      )}
                    </span>
                    <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
                      <label style={{ fontSize: 12, color: '#94a3b8', display: 'flex', gap: 6 }}>
                        <input
                          type="checkbox"
                          checked={p.enabled}
                          onChange={(e) => updateProvider(id, { enabled: e.target.checked })}
                        />
                        Habilitado
                      </label>
                      <button
                        className="pill-btn"
                        disabled={loadingModelsId === id}
                        onClick={() => void loadLiveModels(id)}
                        title="Consultar los modelos disponibles directamente en tu cuenta"
                      >
                        <RefreshCw size={12} />
                        <span>{loadingModelsId === id ? 'Cargando…' : 'Cargar modelos'}</span>
                      </button>
                      <button
                        className="pill-btn"
                        disabled={testingId === id}
                        onClick={() => void runTest(id)}
                      >
                        {testingId === id ? 'Probando…' : 'Probar'}
                      </button>
                    </div>
                  </div>

                  <div className="field-grid">
                    {needsKey && (
                      <div className="field">
                        <label>
                          API Key{' '}
                          {id === 'gemini' && (
                            <span style={{ color: '#64748b' }}>
                              (acepta AQ. de AI Studio y Vertex Express)
                            </span>
                          )}
                        </label>
                        <input
                          type="password"
                          placeholder={`Pega tu API key de ${p.name}…`}
                          value={p.apiKey}
                          onChange={(e) => updateProvider(id, { apiKey: e.target.value })}
                        />
                      </div>
                    )}

                    <div className="field">
                      <label>
                        Modelo{' '}
                        {liveModels[id] && (
                          <span style={{ color: '#4ade80' }}>
                            ({liveModels[id]!.length} disponibles en vivo)
                          </span>
                        )}
                      </label>
                      <input
                        list={`models-${id}`}
                        value={p.model}
                        onChange={(e) => updateProvider(id, { model: e.target.value })}
                      />
                      <datalist id={`models-${id}`}>
                        {Array.from(
                          new Set([...(liveModels[id] ?? []), ...MODEL_SUGGESTIONS[id]]),
                        ).map((m) => (
                          <option key={m} value={m} />
                        ))}
                      </datalist>
                    </div>

                    <div className="field">
                      <label>Base URL</label>
                      <input
                        value={p.baseUrl || ''}
                        onChange={(e) => updateProvider(id, { baseUrl: e.target.value })}
                      />
                    </div>

                    <div className="toggle-row" style={{ alignSelf: 'end' }}>
                      <div>
                        <strong style={{ fontSize: 12.5 }}>Soporta Visión (Screenshots)</strong>
                        <small>Si lo desactivas, OpenDive operará usando solo el árbol UIA de Windows.</small>
                      </div>
                      <input
                        type="checkbox"
                        checked={p.supportsVision}
                        onChange={(e) => updateProvider(id, { supportsVision: e.target.checked })}
                      />
                    </div>
                  </div>

                  {test && (
                    <div
                      className={test.ok ? 'badge-ok' : 'badge-err'}
                      style={{ display: 'flex', alignItems: 'center', gap: 6 }}
                    >
                      {test.ok ? <CheckCircle2 size={14} /> : <XCircle size={14} />}
                      <span>
                        {test.message} ({test.latencyMs}ms)
                      </span>
                    </div>
                  )}
                </div>
              );
            })}
          </>
        )}

        {tab === 'voice' && (
          <>
            <div>
              <h2 style={{ fontSize: 20, fontWeight: 700 }}>Voz y Transcripción (STT)</h2>
              <p style={{ color: '#94a3b8', fontSize: 13, marginTop: 4 }}>
                Grabación con detección de voz adaptativa (Noise-Escape) para ignorar ventiladores y cerrar el turno rápido.
              </p>
            </div>

            <div className="card">
              <div className="field-grid">
                <div className="field">
                  <label>Motor de transcripción (STT)</label>
                  <select
                    value={config.voice.sttProvider}
                    onChange={(e) =>
                      setConfig({
                        ...config,
                        voice: { ...config.voice, sttProvider: e.target.value as STTProviderId },
                      })
                    }
                  >
                    <option value="groq">Groq Whisper (whisper-large-v3-turbo — ultrarrápido)</option>
                    <option value="openai">OpenAI Whisper (whisper-1)</option>
                    <option value="gemini">Google Gemini Audio (gemini-4-hydrogen)</option>
                    <option value="local-whisper">Whisper Local (whisper.cpp / faster-whisper)</option>
                    <option value="none">Desactivado (solo texto)</option>
                  </select>
                </div>

                <div className="field">
                  <label>Idioma principal</label>
                  <select
                    value={config.voice.language}
                    onChange={(e) =>
                      setConfig({ ...config, voice: { ...config.voice, language: e.target.value } })
                    }
                  >
                    <option value="es">Español (es)</option>
                    <option value="en">English (en)</option>
                    <option value="auto">Automático</option>
                  </select>
                </div>

                <div className="field">
                  <label>Pausa de silencio para enviar ({config.voice.silenceTimeoutMs} ms)</label>
                  <input
                    type="range"
                    min={450}
                    max={2000}
                    step={50}
                    value={config.voice.silenceTimeoutMs}
                    onChange={(e) =>
                      setConfig({
                        ...config,
                        voice: { ...config.voice, silenceTimeoutMs: Number(e.target.value) },
                      })
                    }
                  />
                </div>

                <div className="field">
                  <label>URL de Whisper local (si usas modo local)</label>
                  <input
                    value={config.voice.localWhisperUrl}
                    onChange={(e) =>
                      setConfig({
                        ...config,
                        voice: { ...config.voice, localWhisperUrl: e.target.value },
                      })
                    }
                  />
                </div>
              </div>
            </div>
          </>
        )}

        {tab === 'behavior' && (
          <>
            <div>
              <h2 style={{ fontSize: 20, fontWeight: 700 }}>Velocidad, Captura y Atajos</h2>
              <p style={{ color: '#94a3b8', fontSize: 13, marginTop: 4 }}>
                Ajusta el balance entre velocidad extrema estilo Skydive y precisión visual.
              </p>
            </div>

            <div className="card">
              <div className="field-grid">
                <div className="field">
                  <label>Atajo global para mostrar/ocultar barra</label>
                  <input
                    value={config.hotkey}
                    onChange={(e) => setConfig({ ...config, hotkey: e.target.value })}
                  />
                </div>

                <div className="field">
                  <label>Velocidad de deslizamiento del cursor ({config.mouseSpeedMs} ms)</label>
                  <input
                    type="range"
                    min={0}
                    max={400}
                    step={10}
                    value={config.mouseSpeedMs}
                    onChange={(e) =>
                      setConfig({ ...config, mouseSpeedMs: Number(e.target.value) })
                    }
                  />
                </div>

                <div className="field">
                  <label>Ancho máx. de imagen enviada a la IA ({config.capture.maxImageWidth}px)</label>
                  <input
                    type="range"
                    min={800}
                    max={1920}
                    step={160}
                    value={config.capture.maxImageWidth}
                    onChange={(e) =>
                      setConfig({
                        ...config,
                        capture: { ...config.capture, maxImageWidth: Number(e.target.value) },
                      })
                    }
                  />
                </div>

                <div className="field">
                  <label>Calidad JPEG ({config.capture.jpegQuality}%)</label>
                  <input
                    type="range"
                    min={45}
                    max={92}
                    step={3}
                    value={config.capture.jpegQuality}
                    onChange={(e) =>
                      setConfig({
                        ...config,
                        capture: { ...config.capture, jpegQuality: Number(e.target.value) },
                      })
                    }
                  />
                </div>
              </div>

              <div className="toggle-row">
                <div>
                  <strong style={{ fontSize: 13 }}>Etiquetas Set-of-Marks (#1, #2…) en la captura</strong>
                  <small>Graba los IDs de Windows UI Automation sobre la imagen enviada a la IA para precisión casi del 100%.</small>
                </div>
                <input
                  type="checkbox"
                  checked={config.capture.burnSetOfMarks}
                  onChange={(e) =>
                    setConfig({
                      ...config,
                      capture: { ...config.capture, burnSetOfMarks: e.target.checked },
                    })
                  }
                />
              </div>

              <div className="toggle-row">
                <div>
                  <strong style={{ fontSize: 13 }}>Excluir overlay de OpenDive de la captura (Windows 10/11)</strong>
                  <small>Usa WDA_EXCLUDEFROMCAPTURE para que la IA vea tus apps limpias sin la barra de OpenDive.</small>
                </div>
                <input
                  type="checkbox"
                  checked={config.capture.excludeOverlayFromCapture}
                  onChange={(e) =>
                    setConfig({
                      ...config,
                      capture: { ...config.capture, excludeOverlayFromCapture: e.target.checked },
                    })
                  }
                />
              </div>

              <div className="toggle-row">
                <div>
                  <strong style={{ fontSize: 13 }}>Mostrar badges #1..#N en pantalla (modo inspección)</strong>
                  <small>Muestra en vivo los elementos detectados por UI Automation sobre tus ventanas.</small>
                </div>
                <input
                  type="checkbox"
                  checked={config.showSomOverlay}
                  onChange={(e) => setConfig({ ...config, showSomOverlay: e.target.checked })}
                />
              </div>

              <div className="field">
                <label>Instrucciones personalizadas (Custom Instructions)</label>
                <textarea
                  rows={3}
                  placeholder="Ej.: Responde siempre en español chileno breve. Usa Edge en lugar de Chrome."
                  value={config.customInstructions}
                  onChange={(e) => setConfig({ ...config, customInstructions: e.target.value })}
                />
              </div>
            </div>
          </>
        )}

        {tab === 'safety' && (
          <>
            <div>
              <h2 style={{ fontSize: 20, fontWeight: 700 }}>Seguridad y Privacidad en Tiempo Real</h2>
              <p style={{ color: '#94a3b8', fontSize: 13, marginTop: 4 }}>
                Guardrails locales independientes del modelo de IA para mantenerte siempre en control.
              </p>
            </div>

            <div className="card">
              <div className="toggle-row">
                <div>
                  <strong style={{ fontSize: 13 }}>Confirmar acciones destructivas o sensibles</strong>
                  <small>Pide tu aprobación antes de eliminar archivos, pagar, enviar mensajes, Alt+F4 o comandos peligrosos.</small>
                </div>
                <input
                  type="checkbox"
                  checked={config.safety.confirmDestructive}
                  onChange={(e) =>
                    setConfig({
                      ...config,
                      safety: { ...config.safety, confirmDestructive: e.target.checked },
                    })
                  }
                />
              </div>

              <div className="toggle-row">
                <div>
                  <strong style={{ fontSize: 13 }}>Prioridad inmediata al mouse físico (Human Override)</strong>
                  <small>Si mueves tu mouse manualmente mientras OpenDive actúa, el agente se pausa al instante.</small>
                </div>
                <input
                  type="checkbox"
                  checked={config.safety.humanOverrideEnabled}
                  onChange={(e) =>
                    setConfig({
                      ...config,
                      safety: { ...config.safety, humanOverrideEnabled: e.target.checked },
                    })
                  }
                />
              </div>

              <div className="field">
                <label>Máximo de pasos por tarea ({config.safety.maxStepsPerTask})</label>
                <input
                  type="number"
                  min={1}
                  max={50}
                  value={config.safety.maxStepsPerTask}
                  onChange={(e) =>
                    setConfig({
                      ...config,
                      safety: {
                        ...config.safety,
                        maxStepsPerTask: Math.max(1, Math.min(50, Number(e.target.value) || 14)),
                      },
                    })
                  }
                />
              </div>

              <div className="field">
                <label>Ventanas / procesos excluidos de captura (una por línea)</label>
                <textarea
                  rows={6}
                  value={config.safety.excludedWindows.join('\n')}
                  onChange={(e) =>
                    setConfig({
                      ...config,
                      safety: {
                        ...config.safety,
                        excludedWindows: e.target.value
                          .split('\n')
                          .map((s) => s.trim())
                          .filter(Boolean),
                      },
                    })
                  }
                />
              </div>
            </div>
          </>
        )}
      </main>
    </div>
  );
};
