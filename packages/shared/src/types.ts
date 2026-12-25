// Mirrors backend/app/schemas.py. Keep the two in step.

export type Freshness = 'Fresh' | 'Medium' | 'Spoiled';
export type Fruit = 'Orange' | 'Lemon' | 'Sweet lime';
export type Role = 'admin' | 'viewer';

export const FRESHNESS: Freshness[] = ['Fresh', 'Medium', 'Spoiled'];
export const FRUITS: Fruit[] = ['Orange', 'Lemon', 'Sweet lime'];

export interface User {
  id: number;
  email: string;
  name: string;
  role: Role;
  is_active: boolean;
  /** False for a self sign-up waiting for an admin. */
  is_approved: boolean;
  created_at: string;
}

export interface Token {
  access_token: string;
  token_type: string;
  expires_in: number;
  user: User;
}

export interface UserCreate {
  email: string;
  name: string;
  password: string;
  role: Role;
}

export interface UserUpdate {
  name?: string;
  role?: Role;
  is_active?: boolean;
  is_approved?: boolean;
}

export type SignupMode = 'open' | 'approval' | 'closed';

export interface AuthConfig {
  signup: SignupMode;
}

export interface SignupIn {
  email: string;
  name: string;
  password: string;
}

/** Open mode returns a token; approval mode returns pending_approval and no token. */
export interface SignupResult {
  user: User;
  access_token: string | null;
  token_type: string;
  expires_in: number | null;
  pending_approval: boolean;
}

export interface DeviceBase {
  name: string;
  location: string | null;
  fruit: Fruit;
  supply_v: number;
  adc_ref_v: number;
  divider_gain: number;
}

export interface Device extends DeviceBase {
  id: number;
  api_key_prefix: string;
  firmware_version: string | null;
  is_active: boolean;
  last_seen_at: string | null;
  /** When the current fruit batch went in; readings before it don't count toward the verdict. */
  batch_started_at: string | null;
  online: boolean;
  created_at: string;
}

export interface DeviceWithKey extends Device {
  api_key: string;
}

export type DeviceCreate = Partial<DeviceBase> & { name: string };
export type DeviceUpdate = Partial<DeviceBase> & { is_active?: boolean };

export interface Prediction {
  freshness: Freshness;
  raw_freshness: Freshness;
  prob_fresh: number;
  prob_medium: number;
  prob_spoiled: number;
  confidence: number;
  shelf_life_days: number;
  shelf_life_low: number;
  shelf_life_high: number;
  out_of_range: boolean;
  model_version: string;
}

export interface Reading {
  id: number;
  device_id: number;
  recorded_at: string;
  fruit: string;
  mq135_adc: number;
  mq4_adc: number;
  mq135_baseline_adc: number;
  mq4_baseline_adc: number;
  gas_trigger: boolean;
  temperature_c: number;
  humidity_pct: number;
  mq135_ppm: number;
  mq4_ppm: number;
  session_id: number | null;
  label: string | null;
  prediction: Prediction | null;
}

export interface ReadingPage {
  total: number;
  items: Reading[];
}

export interface Latest {
  device: Device;
  reading: Reading | null;
  advice: string | null;
}

export interface Overview {
  devices_total: number;
  devices_online: number;
  readings_today: number;
  open_alerts: number;
  latest: Latest[];
}

export interface Alert {
  id: number;
  device_id: number;
  device_name: string;
  reading_id: number | null;
  kind: string;
  severity: string;
  message: string;
  created_at: string;
  acknowledged_at: string | null;
}

export type AlertState = 'open' | 'acknowledged' | 'all';

export interface CollectionSession {
  id: number;
  device_id: number;
  device_name: string;
  fruit: string;
  label: Freshness;
  notes: string | null;
  started_at: string;
  ended_at: string | null;
  reading_count: number;
}

export interface SessionCreate {
  device_id: number;
  fruit: Fruit;
  label: Freshness;
  notes?: string | null;
}

export interface ClassStats {
  count: number;
  mq135_ppm: number | null;
  mq4_ppm: number | null;
  temperature_c: number | null;
  humidity_pct: number | null;
}

export interface Summary {
  total: number;
  by_class: Record<Freshness, ClassStats>;
  average_confidence: number | null;
}

export interface TimeBucket {
  start: string;
  fresh: number;
  medium: number;
  spoiled: number;
  mq135_ppm: number | null;
  mq4_ppm: number | null;
  temperature_c: number | null;
  humidity_pct: number | null;
}

export interface Health {
  status: 'ok' | 'degraded';
  database: boolean;
  model_version: string | null;
}

export interface Metric {
  mean: number;
  std: number;
}

export interface ModelCard {
  version: string;
  trained_at: string;
  algorithm: string;
  calibration?: string;
  data: {
    source: string;
    simulated_sessions?: number;
    real_readings: number;
    total_readings: number;
    class_counts: Record<string, number>;
  };
  features: string[];
  labels: string[];
  cv_macro_f1?: Record<string, Metric>;
  test_metrics: {
    accuracy: number;
    macro_f1: number;
    balanced_accuracy: number;
    log_loss?: number;
    spoiled_called_fresh_rate?: number;
    per_class: Record<string, { precision: number; recall: number; f1: number; support: number }>;
    confusion_matrix?: { labels: string[]; matrix: number[][] };
    shelf_life_mae_days?: number;
    shelf_life_mae_days_under_10d?: number;
    shelf_life_interval_coverage?: number;
    test_readings?: number;
  };
  feature_importance?: { feature: string; importance: number }[];
  warning?: string;
}

export interface ReadingFilters {
  device_id?: number;
  from?: string;
  to?: string;
  freshness?: Freshness;
  session_id?: number;
  labelled?: boolean;
  limit?: number;
  offset?: number;
}
