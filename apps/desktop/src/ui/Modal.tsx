import type { ReactNode } from "react";

/** Dimmed backdrop; a click outside the box closes it. */
export function Modal({ onClose, className = "", children }: { onClose: () => void; className?: string; children: ReactNode }) {
  return (
    <div className="modal" onMouseDown={(e) => { if (e.target === e.currentTarget) onClose(); }}>
      <div className={"modalbox " + className} onMouseDown={(e) => e.stopPropagation()}>{children}</div>
    </div>
  );
}

/** In-app replacement for window.confirm (which is unreliable inside Tauri). */
export function Confirm({ title, text, danger = "Удалить", onYes, onCancel, extra }: { title: string; text?: string; danger?: string; onYes: () => void; onCancel: () => void; extra?: ReactNode }) {
  return (
    <Modal onClose={onCancel}>
      <h3>{title}</h3>
      {text && <p>{text}</p>}
      <div className="row"><button className="ghost danger" onClick={onYes}>{danger}</button>{extra}<button onClick={onCancel}>Отмена</button></div>
    </Modal>
  );
}
