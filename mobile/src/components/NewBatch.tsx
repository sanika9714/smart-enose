import { type Device, type Fruit, FRUITS, keys } from '@enose/shared';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { RefreshCcw } from 'lucide-react-native';
import { useState } from 'react';
import { Alert as RNAlert, View } from 'react-native';
import { useTheme } from '../lib/theme';
import { api } from '../lib/api';
import { Button, Card, Choice, Field, FormError, Row, Text } from './ui';

/** Mirrors the web NewBatchButton: "new fruit went in" restarts smoothing and closes
 * the device's freshness alerts. Any signed-in user can do it. */
export function NewBatch({ device }: { device: Device }) {
  const { c } = useTheme();
  const qc = useQueryClient();
  const [open, setOpen] = useState(false);
  const [fruit, setFruit] = useState<Fruit>(device.fruit);

  const start = useMutation({
    mutationFn: () => api.newBatch(device.id, fruit !== device.fruit ? fruit : undefined),
    onSuccess: (d) => {
      setOpen(false);
      for (const key of [keys.devices, keys.overview, ['latest'], ['alerts'], ['readings']])
        qc.invalidateQueries({ queryKey: key });
      RNAlert.alert('New batch started', `${d.name} now scores only readings from this batch.`);
    },
  });

  if (!open)
    return (
      <Button
        title="New batch"
        icon={<RefreshCcw size={16} color={c.text} />}
        onPress={() => {
          setFruit(device.fruit);
          start.reset();
          setOpen(true);
        }}
      />
    );

  return (
    <Card>
      <Text variant="heading">New batch in {device.name}?</Text>
      <Text variant="muted">
        Use this after putting fresh fruit in. Readings from the previous batch stop counting toward the verdict, and its open freshness alerts are
        closed.
      </Text>
      <FormError error={start.error} />
      <Field label="Fruit in this batch">
        <Choice value={fruit} onChange={setFruit} options={FRUITS.map((f) => ({ value: f, label: f }))} />
      </Field>
      <Row>
        <View style={{ flex: 1 }}>
          <Button title="Cancel" onPress={() => setOpen(false)} />
        </View>
        <View style={{ flex: 1 }}>
          <Button title="Start" variant="primary" onPress={() => start.mutate()} loading={start.isPending} />
        </View>
      </Row>
    </Card>
  );
}
