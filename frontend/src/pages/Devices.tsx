import { type Device, type DeviceWithKey, type Fruit, FRUITS, keys, timeAgo } from '@enose/shared';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Copy, Cpu, KeyRound, Pencil, Plus, Trash2 } from 'lucide-react';
import { type FormEvent, useState } from 'react';
import { Banner, Button, Card, Dialog, Empty, Field, FormError, OnlineBadge, PageHeader, QueryView, useToast } from '../components/ui';
import { NewBatchButton } from '../components/NewBatch';
import { api } from '../lib/api';
import { useAuth } from '../lib/auth';

export function Devices() {
  const { isAdmin } = useAuth();
  const qc = useQueryClient();
  const toast = useToast();
  const q = useQuery({ queryKey: keys.devices, queryFn: api.devices, refetchInterval: 15_000 });
  const [editing, setEditing] = useState<Device | 'new' | null>(null);
  const [newKey, setNewKey] = useState<DeviceWithKey | null>(null);
  const [confirm, setConfirm] = useState<{ kind: 'rotate' | 'delete'; device: Device } | null>(null);

  const invalidate = () => {
    qc.invalidateQueries({ queryKey: keys.devices });
    qc.invalidateQueries({ queryKey: keys.overview });
  };
  const rotate = useMutation({
    mutationFn: (id: number) => api.rotateKey(id),
    onSuccess: (d) => {
      setConfirm(null);
      setNewKey(d);
      invalidate();
    },
  });
  const remove = useMutation({
    mutationFn: (id: number) => api.deleteDevice(id),
    onSuccess: () => {
      setConfirm(null);
      invalidate();
      toast('Device deleted');
    },
  });

  return (
    <>
      <PageHeader
        title="Devices"
        description="ESP32 units that post readings. Each has its own key."
        actions={
          isAdmin && (
            <Button variant="primary" onClick={() => setEditing('new')}>
              <Plus size={16} /> Add device
            </Button>
          )
        }
      />
      <Card flush>
        <QueryView
          query={q}
          empty={(d) => d.length === 0}
          emptyView={
            <Empty icon={<Cpu size={20} />} title="No devices yet">
              {isAdmin ? 'Add one to get the key for its firmware.' : 'An admin needs to add one.'}
            </Empty>
          }
        >
          {(devices) => (
            <div className="table-wrap">
              <table>
                <thead>
                  <tr>
                    <th>Name</th>
                    <th>Status</th>
                    <th>Fruit</th>
                    <th>Last seen</th>
                    <th>Firmware</th>
                    <th>Key</th>
                    <th className="num">Actions</th>
                  </tr>
                </thead>
                <tbody>
                  {devices.map((d) => (
                    <tr key={d.id} style={d.is_active ? undefined : { opacity: 0.6 }}>
                      <td>
                        <div style={{ fontWeight: 600 }}>{d.name}</div>
                        {d.location && <div className="muted">{d.location}</div>}
                      </td>
                      <td>{d.is_active ? <OnlineBadge online={d.online} /> : <span className="muted">Disabled</span>}</td>
                      <td>
                        {d.fruit}
                        {d.batch_started_at && <div className="muted">Batch since {timeAgo(d.batch_started_at)}</div>}
                      </td>
                      <td>{timeAgo(d.last_seen_at)}</td>
                      <td className="mono">{d.firmware_version ?? '—'}</td>
                      <td className="mono">{d.api_key_prefix}…</td>
                      <td className="num">
                        <div className="row" style={{ justifyContent: 'flex-end', gap: 4 }}>
                          {d.is_active && <NewBatchButton device={d} />}
                          {isAdmin && (
                          <>
                            <Button size="sm" variant="ghost" onClick={() => setEditing(d)} title="Edit">
                              <Pencil size={14} />
                              <span className="sr-only">Edit {d.name}</span>
                            </Button>
                            <Button size="sm" variant="ghost" onClick={() => setConfirm({ kind: 'rotate', device: d })} title="New key">
                              <KeyRound size={14} />
                              <span className="sr-only">New key for {d.name}</span>
                            </Button>
                            <Button size="sm" variant="ghost" onClick={() => setConfirm({ kind: 'delete', device: d })} title="Delete">
                              <Trash2 size={14} />
                              <span className="sr-only">Delete {d.name}</span>
                            </Button>
                          </>
                          )}
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </QueryView>
      </Card>

      {editing && (
        <DeviceForm
          device={editing === 'new' ? null : editing}
          onClose={() => setEditing(null)}
          onSaved={(d) => {
            setEditing(null);
            invalidate();
            if ('api_key' in d) setNewKey(d as DeviceWithKey);
            else toast('Device saved');
          }}
        />
      )}

      <Dialog
        open={!!newKey}
        onClose={() => setNewKey(null)}
        title="Device key"
        description="Copy it now: it is shown only once. Put it in the firmware's config.h as DEVICE_KEY."
        footer={<Button variant="primary" onClick={() => setNewKey(null)}>Done</Button>}
      >
        {newKey && (
          <>
            <div className="keybox">
              <span style={{ flex: 1 }}>{newKey.api_key}</span>
              <Button
                size="sm"
                onClick={() => navigator.clipboard.writeText(newKey.api_key).then(() => toast('Key copied'))}
              >
                <Copy size={14} /> Copy
              </Button>
            </div>
            <span className="muted" style={{ fontSize: 13 }}>Device: {newKey.name}</span>
          </>
        )}
      </Dialog>

      <Dialog
        open={!!confirm}
        onClose={() => setConfirm(null)}
        title={confirm?.kind === 'delete' ? `Delete ${confirm.device.name}?` : `New key for ${confirm?.device.name}?`}
        description={
          confirm?.kind === 'delete'
            ? 'This deletes the device and all of its readings, predictions and alerts. It cannot be undone.'
            : 'The current key stops working immediately. The device stays offline until you flash the new key.'
        }
        footer={
          <>
            <Button onClick={() => setConfirm(null)}>Cancel</Button>
            {confirm?.kind === 'delete' ? (
              <Button variant="danger" loading={remove.isPending} onClick={() => remove.mutate(confirm.device.id)}>
                Delete device
              </Button>
            ) : (
              <Button variant="primary" loading={rotate.isPending} onClick={() => confirm && rotate.mutate(confirm.device.id)}>
                Issue new key
              </Button>
            )}
          </>
        }
      >
        {(rotate.error || remove.error) && <FormError error={rotate.error || remove.error} />}
      </Dialog>
    </>
  );
}

function DeviceForm({ device, onClose, onSaved }: { device: Device | null; onClose: () => void; onSaved: (d: Device) => void }) {
  const [name, setName] = useState(device?.name ?? '');
  const [location, setLocation] = useState(device?.location ?? '');
  const [fruit, setFruit] = useState<Fruit>(device?.fruit ?? 'Orange');
  const [supply, setSupply] = useState(String(device?.supply_v ?? 5));
  const [adcRef, setAdcRef] = useState(String(device?.adc_ref_v ?? 3.3));
  const [gain, setGain] = useState(String(device?.divider_gain ?? 1));
  const [active, setActive] = useState(device?.is_active ?? true);

  const save = useMutation({
    mutationFn: () => {
      const body = {
        name: name.trim(),
        location: location.trim() || null,
        fruit,
        supply_v: Number(supply),
        adc_ref_v: Number(adcRef),
        divider_gain: Number(gain),
      };
      return device ? api.updateDevice(device.id, { ...body, is_active: active }) : api.createDevice(body);
    },
    onSuccess: onSaved,
  });

  function submit(e: FormEvent) {
    e.preventDefault();
    save.mutate();
  }

  return (
    <Dialog
      open
      onClose={onClose}
      title={device ? `Edit ${device.name}` : 'Add a device'}
      description={device ? undefined : 'You get the device key after saving.'}
    >
      <form className="stack" style={{ gap: 16 }} onSubmit={submit}>
        <FormError error={save.error} />
        <Field label="Name" htmlFor="d-name">
          <input id="d-name" className="input" required maxLength={120} value={name} onChange={(e) => setName(e.target.value)} />
        </Field>
        <div className="form-grid">
          <Field label="Location" htmlFor="d-loc">
            <input id="d-loc" className="input" maxLength={200} value={location} onChange={(e) => setLocation(e.target.value)} placeholder="Kitchen shelf" />
          </Field>
          <Field label="Fruit" htmlFor="d-fruit">
            <select id="d-fruit" className="select" value={fruit} onChange={(e) => setFruit(e.target.value as Fruit)}>
              {FRUITS.map((f) => (
                <option key={f}>{f}</option>
              ))}
            </select>
          </Field>
        </div>
        <details>
          <summary className="muted" style={{ cursor: 'pointer', fontSize: 13 }}>Sensor circuit (advanced)</summary>
          <div className="form-grid" style={{ marginTop: 12 }}>
            <Field label="Sensor supply (V)" htmlFor="d-sup">
              <input id="d-sup" className="input mono" type="number" step="0.1" min="0.1" max="12" required value={supply} onChange={(e) => setSupply(e.target.value)} />
            </Field>
            <Field label="ADC reference (V)" htmlFor="d-ref">
              <input id="d-ref" className="input mono" type="number" step="0.1" min="0.1" max="5" required value={adcRef} onChange={(e) => setAdcRef(e.target.value)} />
            </Field>
            <Field label="Divider gain" htmlFor="d-gain" hint="1 if there is no divider">
              <input id="d-gain" className="input mono" type="number" step="0.01" min="1" max="10" required value={gain} onChange={(e) => setGain(e.target.value)} />
            </Field>
          </div>
        </details>
        {device && (
          <label className="row" style={{ gap: 8 }}>
            <input type="checkbox" checked={active} onChange={(e) => setActive(e.target.checked)} />
            Active (a disabled device's readings are refused)
          </label>
        )}
        {!device && <Banner>The key appears once, right after you save.</Banner>}
        <div className="row" style={{ justifyContent: 'flex-end', gap: 8 }}>
          <Button onClick={onClose}>Cancel</Button>
          <Button type="submit" variant="primary" loading={save.isPending}>
            {device ? 'Save' : 'Add device'}
          </Button>
        </div>
      </form>
    </Dialog>
  );
}

