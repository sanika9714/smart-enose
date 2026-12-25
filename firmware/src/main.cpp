// =============================================================================
// Smart E-Nose — ESP32 firmware
//
// Reads MQ-135 / MQ-4 gas sensors, a gas-trigger input and a DHT11. Every
// SEND_INTERVAL_MS the averaged raw values plus the clean-air baseline become a
// Reading, which goes into a RAM offline queue. The uploader sends the queue
// oldest-first (single reading -> /ingest, backlog -> /ingest/batch) whenever
// WiFi and the server are available, so nothing is lost during short outages.
// The backend's freshness verdict is shown on a 16x2 LCD with buzzer alarms.
//
// Application states:
//   Boot -> Warmup -> (no baseline / recalibration requested) CalPrompt
//                  -> Calibrating -> Running | CalFailed
//   Warmup -> (stored baseline) Running
//   Running --long-press BOOT--> CalPrompt
//
// The loop never blocks: every activity is driven by millis() timers; HTTP runs
// in its own task (api_client). The task watchdog resets the board if loop()
// or the network task ever hangs.
// =============================================================================
#include <Arduino.h>
#include <esp_random.h>
#include <esp_task_wdt.h>
#include <esp_timer.h>

#include "api_client.h"
#include "app_config.h"
#include "baseline_store.h"
#include "button.h"
#include "buzzer.h"
#include "calibrator.h"
#include "display.h"
#include "reading_queue.h"
#include "sensors.h"
#include "ui.h"
#include "wifi_manager.h"

