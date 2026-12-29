import { type Device, type Fruit, FRUITS, keys } from '@enose/shared';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { RefreshCcw } from 'lucide-react';
import { useState } from 'react';
import { api } from '../lib/api';
import { Button, Dialog, Field, FormError, useToast } from './ui';

/** "New fruit went in": restarts the device's smoothing and closes its freshness alerts.
 * Any signed-in user can do this; it is what lab staff do when they load fruit. */
export function NewBatchButton({ device, size = 'sm' }: { device: Device; size?: 'sm' | 'md' }) {
  const qc = useQueryClient();
  const toast = useToast();
  const [open, setOpen] = useState(false);
  const [fruit, setFruit] = useState<Fruit>(device.fruit);

  const start = useMutation({
    mutationFn: () => api.newBatch(device.id, fruit !== device.fruit ? fruit : undefined),
    onSuccess: (d) => {
      setOpen(false);
      for (const key of [keys.devices, keys.overview, ['latest'], ['alerts'], ['readings']])
        qc.invalidateQueries({ queryKey: key });
      toast(`New batch started on ${d.name}`);
    },
  });

  return (
    <>
      <Button
        size={size}
        onClick={() => {
          setFruit(device.fruit);
          start.reset();
          setOpen(true);
        }}
      >
        <RefreshCcw size={14} /> New batch
      </Button>
      <Dialog
        open={open}
        onClose={() => setOpen(false)}
        title={`New batch in ${device.name}?`}
        description="Use this after putting fresh fruit in. Readings from the previous batch stop counting toward the verdict, and its open freshness alerts are closed."
        footer={
          <>
            <Button onClick={() => setOpen(false)}>Cancel</Button>
            <Button variant="primary" loading={start.isPending} onClick={() => start.mutate()}>
              Start new batch
            </Button>
          </>
        }
      >
        <FormError error={start.error} />
        <Field label="Fruit in this batch" htmlFor={`nb-fruit-${device.id}`}>
          <select id={`nb-fruit-${device.id}`} className="select" value={fruit} onChange={(e) => setFruit(e.target.value as Fruit)}>
            {FRUITS.map((f) => (
              <option key={f}>{f}</option>
            ))}
          </select>
        </Field>
      </Dialog>
    </>
  );
}
