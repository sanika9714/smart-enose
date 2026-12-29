import {
  ApiError,
  type Freshness,
  FRESHNESS_LABEL,
  type Prediction,
  freshnessColors,
  pct,
  severityColors,
} from '@enose/shared';
import { AlertTriangle, Inbox, Info, RotateCw } from 'lucide-react';
import {
  type ButtonHTMLAttributes,
  createContext,
  type ReactNode,
  useCallback,
  useContext,
  useEffect,
  useRef,
  useState,
} from 'react';
import { useTheme } from '../lib/theme';

// ---------- Layout ----------

export function PageHeader(props: { title: string; description?: ReactNode; actions?: ReactNode }) {
  return (
    <header className="page-header">
      <div>
        <h1>{props.title}</h1>
        {props.description && <p>{props.description}</p>}
      </div>
      {props.actions && <div className="page-actions">{props.actions}</div>}
    </header>
  );
}

export function Card(props: {
  title?: ReactNode;
  description?: ReactNode;
  actions?: ReactNode;
  children: ReactNode;
  flush?: boolean;
  className?: string;
}) {
  return (
    <section className={`card ${props.className ?? ''}`}>
      {(props.title || props.actions) && (
        <div className="card-head">
          <div>
            {props.title && <h2>{props.title}</h2>}
            {props.description && <p>{props.description}</p>}
          </div>
          {props.actions}
        </div>
      )}
      {props.flush ? props.children : <div className="card-body">{props.children}</div>}
    </section>
  );
}

export function Stat(props: { label: string; value: ReactNode; sub?: ReactNode; icon?: ReactNode }) {
  return (
    <div className="card stat">
      <div className="stat-label">
        {props.icon}
        {props.label}
      </div>
      <div className="stat-value">{props.value}</div>
      {props.sub && <div className="stat-sub">{props.sub}</div>}
    </div>
  );
}

// ---------- Controls ----------

type BtnProps = ButtonHTMLAttributes<HTMLButtonElement> & {
  variant?: 'primary' | 'danger' | 'ghost' | 'default';
  size?: 'sm' | 'md';
  icon?: boolean;
  block?: boolean;
  loading?: boolean;
};

export function Button({ variant = 'default', size, icon, block, loading, className, children, disabled, ...rest }: BtnProps) {
  const cls = [
    'btn',
    variant !== 'default' && `btn-${variant}`,
    size === 'sm' && 'btn-sm',
    icon && 'btn-icon',
    block && 'btn-block',
    className,
  ]
    .filter(Boolean)
    .join(' ');
  return (
    <button type="button" className={cls} disabled={disabled || loading} {...rest}>
      {loading ? <span className="spinner" style={{ width: 14, height: 14 }} aria-hidden /> : null}
      {children}
    </button>
  );
}

export function Segmented<T extends string>(props: {
  value: T;
  options: { value: T; label: string }[];
  onChange: (v: T) => void;
  label: string;
}) {
  return (
    <div className="segmented" role="group" aria-label={props.label}>
      {props.options.map((o) => (
        <button
          key={o.value}
          type="button"
          aria-pressed={props.value === o.value}
          onClick={() => props.onChange(o.value)}
        >
          {o.label}
        </button>
      ))}
    </div>
  );
}

export function Field(props: { label: string; htmlFor: string; hint?: ReactNode; children: ReactNode }) {
  return (
    <div className="field">
      <label htmlFor={props.htmlFor}>{props.label}</label>
      {props.children}
      {props.hint && <span className="hint">{props.hint}</span>}
    </div>
  );
}

export function FormError({ error }: { error: unknown }) {
  if (!error) return null;
  return (
    <div className="form-error" role="alert">
      {errorMessage(error)}
    </div>
  );
}

export function errorMessage(e: unknown): string {
  if (e instanceof ApiError) return e.message;
  if (e instanceof Error) return e.message;
  return 'Something went wrong.';
}

// ---------- Status ----------

export function FreshnessBadge({ value, large }: { value: Freshness | null | undefined; large?: boolean }) {
  const { palette } = useTheme();
  const c = freshnessColors(palette, value);
  return (
    <span className={`badge ${large ? 'badge-lg' : ''}`} style={{ color: c.fg, background: c.bg }}>
      <span className="dot" />
      {value ? FRESHNESS_LABEL[value] : 'Not scored'}
    </span>
  );
}

export function SeverityBadge({ severity }: { severity: string }) {
  const { palette } = useTheme();
  const c = severityColors(palette, severity);
  return (
    <span className="badge" style={{ color: c.fg, background: c.bg }}>
      {severity === 'critical' ? 'Critical' : severity === 'warning' ? 'Warning' : 'Info'}
    </span>
  );
}

export function OnlineBadge({ online }: { online: boolean }) {
  const { palette } = useTheme();
  return (
    <span
      className="badge"
      style={{ color: online ? palette.fresh : palette.textMuted, background: online ? palette.freshSoft : palette.surfaceAlt }}
    >
      <span className={`dot ${online ? 'dot-live' : ''}`} />
      {online ? 'Online' : 'Offline'}
    </span>
  );
}

