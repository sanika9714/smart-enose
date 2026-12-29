#include "baseline_store.h"

#include <Preferences.h>

#include "app_config.h"

namespace baseline_store {
namespace {

constexpr const char* TAG = "nvs";
constexpr const char* NS = "enose";
constexpr const char* KEY = "baseline";
constexpr uint32_t MAGIC = 0x454E4231;  // "ENB1"

struct __attribute__((packed)) Blob {
  uint32_t magic;
  uint16_t mq135_adc;
  uint16_t mq4_adc;
  float temperature_c;
  float humidity_pct;
  uint32_t checksum;
};

uint32_t checksumOf(const Blob& b) {
  // FNV-1a over everything except the checksum field.
  const auto* p = reinterpret_cast<const uint8_t*>(&b);
  uint32_t h = 2166136261u;
  for (size_t i = 0; i < offsetof(Blob, checksum); ++i) h = (h ^ p[i]) * 16777619u;
  return h;
}

}  // namespace

bool validate(uint16_t mq135_adc, uint16_t mq4_adc, const char** reason) {
  const char* r = nullptr;
  if (mq135_adc < BASELINE_MIN_ADC) r = "MQ135 too low";
  else if (mq135_adc > BASELINE_MAX_ADC) r = "MQ135 too high";
  else if (mq4_adc < BASELINE_MIN_ADC) r = "MQ4 too low";
  else if (mq4_adc > BASELINE_MAX_ADC) r = "MQ4 too high";
  if (reason) *reason = r;
  return r == nullptr;
}

bool load(Baseline& out) {
  out = Baseline{};
  Preferences prefs;
  if (!prefs.begin(NS, /*readOnly=*/true)) {
    LOGI(TAG, "no baseline stored yet");
    return false;
  }
  Blob b{};
  const size_t n = prefs.getBytesLength(KEY) == sizeof(Blob) ? prefs.getBytes(KEY, &b, sizeof b) : 0;
  prefs.end();
  if (n != sizeof b || b.magic != MAGIC || b.checksum != checksumOf(b)) {
    LOGW(TAG, "stored baseline missing or corrupt");
    return false;
  }
  const char* why = nullptr;
  if (!validate(b.mq135_adc, b.mq4_adc, &why)) {
    LOGW(TAG, "stored baseline rejected: %s", why);
    return false;
  }
  out.mq135_adc = b.mq135_adc;
  out.mq4_adc = b.mq4_adc;
  out.temperature_c = b.temperature_c;
  out.humidity_pct = b.humidity_pct;
  out.valid = true;
  LOGI(TAG, "baseline loaded: MQ135=%u MQ4=%u (%.1f C, %.0f %%)", out.mq135_adc, out.mq4_adc,
       out.temperature_c, out.humidity_pct);
  return true;
}

bool save(const Baseline& in) {
  Blob b{};
  b.magic = MAGIC;
  b.mq135_adc = in.mq135_adc;
  b.mq4_adc = in.mq4_adc;
  b.temperature_c = in.temperature_c;
  b.humidity_pct = in.humidity_pct;
  b.checksum = checksumOf(b);
  Preferences prefs;
  if (!prefs.begin(NS, false)) {
    LOGE(TAG, "cannot open NVS namespace");
    return false;
  }
  const bool ok = prefs.putBytes(KEY, &b, sizeof b) == sizeof b;
  prefs.end();
  if (ok) LOGI(TAG, "baseline saved: MQ135=%u MQ4=%u", b.mq135_adc, b.mq4_adc);
  else LOGE(TAG, "baseline save failed");
  return ok;
}

void clear() {
  Preferences prefs;
  if (prefs.begin(NS, false)) {
    prefs.remove(KEY);
    prefs.end();
  }
}

}  // namespace baseline_store