namespace {

constexpr const char* TAG = "app";
constexpr uint32_t BOOT_SCREEN_MS = 1500;
constexpr uint32_t RENDER_PERIOD_MS = 100;
constexpr uint32_t CAL_FAIL_RETRY_MS = 60000;
constexpr uint32_t CAL_FAIL_FALLBACK_MS = 10000;  // with an old baseline, resume after this
constexpr uint32_t HEARTBEAT_MS = 300000;
constexpr uint8_t ERROR_CUE_AFTER_FAILURES = 3;
constexpr uint32_t NEW_BATCH_BANNER_MS = 2000;

using AppState = ui::Screen;  // the app states map 1:1 onto LCD screens

AppState state = AppState::Boot;
uint32_t stateSince = 0;
uint32_t warmupMs = WARMUP_COLD_S * 1000UL;
bool calQueued = false;

Button bootButton(pins::BOOT_BUTTON, LONG_PRESS_MS);
Calibrator calibrator;
Baseline baseline;
const char* calFailReason = "";

// Verdict / alarm
Verdict verdict;
bool haveVerdict = false;
uint32_t verdictAt = 0;
bool alarmMuted = false;
// New fruit batch (BOOT double-press): the next queued reading carries
// new_batch=true, and verdicts for readings taken before the press are ignored.
bool newBatchPending = false;
uint32_t verdictFloorSeq = 0;
uint32_t newBatchBannerUntil = 0;
bool newBatchBanner = false;

// Measurement + offline queue
ReadingQueue<QUEUE_CAPACITY> queue;
Reading batchBuf[BATCH_MAX];  // staging copy for api::submit (queue is a ring)
uint32_t nextSeq = 1;
uint32_t nextMeasureAt = 0;
bool dhtWarned = false;

// Upload state
bool holdActive = false;  // back-off after failures
uint32_t holdUntil = 0;
uint16_t failures = 0;
bool authBlocked = false;  // 401/403: retrying cannot help until an admin acts
NetStatus net = NetStatus::Idle;
int httpCode = 0;
bool wasWifiConnected = false;

uint32_t lastRender = 0;
uint32_t lastHeartbeat = 0;

bool due(uint32_t now, uint32_t at) { return static_cast<int32_t>(now - at) >= 0; }
uint32_t secondsLeft(uint32_t now, uint32_t until) {
  return due(now, until) ? 0 : (until - now + 999) / 1000;
}

const char* resetReasonName(esp_reset_reason_t r) {
  switch (r) {
    case ESP_RST_POWERON: return "power-on";
    case ESP_RST_BROWNOUT: return "brownout";
    case ESP_RST_SW: return "software";
    case ESP_RST_PANIC: return "panic";
    case ESP_RST_TASK_WDT: return "task watchdog";
    case ESP_RST_INT_WDT: return "interrupt watchdog";
    case ESP_RST_WDT: return "other watchdog";
    case ESP_RST_DEEPSLEEP: return "deep sleep";
    case ESP_RST_EXT: return "external pin";
    default: return "unknown";
  }
}

void clearVerdict() {
  haveVerdict = false;
  verdict = Verdict{};
  alarmMuted = false;
  buzzer::setAlarm(false);
}

void enter(AppState s, uint32_t now) {
  state = s;
  stateSince = now;
  switch (s) {
    case AppState::Warmup:
      LOGI(TAG, "warming up MQ sensors for %lu s", (unsigned long)(warmupMs / 1000));
      break;
    case AppState::CalPrompt:
      calQueued = false;
      clearVerdict();
      LOGI(TAG, "calibration: empty the chamber; starting in %d s (BOOT = start now)", CAL_PROMPT_S);
      break;
    case AppState::Calibrating:
      calibrator.start(now);
      break;
    case AppState::CalFailed:
      buzzer::play(buzzer::Cue::Error);
      break;
    case AppState::Running:
      sensors::resetWindow();
      nextMeasureAt = now + SEND_INTERVAL_MS;
      LOGI(TAG, "running: one reading every %lu s, queue %u/%u", (unsigned long)(SEND_INTERVAL_MS / 1000),
           (unsigned)queue.size(), (unsigned)queue.capacity());
      break;
    case AppState::Boot:
      break;
  }
}

void applyVerdict(const Verdict& v, uint32_t now) {
  const Freshness prev = haveVerdict ? verdict.freshness : Freshness::Unknown;
  verdict = v;
  haveVerdict = true;
  verdictAt = now;
  if (v.freshness != prev) {
    LOGI(TAG, "freshness changed: %s -> %s", freshnessName(prev), freshnessName(v.freshness));
    alarmMuted = false;
    buzzer::setAlarm(v.freshness == Freshness::Spoiled);
    if (v.freshness == Freshness::Medium) buzzer::play(buzzer::Cue::Medium);
  } else if (v.alert && v.freshness != Freshness::Spoiled) {
    buzzer::play(buzzer::Cue::Alert);
  }
}

void backOff(uint32_t now) {
  if (failures < 2) return;  // first failure: just retry on the next pass
  const uint8_t shift = min<uint16_t>(failures - 1, 8);
  const uint32_t wait = min<uint32_t>(static_cast<uint32_t>(SEND_INTERVAL_MS) << shift, BACKOFF_MAX_MS);
  holdActive = true;
  holdUntil = now + wait;
  LOGW(TAG, "%s (%u in a row): retry in %lu s, %u queued", netStatusName(net), failures,
       (unsigned long)(wait / 1000), (unsigned)queue.size());
}

void handleUploadResult(uint32_t now) {
  UploadResult r;
  if (!api::poll(r)) return;
  const NetStatus prev = net;
  net = r.status;
  httpCode = r.http_code;

  switch (r.status) {
    case NetStatus::Ok: {
      const size_t removed = queue.popThrough(r.max_seq, /*delivered=*/true);
      if (failures > 0 || authBlocked) LOGI(TAG, "server back after %u failure(s)", failures);
      failures = 0;
      holdActive = false;
      authBlocked = false;
      if (r.batch) {
        LOGI(TAG, "synced %u (new %u, dup %u), %u still queued", (unsigned)removed, r.accepted,
             r.duplicates, (unsigned)queue.size());
      }
      // A batch of old backlog carries a historical verdict: only show (and
      // alarm on) a verdict that belongs to the most recent reading, and never
      // one for the previous fruit after a new batch was marked.
      if (r.includes_newest && r.max_seq >= verdictFloorSeq) applyVerdict(r.verdict, now);
      break;
    }
    case NetStatus::AuthFailed:
    case NetStatus::DeviceDisabled: {
      // Retrying will not help until an admin acts: drop the backlog, stop
      // hammering the server and only probe occasionally with a fresh reading.
      const size_t dropped = queue.trimTo(0);
      ++failures;
      authBlocked = true;
      holdActive = true;
      holdUntil = now + AUTH_RETRY_MS;
      LOGE(TAG, "%s: dropped %u queued, next attempt in %lu min", netStatusName(net), (unsigned)dropped,
           (unsigned long)(AUTH_RETRY_MS / 60000));
      if (net != prev) buzzer::play(buzzer::Cue::Error);
      break;
    }
    case NetStatus::Rejected: {
      // 422 etc.: the server will refuse these values every time. Drop them.
      const size_t dropped = queue.popThrough(r.max_seq, /*delivered=*/false);
      LOGW(TAG, "server rejected %u reading(s); dropped", (unsigned)dropped);
      ++failures;
      backOff(now);
      break;
    }
    case NetStatus::NoWifi:
      break;  // keep queued; the WiFi manager is already reconnecting
    default:  // Unreachable, ServerError, ModelUnavailable: keep queued, back off
      ++failures;
      backOff(now);
      if (failures == ERROR_CUE_AFTER_FAILURES) buzzer::play(buzzer::Cue::Error);
      break;
  }
}

// Closes one measurement window every SEND_INTERVAL_MS and queues it.
void measure(uint32_t now) {
  if (!due(now, nextMeasureAt)) return;
  nextMeasureAt += SEND_INTERVAL_MS;
  if (due(now, nextMeasureAt)) nextMeasureAt = now + SEND_INTERVAL_MS;  // fell behind: resync

  sensors::Window w{};
  if (!sensors::takeWindow(w)) return;

  float t = NAN, h = NAN;
  if (!sensors::climate(t, h)) {
    if (!dhtWarned) LOGW(TAG, "no valid DHT11 reading: reading skipped (server needs temperature)");
    dhtWarned = true;
    return;
  }
  dhtWarned = false;

  Reading r{};
  r.seq = nextSeq++;
  r.measured_ms = now;
  r.uptime_s = static_cast<uint32_t>(esp_timer_get_time() / 1000000LL);
  r.mq135_adc = w.mq135_adc;
  r.mq4_adc = w.mq4_adc;
  r.gas_trigger = w.gas_trigger;
  r.temperature_c = t;
  r.humidity_pct = h;
  r.baseline = baseline;
  r.new_batch = newBatchPending;
  if (newBatchPending) LOGI(TAG, "reading #%lu marks a new batch", (unsigned long)r.seq);
  newBatchPending = false;
  if (queue.push(r)) {
    LOGW(TAG, "offline queue full (%u): oldest reading dropped (%lu total)", (unsigned)queue.capacity(),
         (unsigned long)queue.droppedTotal());
  }
  if (authBlocked) queue.trimTo(1);  // keep only a fresh reading to probe with
  LOGD(TAG, "reading #%lu: MQ135=%u MQ4=%u trig=%d %.1fC %.0f%% (%lu samples), queue %u",
       (unsigned long)r.seq, r.mq135_adc, r.mq4_adc, r.gas_trigger, t, h, (unsigned long)w.samples,
       (unsigned)queue.size());
}

// Sends the oldest queued readings whenever the link allows it.
void upload(uint32_t now) {
  const bool online = wifi_mgr::connected();
  if (online && !wasWifiConnected && holdActive && !authBlocked) {
    holdActive = false;  // fresh connection: drain the backlog right away
    failures = 0;
  }
  wasWifiConnected = online;

  if (queue.empty() || api::busy()) return;
  if (!online) {
    if (net != NetStatus::NoWifi) LOGW(TAG, "offline: queueing readings (%u queued)", (unsigned)queue.size());
    net = NetStatus::NoWifi;
    return;
  }
  if (holdActive && !due(now, holdUntil)) return;

  const size_t n = min<size_t>(queue.size(), BATCH_MAX);
  for (size_t i = 0; i < n; ++i) batchBuf[i] = queue.at(i);
  const bool includesNewest = n == queue.size();
  if (n > 1) LOGI(TAG, "syncing %u of %u queued reading(s)", (unsigned)n, (unsigned)queue.size());
  api::submit(batchBuf, n, includesNewest);
}

// New fruit went into the chamber: the server restarts smoothing / trends and
// closes the old fruit's alerts from the next reading on.
void markNewBatch(uint32_t now) {
  newBatchPending = true;
  verdictFloorSeq = nextSeq;  // ignore verdicts of readings measured before now
  clearVerdict();             // back to "Evaluating...", stops a spoiled alarm
  if (state == AppState::Running) sensors::resetWindow();  // next reading = new fruit only
  newBatchBanner = true;
  newBatchBannerUntil = now + NEW_BATCH_BANNER_MS;
  buzzer::play(buzzer::Cue::NewBatch);
  LOGI(TAG, "new batch marked: next reading carries new_batch=true");
}

void handleButton(uint32_t now) {
  if (newBatchBanner && due(now, newBatchBannerUntil)) newBatchBanner = false;
  if (bootButton.takeDoublePress()) markNewBatch(now);
  if (bootButton.takeLongPress()) {
    buzzer::play(buzzer::Cue::Ack);
    switch (state) {
      case AppState::Boot:
      case AppState::Warmup:
        calQueued = true;
        LOGI(TAG, "recalibration queued until warm-up ends");
        break;
      case AppState::CalPrompt:
      case AppState::Calibrating:
        if (baseline.valid) {
          LOGI(TAG, "calibration cancelled, keeping previous baseline");
          enter(AppState::Running, now);
        } else {
          enter(AppState::CalPrompt, now);  // nothing to fall back to: restart prompt
        }
        break;
      case AppState::CalFailed:
      case AppState::Running:
        LOGI(TAG, "recalibration requested");
        enter(AppState::CalPrompt, now);
        break;
    }
  }
  if (bootButton.takeShortPress()) {
    switch (state) {
      case AppState::CalPrompt:
        buzzer::play(buzzer::Cue::Ack);
        enter(AppState::Calibrating, now);
        break;
      case AppState::Running:
        if (buzzer::alarmOn()) {
          alarmMuted = true;
          buzzer::setAlarm(false);
          buzzer::play(buzzer::Cue::Ack);
          LOGI(TAG, "spoiled alarm muted until freshness changes");
        } else {
          ui::nextPage();
        }
        break;
      default:
        break;
    }
  }
}

void tickState(uint32_t now) {
  const uint32_t inState = now - stateSince;
  switch (state) {
    case AppState::Boot:
      if (inState >= BOOT_SCREEN_MS) enter(AppState::Warmup, now);
      break;
    case AppState::Warmup:
      if (inState >= warmupMs) {
        enter((calQueued || !baseline.valid) ? AppState::CalPrompt : AppState::Running, now);
      }
      break;
    case AppState::CalPrompt:
      if (inState >= CAL_PROMPT_S * 1000UL) enter(AppState::Calibrating, now);
      break;
    case AppState::Calibrating:
      switch (calibrator.tick(now)) {
        case Calibrator::Result::Done:
          baseline = calibrator.baseline();
          buzzer::play(buzzer::Cue::CalDone);
          enter(AppState::Running, now);
          break;
        case Calibrator::Result::Failed:
          calFailReason = calibrator.failReason();
          enter(AppState::CalFailed, now);
          break;
        case Calibrator::Result::Running:
          break;
      }
      break;
    case AppState::CalFailed:
      if (baseline.valid && inState >= CAL_FAIL_FALLBACK_MS) {
        LOGI(TAG, "keeping previous baseline");
        enter(AppState::Running, now);
      } else if (!baseline.valid && inState >= CAL_FAIL_RETRY_MS) {
        enter(AppState::CalPrompt, now);
      }
      break;
    case AppState::Running:
      measure(now);
      break;
  }
}

void render(uint32_t now) {
  ui::Model m;
  m.screen = state;
  m.now = now;
  switch (state) {
    case AppState::Warmup: m.countdownS = secondsLeft(now, stateSince + warmupMs); break;
    case AppState::CalPrompt: m.countdownS = secondsLeft(now, stateSince + CAL_PROMPT_S * 1000UL); break;
    case AppState::CalFailed: m.countdownS = secondsLeft(now, stateSince + CAL_FAIL_RETRY_MS); break;
    default: break;
  }
  m.calSamples = calibrator.samplesTaken();
  m.calFailReason = calFailReason;
  m.haveOldBaseline = baseline.valid;
  m.calQueued = calQueued;
  m.buttonHeldMs = bootButton.heldMs(now);
  m.newBatchBanner = newBatchBanner;

  m.haveVerdict = haveVerdict;
  m.verdict = verdict;
  m.verdictAgeMs = now - verdictAt;
  m.alarmMuted = alarmMuted;
  m.haveClimate = sensors::climate(m.temperatureC, m.humidityPct);
  m.mq135 = sensors::lastMq135();
  m.mq4 = sensors::lastMq4();
  m.gasTrigger = sensors::gasTriggerNow();
  m.baseline = baseline;

  m.wifi = wifi_mgr::state();
  m.rssi = wifi_mgr::rssi();
  m.wifiRetryMs = wifi_mgr::retryInMs(now);
  m.net = net;
  m.httpCode = httpCode;
  m.queued = static_cast<uint16_t>(queue.size());
  ui::render(m);
}

void initWatchdog() {
#if ESP_ARDUINO_VERSION_MAJOR >= 3
  esp_task_wdt_config_t cfg = {};
  cfg.timeout_ms = WDT_TIMEOUT_S * 1000;
  cfg.idle_core_mask = 1 << 0;
  cfg.trigger_panic = true;
  esp_task_wdt_reconfigure(&cfg);
#else
  esp_task_wdt_init(WDT_TIMEOUT_S, true);  // reconfigures the already-running TWDT
#endif
  esp_task_wdt_add(nullptr);  // watch the loop task
}

}  // namespace

