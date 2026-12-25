import { BrainCircuit, Cpu, Smartphone, Wind } from 'lucide-react';
import { Link } from 'react-router';
import { Logo } from '../components/Logo';
import { useAuth } from '../lib/auth';

const STEPS = [
  {
    icon: <Wind size={18} />,
    title: 'Sense',
    text: 'An ESP32 reads two gas sensors (MQ-135, MQ-4) plus temperature and humidity near the fruit.',
  },
  {
    icon: <Cpu size={18} />,
    title: 'Send',
    text: 'Every few seconds it posts the raw values to the server, signed with its own device key.',
  },
  {
    icon: <BrainCircuit size={18} />,
    title: 'Score',
    text: 'A calibrated model turns the sensor response into Fresh, Ageing or Spoiled, with an estimated shelf life.',
  },
  {
    icon: <Smartphone size={18} />,
    title: 'Act',
    text: 'The dashboard and phone app show each device live and raise an alert when fruit turns.',
  },
];

export function Landing() {
  const { user } = useAuth();
  return (
    <div className="landing">
      <nav className="landing-nav">
        <Logo />
        <Link to={user ? '/app' : '/login'} className="btn btn-primary">
          {user ? 'Open dashboard' : 'Sign in'}
        </Link>
      </nav>

      <section className="hero">
        <div>
          <span className="eyebrow">Citrus freshness, measured</span>
          <h1>
            Know when fruit is <em>turning</em>, before you can smell it.
          </h1>
          <p className="lede">
            Smart E-Nose watches the gases citrus fruit gives off as it ages and tells you how
            fresh it is, and how long it has left.
          </p>
          <div className="hero-cta">
            <Link to={user ? '/app' : '/login'} className="btn btn-primary">
              {user ? 'Open dashboard' : 'Sign in to the dashboard'}
            </Link>
            <a href="#how" className="btn">
              How it works
            </a>
          </div>
        </div>
        <HeroPanel />
      </section>

      <section className="section" id="how">
        <h2>How it works</h2>
        <p>From a sensor reading to a decision in four steps.</p>
        <div className="steps">
          {STEPS.map((s, i) => (
            <div key={s.title} className="card card-pad step">
              <div className="row-between">
                <span className="step-num">0{i + 1}</span>
                <span className="faint">{s.icon}</span>
              </div>
              <h3>{s.title}</h3>
              <p>{s.text}</p>
            </div>
          ))}
        </div>
      </section>

      <section className="section">
        <h2>What it can and can't tell you</h2>
        <p>
          The model is trained on simulated sensor sessions while real labelled recordings are
          collected. Its accuracy on real fruit is shown on the Model page once those recordings
          exist, not before.
        </p>
      </section>

      <footer className="footer">Smart E-Nose · ESP32 · FastAPI · React · Expo</footer>
    </div>
  );
}

/** An illustration of the dashboard's verdict card. It is labelled as an example, not data. */
function HeroPanel() {
  return (
    <div className="card card-pad verdict" aria-label="Example of a device card" style={{ maxWidth: 440, justifySelf: 'center', width: '100%' }}>
      <div className="row-between">
        <span className="verdict-name">Example: kitchen shelf</span>
        <span className="badge" style={{ background: 'var(--c-surface-alt)', color: 'var(--c-text-muted)' }}>
          Example
        </span>
      </div>
      <span className="badge badge-lg" style={{ color: 'var(--c-medium)', background: 'var(--c-medium-soft)', alignSelf: 'flex-start' }}>
        <span className="dot" /> Ageing
      </span>
      <p>Ageing. Eat soon or move it to the fridge.</p>
      <div className="prob-bar">
        <span style={{ width: '18%', background: 'var(--c-fresh)' }} />
        <span style={{ width: '64%', background: 'var(--c-medium)' }} />
        <span style={{ width: '18%', background: 'var(--c-spoiled)' }} />
      </div>
      <div className="metric-row">
        <div className="metric">
          <div className="metric-label">Shelf life</div>
          <div className="metric-value">4 days</div>
        </div>
        <div className="metric">
          <div className="metric-label">MQ-135</div>
          <div className="metric-value">
            48<span className="metric-unit">ppm</span>
          </div>
        </div>
      </div>
    </div>
  );
}
