import { type AlertState, alertKindLabel, formatDateTime, keys, POLL_MS, radius, severityColors, space, timeAgo, isSensorAlert } from '@enose/shared';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { AlertTriangle, BellOff, Check, Wrench } from 'lucide-react-native';
import { Alert as RNAlert, View } from 'react-native';
import { useState } from 'react';
import { Button, Card, Empty, QueryView, Row, Screen, Segmented, SeverityBadge, Text, errorMessage } from '../../components/ui';
import { api } from '../../lib/api';
import { useTheme } from '../../lib/theme';

export default function Alerts() {
  const { c } = useTheme();
  const qc = useQueryClient();
  const [state, setState] = useState<AlertState>('open');
  const q = useQuery({ queryKey: keys.alerts(state), queryFn: () => api.alerts({ state }), refetchInterval: POLL_MS.alerts });

  const refresh = () => {
    qc.invalidateQueries({ queryKey: ['alerts'] });
    qc.invalidateQueries({ queryKey: keys.overview });
  };
  const onError = (e: unknown) => RNAlert.alert("Couldn't acknowledge", errorMessage(e));
  const ack = useMutation({ mutationFn: api.acknowledge, onSuccess: refresh, onError });
  const ackAll = useMutation({ mutationFn: () => api.acknowledgeAll(), onSuccess: refresh, onError });

  return (
    <Screen onRefresh={() => q.refetch()} refreshing={q.isRefetching}>
      <Segmented
        value={state}
        onChange={setState}
        options={[
          { value: 'open', label: 'Open' },
          { value: 'acknowledged', label: 'Acknowledged' },
          { value: 'all', label: 'All' },
        ]}
      />
      <QueryView query={q}>
        {(alerts) =>
          alerts.length === 0 ? (
            <Card>
              <Empty title={state === 'open' ? 'No open alerts' : 'No alerts'} icon={<BellOff size={20} color={c.textFaint} />}>
                {state === 'open' ? 'Every device looks fine right now.' : 'Nothing to show for this filter.'}
              </Empty>
            </Card>
          ) : (
            <>
              {state === 'open' && alerts.length > 1 && (
                <Button title="Acknowledge all" onPress={() => ackAll.mutate()} loading={ackAll.isPending} />
              )}
              {alerts.map((a) => {
                const col = severityColors(c, a.severity);
                const Icon = isSensorAlert(a.kind) ? Wrench : AlertTriangle;
                return (
                  <Card key={a.id}>
                    <Row style={{ alignItems: 'flex-start', gap: space[3] }}>
                      <View style={{ width: 36, height: 36, borderRadius: radius.md, backgroundColor: col.bg, alignItems: 'center', justifyContent: 'center' }}>
                        <Icon size={17} color={col.fg} />
                      </View>
                      <View style={{ flex: 1, gap: 4 }}>
                        <Row style={{ flexWrap: 'wrap' }}>
                          <Text variant="heading" style={{ fontSize: 15 }}>{alertKindLabel(a.kind)}</Text>
                          <SeverityBadge severity={a.severity} />
                        </Row>
                        <Text>{a.message}</Text>
                        <Text variant="small">
                          {a.device_name} · {formatDateTime(a.created_at)} ({timeAgo(a.created_at)})
                          {a.acknowledged_at ? ` · acknowledged ${timeAgo(a.acknowledged_at)}` : ''}
                        </Text>
                      </View>
                    </Row>
                    {!a.acknowledged_at && (
                      <Button
                        small
                        title="Acknowledge"
                        icon={<Check size={14} color={c.text} />}
                        onPress={() => ack.mutate(a.id)}
                        loading={ack.isPending && ack.variables === a.id}
                      />
                    )}
                  </Card>
                );
              })}
            </>
          )
        }
      </QueryView>
    </Screen>
  );
}
