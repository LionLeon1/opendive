import React, { useEffect, useState } from 'react';
import type { AgentStateSnapshot } from '../../shared/types';
import { AnnotationLayer } from './AnnotationLayer';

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

/**
 * Pure passive visual overlay canvas (100% click-through & non-focusable).
 */
export const OverlayApp: React.FC = () => {
  const [state, setState] = useState<AgentStateSnapshot>(INITIAL_STATE);

  useEffect(() => {
    void window.opendive.getAgentState().then(setState);
    return window.opendive.onAgentStateUpdated(setState);
  }, []);

  return (
    <div className="overlay-root">
      <AnnotationLayer
        cursor={state.cursor}
        annotations={state.annotations}
        somElements={state.somElements}
        showSomOverlay={state.showSomOverlay}
        onDismiss={(id) => void window.opendive.dismissAnnotation(id)}
        onHoverInteractive={() => {}}
      />
    </div>
  );
};
