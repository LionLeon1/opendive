import React, { useEffect } from 'react';
import { ShieldAlert } from 'lucide-react';
import type { SafetyApprovalRequest } from '../../shared/types';

interface SafetyModalProps {
  request: SafetyApprovalRequest;
  onDecision: (approved: boolean) => void;
}

export const SafetyModal: React.FC<SafetyModalProps> = ({ request, onDecision }) => {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onDecision(false);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onDecision]);

  return (
    <div className="safety-backdrop">
      <div className={`safety-card ${request.riskLevel}`}>
        <div className="safety-title">
          <ShieldAlert
            size={22}
            color={request.riskLevel === 'high' ? '#ef4444' : '#f59e0b'}
          />
          <span>Confirmación de seguridad requerida</span>
        </div>

        <p style={{ fontSize: 13.5, color: '#cbd5e1', lineHeight: 1.45 }}>
          {request.reason}
        </p>

        <div className="safety-code">
          <div style={{ fontWeight: 600, marginBottom: 4 }}>{request.actionSummary}</div>
          <div style={{ fontSize: 11.5, color: '#94a3b8' }}>DSL: {request.rawCommand}</div>
        </div>

        <div className="safety-actions">
          <button
            className="pill-btn"
            onClick={() => onDecision(false)}
          >
            Cancelar (Esc)
          </button>
          <button
            className={`pill-btn ${request.riskLevel === 'high' ? 'danger' : 'primary'}`}
            onClick={() => onDecision(true)}
          >
            Aprobar y continuar
          </button>
        </div>
      </div>
    </div>
  );
};
