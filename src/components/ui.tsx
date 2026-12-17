import { AnimatePresence, motion } from "framer-motion";
import { X } from "lucide-react";
import { forwardRef, useEffect, useRef, useState } from "react";
import type { ButtonHTMLAttributes, InputHTMLAttributes, ReactNode, SelectHTMLAttributes, TextareaHTMLAttributes } from "react";
import { cx } from "../lib/util";

type BtnVariant = "primary" | "soft" | "ghost" | "danger" | "outline";
const BTN: Record<BtnVariant, string> = {
  primary: "bg-lav-d text-white hover:brightness-105 shadow-soft",
  soft: "bg-lav text-ink hover:brightness-95",
  ghost: "text-mute hover:bg-lav/60 hover:text-ink",
  danger: "bg-rose text-rose-d hover:brightness-95",
  outline: "border border-line bg-panel text-ink hover:bg-lav/40",
};

export const Button = forwardRef<HTMLButtonElement, ButtonHTMLAttributes<HTMLButtonElement> & { variant?: BtnVariant; size?: "sm" | "md" }>(
  ({ variant = "soft", size = "md", className, ...p }, ref) => (
    <button
      ref={ref}
      {...p}
      className={cx(
        "inline-flex items-center justify-center gap-1.5 rounded-xl font-medium transition disabled:opacity-50 disabled:pointer-events-none no-drag",
        size === "sm" ? "h-7 px-2.5 text-xs" : "h-9 px-3.5 text-[13px]",
        BTN[variant], className,
      )}
    />
  ),
);

export const IconBtn = forwardRef<HTMLButtonElement, ButtonHTMLAttributes<HTMLButtonElement> & { active?: boolean; label: string }>(
  ({ active, label, className, ...p }, ref) => (
    <button
      ref={ref} title={label} aria-label={label} {...p}
      className={cx("grid place-items-center h-8 w-8 rounded-lg transition no-drag", active ? "bg-lav text-lav-d" : "text-mute hover:bg-lav/60 hover:text-ink", className)}
    />
  ),
);

const FIELD = "w-full rounded-xl border border-line bg-panel px-3 text-[13px] text-ink placeholder:text-mute/70 focus:border-lav-d focus:outline-none";
export const Input = forwardRef<HTMLInputElement, InputHTMLAttributes<HTMLInputElement>>(({ className, ...p }, ref) => (
  <input ref={ref} {...p} className={cx(FIELD, "h-9", className)} />
));
export const Textarea = forwardRef<HTMLTextAreaElement, TextareaHTMLAttributes<HTMLTextAreaElement>>(({ className, ...p }, ref) => (
  <textarea ref={ref} {...p} className={cx(FIELD, "py-2 resize-none", className)} />
));
export const Select = forwardRef<HTMLSelectElement, SelectHTMLAttributes<HTMLSelectElement>>(({ className, ...p }, ref) => (
  <select ref={ref} {...p} className={cx(FIELD, "h-9 pr-7", className)} />
));

export function Label({ children, hint }: { children: ReactNode; hint?: string }) {
  return (
    <div className="mb-1 flex items-baseline justify-between text-xs font-medium text-mute">
      <span>{children}</span>{hint && <span className="font-normal opacity-70">{hint}</span>}
    </div>
  );
}

export function Toggle({ checked, onChange, label }: { checked: boolean; onChange: (v: boolean) => void; label?: string }) {
  return (
    <button role="switch" aria-checked={checked} aria-label={label} onClick={() => onChange(!checked)}
      className={cx("relative h-6 w-10 rounded-full transition", checked ? "bg-lav-d" : "bg-line")}>
      <span className={cx("absolute top-0.5 h-5 w-5 rounded-full bg-white shadow transition-all", checked ? "left-[18px]" : "left-0.5")} />
    </button>
  );
}

// Escape closes only the top-most modal.
const stack: number[] = [];
let uid = 0;