export function ProbabilityBar({ p }: { p: Prediction }) {
  const { palette } = useTheme();
  const parts: [Freshness, number, string][] = [
    ['Fresh', p.prob_fresh, palette.fresh],
    ['Medium', p.prob_medium, palette.medium],
    ['Spoiled', p.prob_spoiled, palette.spoiled],
  ];
  return (
    <div className="stack" style={{ gap: 8 }}>
      <div
        className="prob-bar"
        role="img"
        aria-label={parts.map(([k, v]) => `${FRESHNESS_LABEL[k]} ${pct(v)}`).join(', ')}
      >
        {parts.map(([k, v, c]) => (
          <span key={k} style={{ width: `${v * 100}%`, background: c }} />
        ))}
      </div>
      <div className="prob-legend">
        {parts.map(([k, v, c]) => (
          <span key={k}>
            <span className="dot" style={{ background: c }} />
            {FRESHNESS_LABEL[k]} <span className="mono">{pct(v)}</span>
          </span>
        ))}
      </div>
    </div>
  );
}

export function Metric(props: { label: string; value: ReactNode; unit?: string }) {
  return (
    <div className="metric">
      <div className="metric-label">{props.label}</div>
      <div className="metric-value">
        {props.value}
        {props.unit && <span className="metric-unit">{props.unit}</span>}
      </div>
    </div>
  );
}

export function Banner({ tone = 'info', children }: { tone?: 'info' | 'warn'; children: ReactNode }) {
  return (
    <div className={`banner banner-${tone}`} role={tone === 'warn' ? 'note' : undefined}>
      {tone === 'warn' ? <AlertTriangle size={16} /> : <Info size={16} />}
      <div>{children}</div>
    </div>
  );
}

// ---------- Loading, empty, error ----------

export function Spinner({ label = 'Loading' }: { label?: string }) {
  return (
    <div className="center-fill" role="status">
      <span className="spinner" />
      <span className="sr-only">{label}</span>
    </div>
  );
}

export function Empty(props: { icon?: ReactNode; title: string; children?: ReactNode; action?: ReactNode }) {
  return (
    <div className="empty">
      <div className="empty-icon">{props.icon ?? <Inbox size={20} />}</div>
      <h3>{props.title}</h3>
      {props.children && <p>{props.children}</p>}
      {props.action && <div style={{ marginTop: 8 }}>{props.action}</div>}
    </div>
  );
}

export function ErrorState({ error, onRetry }: { error: unknown; onRetry?: () => void }) {
  return (
    <Empty
      icon={<AlertTriangle size={20} />}
      title="Couldn't load this"
      action={
        onRetry && (
          <Button size="sm" onClick={onRetry}>
            <RotateCw size={14} /> Try again
          </Button>
        )
      }
    >
      {errorMessage(error)}
    </Empty>
  );
}

/** Loading → error → empty → content, the same way on every page. */
export function QueryView<T>(props: {
  query: { data: T | undefined; isPending: boolean; error: unknown; refetch: () => unknown };
  empty?: (d: T) => boolean;
  emptyView?: ReactNode;
  children: (d: T) => ReactNode;
}) {
  const { query } = props;
  if (query.isPending) return <Spinner />;
  if (query.error || query.data === undefined)
    return <ErrorState error={query.error} onRetry={() => query.refetch()} />;
  if (props.empty?.(query.data)) return <>{props.emptyView}</>;
  return <>{props.children(query.data)}</>;
}

// ---------- Dialog ----------

export function Dialog(props: {
  open: boolean;
  onClose: () => void;
  title: string;
  description?: ReactNode;
  children?: ReactNode;
  footer?: ReactNode;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const d = ref.current;
    if (!d) return;
    if (props.open && !d.open) d.showModal();
    if (!props.open && d.open) d.close();
  }, [props.open]);
  return (
    <dialog ref={ref} className="dialog" onClose={props.onClose} onCancel={props.onClose}>
      {props.open && (
        <>
          <div className="dialog-head">
            <h2>{props.title}</h2>
            {props.description && <p>{props.description}</p>}
          </div>
          {props.children && <div className="dialog-body">{props.children}</div>}
          {props.footer && <div className="dialog-foot">{props.footer}</div>}
        </>
      )}
    </dialog>
  );
}

// ---------- Toasts ----------

interface Toast {
  id: number;
  text: string;
  tone: 'default' | 'error';
}
const ToastContext = createContext<(text: string, tone?: Toast['tone']) => void>(() => {});

export function ToastProvider({ children }: { children: ReactNode }) {
  const [toasts, setToasts] = useState<Toast[]>([]);
  const push = useCallback((text: string, tone: Toast['tone'] = 'default') => {
    const id = Date.now() + Math.random();
    setToasts((t) => [...t, { id, text, tone }]);
    setTimeout(() => setToasts((t) => t.filter((x) => x.id !== id)), 4000);
  }, []);
  return (
    <ToastContext.Provider value={push}>
      {children}
      <div className="toasts" aria-live="polite">
        {toasts.map((t) => (
          <div key={t.id} className={`toast ${t.tone === 'error' ? 'toast-error' : ''}`}>
            {t.text}
          </div>
        ))}
      </div>
    </ToastContext.Provider>
  );
}

export const useToast = () => useContext(ToastContext);
