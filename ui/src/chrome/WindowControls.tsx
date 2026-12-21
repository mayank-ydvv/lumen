import { getCurrentWindow } from '@tauri-apps/api/window';
import { Minus, Square, X } from 'lucide-react';
import type { ReactNode } from 'react';

function ControlButton(props: {
  label: string;
  danger?: boolean;
  onClick: () => void;
  children: ReactNode;
}) {
  return (
    <button
      type="button"
      aria-label={props.label}
      title={props.label}
      onClick={props.onClick}
      className={`flex h-full w-[46px] items-center justify-center text-fg-muted transition-colors duration-100 hover:text-fg focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-accent ${
        props.danger ? 'hover:bg-[#c42b1c] hover:text-white' : 'hover:bg-hover'
      }`}
    >
      {props.children}
    </button>
  );
}

/** Minimise / maximise / close, drawn by Lumen on Windows (native decorations are off). */
export function WindowControls() {
  const win = getCurrentWindow();
  return (
    <div className="flex h-full shrink-0">
      <ControlButton label="Minimize" onClick={() => void win.minimize()}>
        <Minus size={15} strokeWidth={1.5} />
      </ControlButton>
      <ControlButton label="Maximize" onClick={() => void win.toggleMaximize()}>
        <Square size={12} strokeWidth={1.5} />
      </ControlButton>
      <ControlButton label="Close" danger onClick={() => void win.close()}>
        <X size={16} strokeWidth={1.5} />
      </ControlButton>
    </div>
  );
}