export function Modal({ open, onClose, title, children, width = 520, footer }: {
  open: boolean; onClose: () => void; title?: ReactNode; children: ReactNode; width?: number; footer?: ReactNode;
}) {
  const id = useRef(++uid);
  useEffect(() => {
    if (!open) return;
    const me = id.current;
    stack.push(me);
    const h = (e: KeyboardEvent) => {
      if (e.key === "Escape" && stack[stack.length - 1] === me) { e.stopPropagation(); onClose(); }
    };
    window.addEventListener("keydown", h);
    return () => { window.removeEventListener("keydown", h); stack.splice(stack.indexOf(me), 1); };
  }, [open, onClose]);
  return (
    <AnimatePresence>
      {open && (
        <motion.div className="fixed inset-0 z-50 grid place-items-center bg-[#2c2a35]/30 p-6"
          initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} transition={{ duration: 0.12 }}
          onMouseDown={(e) => { if (e.target === e.currentTarget) onClose(); }}>
          <motion.div role="dialog" aria-modal="true"
            className="flex max-h-full w-full flex-col overflow-hidden rounded-2xl bg-panel shadow-[0_24px_60px_-20px_rgba(40,30,70,0.35)]"
            style={{ maxWidth: width }}
            initial={{ scale: 0.97, y: 6 }} animate={{ scale: 1, y: 0 }} exit={{ scale: 0.98, opacity: 0 }} transition={{ duration: 0.14 }}>
            {title !== undefined && (
              <div className="flex items-center justify-between px-5 pt-4 pb-2">
                <h2 className="font-serif text-lg">{title}</h2>
                <IconBtn label="Close" onClick={onClose}><X size={16} /></IconBtn>
              </div>
            )}
            <div className="min-h-0 flex-1 overflow-auto px-5 pb-4 pt-2">{children}</div>
            {footer && <div className="flex items-center justify-end gap-2 border-t border-line px-5 py-3">{footer}</div>}
          </motion.div>
        </motion.div>
      )}
    </AnimatePresence>
  );
}

export interface MenuItem { label: string; icon?: ReactNode; onClick: () => void; danger?: boolean; disabled?: boolean; sep?: boolean }

export function ContextMenu({ x, y, items, onClose }: { x: number; y: number; items: MenuItem[]; onClose: () => void }) {
  const ref = useRef<HTMLDivElement>(null);
  const [pos, setPos] = useState({ x, y });
  useEffect(() => {
    const r = ref.current?.getBoundingClientRect();
    if (r) setPos({ x: Math.min(x, window.innerWidth - r.width - 8), y: Math.min(y, window.innerHeight - r.height - 8) });
    const close = () => onClose();
    const esc = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    window.addEventListener("mousedown", close); window.addEventListener("blur", close);
    window.addEventListener("keydown", esc); window.addEventListener("resize", close);
    return () => {
      window.removeEventListener("mousedown", close); window.removeEventListener("blur", close);
      window.removeEventListener("keydown", esc); window.removeEventListener("resize", close);
    };
  }, [x, y, onClose]);
  return (
    <div ref={ref} onMouseDown={(e) => e.stopPropagation()} style={{ left: pos.x, top: pos.y }}
      className="fixed z-[60] min-w-[200px] rounded-xl border border-line bg-panel p-1 shadow-[0_16px_40px_-16px_rgba(40,30,70,0.4)]">
      {items.map((it, i) =>
        it.sep ? <div key={i} className="my-1 h-px bg-line" /> : (
          <button key={i} disabled={it.disabled} onClick={() => { onClose(); it.onClick(); }}
            className={cx("flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 text-left text-[13px] disabled:opacity-40",
              it.danger ? "text-rose-d hover:bg-rose" : "hover:bg-lav/60")}>
            <span className="w-4 text-mute">{it.icon}</span>{it.label}
          </button>
        ))}
    </div>
  );
}

export function Empty({ icon, title, hint, action }: { icon: ReactNode; title: string; hint?: string; action?: ReactNode }) {
  return (
    <div className="grid place-items-center py-16 text-center">
      <div>
        <div className="mx-auto mb-3 grid h-12 w-12 place-items-center rounded-2xl bg-lav text-lav-d">{icon}</div>
        <div className="font-serif text-base">{title}</div>
        {hint && <div className="mx-auto mt-1 max-w-xs text-mute">{hint}</div>}
        {action && <div className="mt-4">{action}</div>}
      </div>
    </div>
  );
}
