import { featureLabel, formatDateTime, keys, num, pct } from '@enose/shared';
import { useQuery } from '@tanstack/react-query';
import { HBarChart } from '../components/charts';
import { Banner, Card, Metric, PageHeader, QueryView, Stat } from '../components/ui';
import { api } from '../lib/api';
import { useTheme } from '../lib/theme';

export function Model() {
  const { palette } = useTheme();
  const q = useQuery({ queryKey: keys.model, queryFn: api.model, staleTime: 5 * 60_000 });

  return (
    <>
      <PageHeader title="Model" description="The model that scores every reading, and how it was tested." />
      <QueryView query={q}>
        {(m) => {
          const t = m.test_metrics;
          const simulated = m.data.real_readings === 0;
          const cm = t.confusion_matrix;
          return (
            <>
              {m.warning && <Banner tone={simulated ? 'warn' : 'info'}>{m.warning}</Banner>}
              <div className="grid grid-stats">
                <Stat label="Version" value={<span className="mono" style={{ fontSize: 16, whiteSpace: "nowrap" }}>{m.version}</span>} sub={`Trained ${formatDateTime(m.trained_at)}`} />
                <Stat label="Test accuracy" value={pct(t.accuracy, 1)} sub={simulated ? 'On simulated data' : 'On held-out data'} />
                <Stat label="Macro F1" value={num(t.macro_f1, 3)} sub={`Balanced accuracy ${pct(t.balanced_accuracy, 1)}`} />
                <Stat
                  label="Spoiled called fresh"
                  value={pct(t.spoiled_called_fresh_rate, 2)}
                  sub="The costliest mistake"
                />
              </div>

              <div className="grid grid-2">
                <Card title="Training data">
                  <div className="metric-row">
                    <Metric label="Source" value={m.data.source} />
                    <Metric label="Readings" value={m.data.total_readings.toLocaleString()} />
                    <Metric label="Real readings" value={m.data.real_readings.toLocaleString()} />
                    {m.data.simulated_sessions != null && <Metric label="Sim. sessions" value={m.data.simulated_sessions} />}
                  </div>
                  <div className="muted" style={{ fontSize: 13, marginTop: 12 }}>
                    Algorithm: {m.algorithm.replace(/_/g, ' ')}
                    {m.calibration && ` · calibration: ${m.calibration}`}
                  </div>
                </Card>
                <Card title="Shelf-life estimate">
                  <div className="metric-row">
                    <Metric label="Mean error" value={num(t.shelf_life_mae_days)} unit="days" />
                    <Metric label="Error under 10 d" value={num(t.shelf_life_mae_days_under_10d)} unit="days" />
                    <Metric label="Range coverage" value={pct(t.shelf_life_interval_coverage)} />
                  </div>
                  <div className="muted" style={{ fontSize: 13, marginTop: 12 }}>
                    Range coverage is how often the true shelf life fell inside the predicted range.
                  </div>
                </Card>
              </div>

              <div className="grid grid-2">
                <Card title="Per class" flush>
                  <div className="table-wrap">
                    <table>
                      <thead>
                        <tr>
                          <th>Class</th>
                          <th className="num">Precision</th>
                          <th className="num">Recall</th>
                          <th className="num">F1</th>
                          <th className="num">Test readings</th>
                        </tr>
                      </thead>
                      <tbody>
                        {Object.entries(t.per_class).map(([k, v]) => (
                          <tr key={k}>
                            <td style={{ fontWeight: 600 }}>{k === 'Medium' ? 'Ageing' : k}</td>
                            <td className="num mono">{num(v.precision, 3)}</td>
                            <td className="num mono">{num(v.recall, 3)}</td>
                            <td className="num mono">{num(v.f1, 3)}</td>
                            <td className="num mono">{v.support.toLocaleString()}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </Card>
                {cm && (
                  <Card title="Confusion matrix" description="Rows: true class. Columns: predicted.">
                    <ConfusionMatrix labels={cm.labels} matrix={cm.matrix} />
                  </Card>
                )}
              </div>

              {m.feature_importance && (
                <Card title="What the model relies on" description="Permutation importance on the test set">
                  <HBarChart
                    color={palette.accent}
                    data={m.feature_importance.map((f) => ({ name: featureLabel(f.feature), value: f.importance }))}
                  />
                </Card>
              )}
            </>
          );
        }}
      </QueryView>
    </>
  );
}

function ConfusionMatrix({ labels, matrix }: { labels: string[]; matrix: number[][] }) {
  const { palette } = useTheme();
  const name = (l: string) => (l === 'Medium' ? 'Ageing' : l);
  return (
    <div className="table-wrap">
      <table style={{ tableLayout: 'fixed' }}>
        <thead>
          <tr>
            <th />
            {labels.map((l) => (
              <th key={l} className="num">{name(l)}</th>
            ))}
          </tr>
        </thead>
        <tbody>
          {matrix.map((row, i) => {
            const total = row.reduce((a, b) => a + b, 0) || 1;
            return (
              <tr key={labels[i]}>
                <th style={{ textTransform: 'none', fontSize: 13 }}>{name(labels[i])}</th>
                {row.map((v, j) => {
                  const share = v / total;
                  return (
                    <td
                      key={j}
                      className="num mono"
                      style={{
                        background: i === j
                          ? `color-mix(in srgb, ${palette.fresh} ${Math.round(share * 35)}%, transparent)`
                          : `color-mix(in srgb, ${palette.spoiled} ${Math.round(share * 60)}%, transparent)`,
                      }}
                      title={`${pct(share, 1)} of true ${name(labels[i])}`}
                    >
                      {v.toLocaleString()}
                    </td>
                  );
                })}
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}
