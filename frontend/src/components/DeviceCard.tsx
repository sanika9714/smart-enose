import { type Latest, days, num, pct, shelfRange, timeAgo, ppm } from '@enose/shared';
import { Cpu, MapPin, RefreshCcw } from 'lucide-react';
import { Link } from 'react-router';
import { NewBatchButton } from './NewBatch';
import { Banner, Empty, FreshnessBadge, Metric, OnlineBadge, ProbabilityBar } from './ui';

/** One device's latest verdict. Used on Overview and Live monitor. */
export function DeviceCard({ latest }: { latest: Latest }) {
  const { device, reading, advice } = latest;
  const p = reading?.prediction;
  return (
    <section className="card card-pad verdict">
      <div className="verdict-top">
        <div style={{ minWidth: 0 }}>
          <Link to={`/app/live?device=${device.id}`} className="verdict-name" style={{ color: 'inherit' }}>
            {device.name}
          </Link>
          <div className="verdict-meta row wrap" style={{ gap: 12 }}>
            <span className="row" style={{ gap: 4 }}>
              <Cpu size={13} /> {device.fruit}
            </span>
            {device.location && (
              <span className="row" style={{ gap: 4 }}>
                <MapPin size={13} /> {device.location}
              </span>
            )}
            {device.batch_started_at && (
              <span className="row" style={{ gap: 4 }}>
                <RefreshCcw size={13} /> Batch since {timeAgo(device.batch_started_at)}
              </span>
            )}
          </div>
        </div>
        <OnlineBadge online={device.online} />
      </div>

      {reading && !p && (
        <>
          <Banner tone="warn">
            The last reading ({timeAgo(reading.recorded_at)}) wasn't scored: it arrived while the server had no model loaded.
          </Banner>
          <div className="metric-row">
            <Metric label="MQ-135" value={ppm(reading.mq135_ppm, 'mq135')} unit="ppm" />
            <Metric label="MQ-4" value={ppm(reading.mq4_ppm, 'mq4')} unit="ppm" />
            <Metric label="Temp" value={num(reading.temperature_c)} unit="°C" />
          </div>
        </>
      )}
      {!reading ? (
        <Empty title="No readings yet">
          Readings appear once the device posts to the server with its key.
        </Empty>
      ) : !p ? null : (
        <>
          <div className="row-between wrap">
            <FreshnessBadge value={p.freshness} large />
            <span className="verdict-meta">
              {pct(p.confidence)} confidence · {timeAgo(reading.recorded_at)}
            </span>
          </div>
          {advice && <p>{advice}</p>}
          <ProbabilityBar p={p} />
          <div className="metric-row">
            <Metric label="Shelf life" value={days(p.shelf_life_days)} />
            <Metric label="MQ-135" value={ppm(reading.mq135_ppm, 'mq135')} unit="ppm" />
            <Metric label="MQ-4" value={ppm(reading.mq4_ppm, 'mq4')} unit="ppm" />
            <Metric label="Temp" value={num(reading.temperature_c)} unit="°C" />
          </div>
          <div className="verdict-meta">
            Likely range {shelfRange(p.shelf_life_low, p.shelf_life_high)}
            {p.out_of_range && ' · values outside what the model was trained on'}
          </div>
        </>
      )}
      <div className="row" style={{ justifyContent: 'flex-end' }}>
        <NewBatchButton device={device} />
      </div>
    </section>
  );
}
