import { type AlertState, alertKindLabel, formatDateTime, keys, POLL_MS, severityColors, timeAgo, isSensorAlert } from '@enose/shared';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { AlertTriangle, BellOff, Check, CheckCheck, Wrench } from 'lucide-react';
import { useState } from 'react';
import { Button, Card, Empty, PageHeader, QueryView, Segmented, SeverityBadge, errorMessage, useToast } from '../components/ui';
import { api } from '../lib/api';
import { useTheme } from '../lib/theme';

export function Alerts() {
  const { palette } = useTheme();
  const qc = useQueryClient();
  const toast = useToast();
  const [state, setState] = useState<AlertState>('open');
  const q = useQuery({
    queryKey: keys.alerts(state),
    queryFn: () => api.alerts({ state }),
    refetchInterval: POLL_MS.alerts,
  });

  const refresh = () => {
    qc.invalidateQueries({ queryKey: ['alerts'] });
    qc.invalidateQueries({ queryKey: keys.overview });
  };
  const ack = useMutation({ mutationFn: api.acknowledge, onSuccess: refresh, onError: (e) => toast(errorMessage(e), 'error') });
  const ackAll = useMutation({
    mutationFn: () => api.acknowledgeAll(),
    onSuccess: () => {
      refresh();
      toast('All alerts acknowledged');
    },
    onError: (e) => toast(errorMessage(e), 'error'),
  });

  const openCount = state === 'open' ? (q.data?.length ?? 0) : 0;

  return (
    <>
      <PageHeader
        title="Alerts"
        description="Raised when a device reads spoiled fruit or a sensor looks stuck. One open alert per device and kind."
        actions={
          <>
            <Segmented
              label="Show"
              value={state}
              onChange={setState}
              options={[
                { value: 'open', label: 'Open' },
                { value: 'acknowledged', label: 'Acknowledged' },
                { value: 'all', label: 'All' },
              ]}
            />
            {openCount > 0 && (
              <Button onClick={() => ackAll.mutate()} loading={ackAll.isPending}>
                <CheckCheck size={15} /> Acknowledge all
              </Button>
            )}
          </>
        }
      />
      <Card flush>
        <QueryView
          query={q}
          empty={(a) => a.length === 0}
          emptyView={
            <Empty icon={<BellOff size={20} />} title={state === 'open' ? 'No open alerts' : 'No alerts'}>
              {state === 'open' ? 'Every device looks fine right now.' : 'Nothing to show for this filter.'}
            </Empty>
          }
        >
          {(alerts) => (
            <div>
              {alerts.map((a) => {
                const c = severityColors(palette, a.severity);
                return (
                  <div key={a.id} className="alert-row">
                    <div className="alert-icon" style={{ color: c.fg, background: c.bg }}>
                      {isSensorAlert(a.kind) ? <Wrench size={17} /> : <AlertTriangle size={17} />}
                    </div>
                    <div className="alert-main">
                      <div className="row wrap" style={{ gap: 8 }}>
                        <span className="alert-title">{alertKindLabel(a.kind)}</span>
                        <SeverityBadge severity={a.severity} />
                      </div>
                      <p style={{ marginTop: 2 }}>{a.message}</p>
                      <div className="muted" style={{ fontSize: 13, marginTop: 4 }}>
                        {a.device_name} · {formatDateTime(a.created_at)} ({timeAgo(a.created_at)})
                        {a.acknowledged_at && ` · acknowledged ${timeAgo(a.acknowledged_at)}`}
                      </div>
                    </div>
                    {!a.acknowledged_at && (
                      <Button size="sm" onClick={() => ack.mutate(a.id)} loading={ack.isPending && ack.variables === a.id}>
                        <Check size={14} /> Acknowledge
                      </Button>
                    )}
                  </div>
                );
              })}
            </div>
          )}
        </QueryView>
      </Card>
    </>
  );
}
