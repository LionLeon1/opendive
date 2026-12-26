import React, { useCallback, useEffect, useRef, useState } from 'react';
import type { AgentStateSnapshot } from '../../shared/types';
import { AnnotationLayer } from './AnnotationLayer';
import { CommandBar } from './CommandBar';
import { SafetyModal } from './SafetyModal';

const INITIAL_STATE: AgentStateSnapshot = {
  status: 'idle',
  mode: 'act',
  activeProvider: 'gemini',
  activeModel: 'gemini-2.5-flash',
  currentInstruction: '',
  stepCount: 0,
  cursor: { visible: false, x: 0, y: 0 },
  annotations: [],
  somElements: [],
  showSomOverlay: false,
  pendingApproval: null,
  logs: [],
};

export const OverlayApp: React.FC = () => {
  const [state, setState] = useState<AgentStateSnapshot>(INITIAL_STATE);
  const [barVisible, setBarVisible] = useState(true);
  const [silenceTimeoutMs, setSilenceTimeoutMs] = useState(850);
  const [voiceTriggerCount, setVoiceTriggerCount] = useState(0);
  const lastEscRef = useRef<number>(0);

  useEffect(() => {
    void window.opendive.getAgentState().then(setState);
    void window.opendive.getConfig().then((cfg) => {
      setSilenceTimeoutMs(cfg.voice.silenceTimeoutMs);
    });

    const unsubState = window.opendive.onAgentStateUpdated(setState);
    const unsubToggle = window.opendive.onCommandBarToggle(setBarVisible);
    const unsubVoice = window.opendive.onStartVoice(() => {
      setBarVisible(true);
      setVoiceTriggerCount((c) => c + 1);
    });

    return () => {
      unsubState();
      unsubToggle();
      unsubVoice();
    };
  }, []);

  // Ensure overlay captures mouse events whenever a safety modal is open
  useEffect(() => {
    if (state.pendingApproval) {
      window.opendive.setOverlayInteractive(true);
    }
  }, [state.pendingApproval]);

  // Double-Escape within 900ms emergency halt (just like OpenAI Skydive)
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      const now = Date.now();
      if (now - lastEscRef.current < 900) {
        lastEscRef.current = 0;
        void window.opendive.stopAgent();
      } else {
        lastEscRef.current = now;
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, []);

  const handleHoverInteractive = useCallback(
    (interactive: boolean) => {
      if (state.pendingApproval) {
        window.opendive.setOverlayInteractive(true);
        return;
      }
      window.opendive.setOverlayInteractive(interactive);
    },
    [state.pendingApproval],
  );

  return (
    <div className="overlay-root">
      <AnnotationLayer
        cursor={state.cursor}
        annotations={state.annotations}
        somElements={state.somElements}
        showSomOverlay={state.showSomOverlay}
        onDismiss={(id) => void window.opendive.dismissAnnotation(id)}
        onHoverInteractive={handleHoverInteractive}
      />

      <CommandBar
        state={state}
        visible={barVisible}
        silenceTimeoutMs={silenceTimeoutMs}
        voiceTriggerCount={voiceTriggerCount}
        onHoverInteractive={handleHoverInteractive}
      />

      {state.pendingApproval && (
        <SafetyModal
          request={state.pendingApproval}
          onDecision={(approved) => {
            void window.opendive.resolveApproval({
              requestId: state.pendingApproval!.id,
              approved,
            });
            window.opendive.setOverlayInteractive(false);
          }}
        />
      )}
    </div>
  );
};
