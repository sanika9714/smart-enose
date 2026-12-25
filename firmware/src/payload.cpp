#include "payload.h"

#include <ArduinoJson.h>
#include <math.h>
#include <stdio.h>
#include <string.h>

#include "app_config.h"

namespace payload {
namespace {

constexpr const char* TAG = "json";

double round1(float v) { return round(static_cast<double>(v) * 10.0) / 10.0; }

void fillReading(JsonDocument& doc, const Reading& r, uint32_t nowMs, uint32_t bootId) {
  char uid[24];
  snprintf(uid, sizeof uid, "%08lx-%lu", (unsigned long)bootId, (unsigned long)r.seq);
  uint32_t age = (nowMs - r.measured_ms) / 1000;  // unsigned: correct across millis() wrap
  if (age > kMaxAgeS) age = kMaxAgeS;

  doc["mq135_adc"] = r.mq135_adc;
  doc["mq4_adc"] = r.mq4_adc;
  doc["mq135_baseline_adc"] = r.baseline.mq135_adc;
  doc["mq4_baseline_adc"] = r.baseline.mq4_adc;
  if (!isnan(r.baseline.temperature_c)) doc["baseline_temperature_c"] = round1(r.baseline.temperature_c);
  if (!isnan(r.baseline.humidity_pct)) doc["baseline_humidity_pct"] = round1(r.baseline.humidity_pct);
  doc["gas_trigger"] = r.gas_trigger;
  doc["temperature_c"] = round1(r.temperature_c);
  doc["humidity_pct"] = round1(r.humidity_pct);
  if (DEVICE_FRUIT[0] != '\0') doc["fruit"] = DEVICE_FRUIT;
  doc["uptime_s"] = r.uptime_s;
  doc["firmware_version"] = FIRMWARE_VERSION;
  doc["age_s"] = age;
  doc["client_uid"] = uid;  // copied into the document
  if (r.new_batch) doc["new_batch"] = true;  // omitted (server default false) otherwise
}

Freshness parseFreshness(const char* s) {
  if (!s) return Freshness::Unknown;
  if (strcmp(s, "Fresh") == 0) return Freshness::Fresh;
  if (strcmp(s, "Medium") == 0) return Freshness::Medium;
  if (strcmp(s, "Spoiled") == 0) return Freshness::Spoiled;
  return Freshness::Unknown;
}

bool parseVerdict(JsonVariantConst o, Verdict& v) {
  v.freshness = parseFreshness(o["freshness"] | static_cast<const char*>(nullptr));
  if (v.freshness == Freshness::Unknown || !o["confidence"].is<float>() ||
      !o["shelf_life_days"].is<float>()) {
    return false;
  }
  const float c = o["confidence"].as<float>();
  const float d = o["shelf_life_days"].as<float>();
  v.confidence = c < 0 ? 0 : (c > 1 ? 1 : c);
  v.shelf_life_days = d < 0 ? 0 : d;
  v.alert = o["alert"] | false;
  v.recording = o["recording"] | false;
  v.duplicate = o["duplicate"] | false;
  return true;
}

}  // namespace

size_t buildBody(const Reading* items, size_t n, bool batch, uint32_t nowMs, uint32_t bootId,
                 char* out, size_t cap) {
  if (cap == 0 || n == 0) return 0;
  size_t pos = 0;
  out[0] = '\0';
  auto append = [&](const char* s) {
    const size_t l = strlen(s);
    if (pos + l >= cap) return false;
    memcpy(out + pos, s, l + 1);
    pos += l;
    return true;
  };
  if (batch && !append("{\"readings\":[")) return 0;
  for (size_t i = 0; i < n; ++i) {
    if (i > 0 && !append(",")) return 0;
    JsonDocument doc;
    fillReading(doc, items[i], nowMs, bootId);
    const size_t room = cap - pos;
    const size_t w = serializeJson(doc, out + pos, room);
    if (w == 0 || w >= room - 1) return 0;  // truncated
    pos += w;
  }
  if (batch && !append("]}")) return 0;
  return pos;
}

bool parseResponse(const char* json, UploadResult& res) {
  JsonDocument doc;
  const DeserializationError err = deserializeJson(doc, json);
  if (err) {
    LOGW(TAG, "bad JSON in response: %s", err.c_str());
    return false;
  }
  bool ok;
  if (res.batch) {
    ok = parseVerdict(doc["latest"], res.verdict) && doc["accepted"].is<int>();
    res.accepted = doc["accepted"] | 0;
    res.duplicates = doc["duplicates"] | 0;
  } else {
    ok = parseVerdict(doc.as<JsonVariantConst>(), res.verdict);
    res.accepted = res.verdict.duplicate ? 0 : 1;
    res.duplicates = res.verdict.duplicate ? 1 : 0;
  }
  if (!ok) LOGW(TAG, "response missing fields: %.120s", json);
  return ok;
}

}  // namespace payload