void setup() {
  Serial.begin(115200);
  const esp_reset_reason_t reason = esp_reset_reason();
  LOGI(TAG, "Smart E-Nose %s | reset: %s | chip rev %d, %lu KB heap", FIRMWARE_VERSION,
       resetReasonName(reason), ESP.getChipRevision(), (unsigned long)(ESP.getFreeHeap() / 1024));
  LOGI(TAG, "device key %.8s... fruit %s", DEVICE_KEY, DEVICE_FRUIT[0] ? DEVICE_FRUIT : "(server default)");
  if (strncmp(DEVICE_KEY, "enk_", 4) != 0) LOGW(TAG, "DEVICE_KEY does not start with enk_ - is it right?");

  initWatchdog();
  buzzer::begin();
  bootButton.begin();
  display::begin();
  sensors::begin();
  baseline_store::load(baseline);
  wifi_mgr::begin();
  // Random per-boot id (radio is on now, so esp_random() is a true RNG). With the
  // reading sequence number it forms each reading's client_uid.
  const uint32_t bootId = esp_random();
  if (!api::begin(bootId)) LOGE(TAG, "network task failed to start: uploads disabled");

  // Heaters are already hot after a reset that kept power on: shorter warm-up.
  const bool cold = reason == ESP_RST_POWERON || reason == ESP_RST_BROWNOUT || reason == ESP_RST_UNKNOWN;
  warmupMs = (cold ? WARMUP_COLD_S : WARMUP_WARM_S) * 1000UL;

  const uint32_t now = millis();
  enter(AppState::Boot, now);
  buzzer::play(buzzer::Cue::Startup);
  render(now);
}

void loop() {
  const uint32_t now = millis();
  esp_task_wdt_reset();

  wifi_mgr::tick(now);
  sensors::tick(now);
  bootButton.tick(now);
  buzzer::tick(now);

  handleButton(now);
  tickState(now);
  handleUploadResult(now);
  upload(now);

  if (now - lastRender >= RENDER_PERIOD_MS) {
    lastRender = now;
    render(now);
  }
  if (now - lastHeartbeat >= HEARTBEAT_MS) {
    lastHeartbeat = now;
    LOGI(TAG, "heartbeat: state=%u wifi=%u net=%s queue=%u/%u dropped=%lu heap=%lu min=%lu",
         static_cast<unsigned>(state), static_cast<unsigned>(wifi_mgr::state()), netStatusName(net),
         (unsigned)queue.size(), (unsigned)queue.capacity(), (unsigned long)queue.droppedTotal(),
         (unsigned long)ESP.getFreeHeap(), (unsigned long)ESP.getMinFreeHeap());
  }

  // Cooperative yield of one RTOS tick (not a timing delay: all timing above is
  // millis()-based). Lets the idle task run so the CPU is not pinned at 100 %,
  // which would also warm the board and skew the nearby DHT11.
  vTaskDelay(1);
}
