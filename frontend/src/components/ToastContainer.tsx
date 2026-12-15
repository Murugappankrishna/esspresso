import {
  AlertTriangle,
  CheckCircle2,
  Info,
  X,
  XCircle,
} from 'lucide-react';
import { useToast, type ToastVariant } from '../context/ToastContext';

const VARIANT_STYLES: Record<
  ToastVariant,
  { container: string; iconClass: string; Icon: typeof Info }
> = {
  success: {
    container: 'border-emerald-200 bg-white text-[#2C1810]',
    iconClass: 'text-emerald-600',
    Icon: CheckCircle2,
  },
  warning: {
    container: 'border-amber-200 bg-white text-[#2C1810]',
    iconClass: 'text-amber-600',
    Icon: AlertTriangle,
  },
  error: {
    container: 'border-rose-200 bg-white text-[#2C1810]',
    iconClass: 'text-rose-600',
    Icon: XCircle,
  },
  info: {
    container: 'border-[#D4A574]/60 bg-white text-[#2C1810]',
    iconClass: 'text-[#6F4E37]',
    Icon: Info,
  },
};

export function ToastContainer() {
  const { toasts, dismissToast } = useToast();

  if (toasts.length === 0) return null;

  return (
    <div
      aria-live="polite"
      className="pointer-events-none fixed right-4 top-20 z-50 flex w-full max-w-sm flex-col gap-2.5 sm:right-6"
    >
      {toasts.map((toast) => {
        const style = VARIANT_STYLES[toast.variant];
        const Icon = style.Icon;
        return (
          <div
            key={toast.id}
            className={`animate-toast-in pointer-events-auto flex items-start gap-3 rounded-xl border p-3.5 shadow-lg shadow-[#4A2C2A]/10 ${style.container}`}
          >
            <Icon className={`mt-0.5 h-5 w-5 shrink-0 ${style.iconClass}`} />
            <div className="min-w-0 flex-1">
              <p className="text-sm font-semibold leading-snug">{toast.title}</p>
              {toast.message && (
                <p className="mt-0.5 text-xs text-[#6F4E37] leading-relaxed">
                  {toast.message}
                </p>
              )}
            </div>
            <button
              type="button"
              onClick={() => dismissToast(toast.id)}
              className="rounded-md p-1 text-[#6F4E37]/70 transition hover:bg-[#F5EDE4] hover:text-[#4A2C2A]"
              aria-label="Dismiss notification"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
        );
      })}
    </div>
  );
}
