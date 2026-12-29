import { keys, POLL_MS } from '@enose/shared';
import { useQuery } from '@tanstack/react-query';
import { Bell, Cpu, Radio, ScanLine } from 'lucide-react';
import { Link } from 'react-router';
import { DeviceCard } from '../components/DeviceCard';
import { Empty, PageHeader, QueryView, Stat } from '../components/ui';
import { api } from '../lib/api';
import { useAuth } from '../lib/auth';

export function Overview() {
  const { user, isAdmin } = useAuth();
  const q = useQuery({ queryKey: keys.overview, queryFn: api.overview, refetchInterval: POLL_MS.overview });

  return (
    <>
      <PageHeader
        title={`Hello, ${user?.name.split(' ')[0] ?? ''}`}
        description="Every active device and its latest verdict. Refreshes every 10 seconds."
      />
      <QueryView query={q}>
        {(o) => (
          <>
            <div className="grid grid-stats">
              <Stat label="Devices online" icon={<Radio size={15} />} value={`${o.devices_online} / ${o.devices_total}`} />
              <Stat label="Readings, last 24 h" icon={<ScanLine size={15} />} value={o.readings_today.toLocaleString()} />
              <Stat
                label="Open alerts"
                icon={<Bell size={15} />}
                value={o.open_alerts}
                sub={o.open_alerts ? <Link to="/app/alerts">Review alerts</Link> : 'Nothing needs attention'}
              />
            </div>
            {o.latest.length === 0 ? (
              <div className="card">
                <Empty
                  icon={<Cpu size={20} />}
                  title="No devices yet"
                  action={isAdmin && <Link to="/app/devices" className="btn btn-primary">Add a device</Link>}
                >
                  {isAdmin ? 'Add a device to get its key, then put the key in the firmware.' : 'An admin needs to add a device first.'}
                </Empty>
              </div>
            ) : (
              <div className="grid grid-cards">
                {o.latest.map((l) => (
                  <DeviceCard key={l.device.id} latest={l} />
                ))}
              </div>
            )}
          </>
        )}
      </QueryView>
    </>
  );
}
