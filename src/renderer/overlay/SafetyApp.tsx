import React, { useEffect, useState } from 'react';
import type { AgentStateSnapshot } from '../../shared/types';
import { SafetyModal } from './SafetyModal';

export const SafetyApp: React.FC = () => {
  const [state, setState] = useState<AgentStateSnapshot | null>(null);

  useEffect(() => {
    void window.opendive.getAgentState().then(setState);
    return window.opendive.onAgentStateUpdated(setState);
  }, []);

  if (!state?.pendingApproval) return null;

  return (
    <div className="safety-window-root">
      <SafetyModal
        request={state.pendingApproval}
        onDecision={(approved) => {
          void window.opendive.resolveApproval({
            requestId: state.pendingApproval!.id,
            approved,
          });
        }}
      />
    </div>
  );
};
