import React, { useEffect, useRef, useState } from 'react';
import type { AgentStateSnapshot } from '../../shared/types';
import { CommandBar } from './CommandBar';

const INITIAL_STATE: AgentStateSnapshot = {
  status: 'idle',
  mode: 'act',
  activeProvider: 'gemini',
  activeModel: 'gemini-4-hydrogen',
  currentInstruction: '',
  stepCount: 0,
  cursor: { visible: false, x: 0, y: 0 },
  annotations: [],
  somElements: [],
  showSomOverlay: false,
  pendingApproval: null,
  logs: [],
};

export const CommandBarApp: React.FC = () => {
  const [state, setState] = useState<AgentStateSnapshot>(INITIAL_STATE);
  const [silenceTimeoutMs, setSilenceTimeoutMs] = useState(850);
  const [voiceTriggerCount, setVoiceTriggerCount] = useState(0);
  const lastEscRef = useRef<number>(0);

  useEffect(() => {
    void window.opendive.getAgentState().then(setState);
    void window.opendive.getConfig().then((cfg) => {
      setSilenceTimeoutMs(cfg.voice.silenceTimeoutMs);
    });

    const unsubState = window.opendive.onAgentStateUpdated(setState);
    const unsubVoice = window.opendive.onStartVoice(() => {
      setVoiceTriggerCount((c) => c + 1);
    });

    return () => {
      unsubState();
      unsubVoice();
    };
  }, []);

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

  return (
    <div className="commandbar-window-root">
      <CommandBar
        state={state}
        visible={true}
        silenceTimeoutMs={silenceTimeoutMs}
        voiceTriggerCount={voiceTriggerCount}
        onHoverInteractive={() => {}}
      />
    </div>
  );
};
