import { Citrus } from 'lucide-react';
import { Link } from 'react-router';

export function Logo({ to = '/', compact }: { to?: string; compact?: boolean }) {
  return (
    <Link to={to} className="brand" style={compact ? { padding: 0 } : undefined}>
      <span className="brand-mark">
        <Citrus size={17} />
      </span>
      Smart E-Nose
    </Link>
  );
}
