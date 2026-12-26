import React from 'react';
import { X } from 'lucide-react';
import type { AgentCursorState, OverlayAnnotation, UIElement } from '../../shared/types';

interface AnnotationLayerProps {
  cursor: AgentCursorState;
  annotations: OverlayAnnotation[];
  somElements: UIElement[];
  showSomOverlay: boolean;
  onDismiss: (id: string) => void;
  onHoverInteractive: (interactive: boolean) => void;
}

export const AnnotationLayer: React.FC<AnnotationLayerProps> = ({
  cursor,
  annotations,
  somElements,
  showSomOverlay,
  onDismiss,
  onHoverInteractive,
}) => {
  const arrows = annotations.filter((a) => a.type === 'arrow' && a.x2 !== undefined && a.y2 !== undefined);

  return (
    <>
      {/* Optional live Set-of-Marks UIA element overlay */}
      {showSomOverlay &&
        somElements.map((el) => (
          <div
            key={el.id}
            className="som-badge"
            style={{
              left: el.rect.x,
              top: el.rect.y,
              width: el.rect.width,
              height: el.rect.height,
            }}
          >
            <span className="som-badge-tag">#{el.id}</span>
          </div>
        ))}

      {/* SVG layer for directional arrows */}
      {arrows.length > 0 && (
        <svg
          style={{
            position: 'fixed',
            inset: 0,
            width: '100vw',
            height: '100vh',
            pointerEvents: 'none',
            zIndex: 45,
          }}
        >
          <defs>
            {arrows.map((a) => (
              <marker
                key={`m-${a.id}`}
                id={`arrowhead-${a.id}`}
                markerWidth="10"
                markerHeight="7"
                refX="9"
                refY="3.5"
                orient="auto"
              >
                <polygon points="0 0, 10 3.5, 0 7" fill={a.color} />
              </marker>
            ))}
          </defs>
          {arrows.map((a) => (
            <line
              key={a.id}
              x1={a.x}
              y1={a.y}
              x2={a.x2}
              y2={a.y2}
              stroke={a.color}
              strokeWidth={3.5}
              strokeLinecap="round"
              markerEnd={`url(#arrowhead-${a.id})`}
              filter="drop-shadow(0 2px 6px rgba(0,0,0,0.6))"
            />
          ))}
        </svg>
      )}

      {/* Annotations: ripples, circles, rects, pointers, and sticky notes */}
      {annotations.map((ann) => {
        if (ann.type === 'ripple') {
          return (
            <div
              key={ann.id}
              className="click-ripple"
              style={{ left: ann.x, top: ann.y, borderColor: ann.color }}
            />
          );
        }

        if (ann.type === 'circle') {
          const r = ann.radius ?? 32;
          return (
            <div
              key={ann.id}
              className="annotation-circle"
              style={{
                left: ann.x,
                top: ann.y,
                width: r * 2,
                height: r * 2,
                borderColor: ann.color,
              }}
            />
          );
        }

        if (ann.type === 'rect') {
          return (
            <div
              key={ann.id}
              className="annotation-rect"
              style={{
                left: ann.x,
                top: ann.y,
                width: ann.width ?? 120,
                height: ann.height ?? 60,
                borderColor: ann.color,
              }}
            />
          );
        }

        if (ann.type === 'pointer' || ann.type === 'note') {
          return (
            <div
              key={ann.id}
              className={ann.type === 'pointer' ? 'annotation-pointer-card' : 'annotation-note'}
              style={{
                left: Math.max(12, Math.min(window.innerWidth - 300, ann.x + 14)),
                top: Math.max(12, Math.min(window.innerHeight - 100, ann.y - 16)),
                borderColor: ann.color,
              }}
              onMouseEnter={() => onHoverInteractive(true)}
              onMouseLeave={() => onHoverInteractive(false)}
            >
              {ann.type === 'pointer' && (
                <span
                  style={{
                    width: 10,
                    height: 10,
                    borderRadius: 999,
                    background: ann.color,
                    boxShadow: `0 0 12px ${ann.color}`,
                    marginTop: 4,
                    flexShrink: 0,
                  }}
                />
              )}
              <span style={{ flex: 1 }}>{ann.text || 'Aquí'}</span>
              <button
                className="annotation-close"
                title="Cerrar marca"
                onClick={() => onDismiss(ann.id)}
              >
                <X size={12} />
              </button>
            </div>
          );
        }

        return null;
      })}

      {/* Animated AI Cursor */}
      {cursor.visible && (
        <div className="ai-cursor" style={{ left: cursor.x, top: cursor.y }}>
          <svg width="24" height="24" viewBox="0 0 24 24" fill="none">
            <path
              d="M4 3L19 11.5L12.2 13.4L9.8 20L4 3Z"
              fill="#38bdf8"
              stroke="#ffffff"
              strokeWidth="1.6"
              strokeLinejoin="round"
            />
          </svg>
          {cursor.label && <div className="ai-cursor-label">{cursor.label}</div>}
        </div>
      )}
    </>
  );
};
