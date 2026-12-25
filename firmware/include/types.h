// Plain data types shared between modules (and between the main loop and the
// network task, which exchange them by value through FreeRTOS queues).
#pragma once
#include <math.h>
#include <stdint.h>

enum class Freshness : uint8_t { Unknown, Fresh, Medium, Spoiled };

const char* freshnessName(Freshness f);  // "FRESH", "MEDIUM", "SPOILED", "--"

// Clean-air reference captured during calibration and kept in NVS.
struct Baseline {
  uint16_t mq135_adc = 0;
  uint16_t mq4_adc = 0;
  float temperature_c = NAN;  // conditions at capture; NAN if the DHT was unavailable
  float humidity_pct = NAN;
  bool valid = false;
};

// One averaged measurement window. Readings wait in the offline queue until the
// server has acknowledged them; seq + the boot id form the reading's client_uid
// (so a retried upload is de-duplicated by the server) and measured_ms gives
// age_s at send time (so a queued reading keeps its real timestamp).
struct Reading {
  uint32_t seq;          // monotonically increasing per boot, never reused
  uint32_t measured_ms;  // millis() when the window closed
  uint32_t uptime_s;     // uptime at measurement
  uint16_t mq135_adc;
  uint16_t mq4_adc;
  float temperature_c;
  float humidity_pct;
  Baseline baseline;
  bool gas_trigger;
  bool new_batch;        // first reading after new fruit went in (BOOT double-press)
};

// Outcome of one upload attempt, as seen by the rest of the firmware.
enum class NetStatus : uint8_t {
  Idle,              // nothing sent yet
  Ok,                // 200 with a verdict
  NoWifi,            // not associated to the access point
  Unreachable,       // DNS/TCP/TLS failure or timeout
  AuthFailed,        // 401: device key wrong or revoked
  DeviceDisabled,    // 403: an admin disabled the device
  Rejected,          // 422 / other 4xx: server refused the values
  ModelUnavailable,  // 503: backend has no trained model loaded
  ServerError,       // other 5xx or an unparseable reply
};

const char* netStatusName(NetStatus s);

struct Verdict {
  Freshness freshness = Freshness::Unknown;
  float confidence = 0;       // 0..1
  float shelf_life_days = 0;
  bool alert = false;
  bool recording = false;
  bool duplicate = false;     // server had already stored this client_uid
};

struct UploadResult {
  NetStatus status;
  int http_code;          // HTTP status, or a negative HTTPClient error code
  Verdict verdict;        // valid only when status == Ok (batch: verdict of the newest reading)
  uint32_t duration_ms;
  uint32_t max_seq;       // highest Reading::seq in the request
  uint8_t count;          // readings in the request
  bool batch;             // sent to /ingest/batch
  bool includes_newest;   // request contained the most recent reading at submit time
  uint16_t accepted;      // batch only
  uint16_t duplicates;    // batch only
};
