#include "sensors.h"

#include <Arduino.h>
#include <DHT.h>
#include <math.h>

#include "app_config.h"

namespace sensors {
namespace {

constexpr const char* TAG = "sensor";

DHT dht(pins::DHT, DHT11);

uint32_t nextSampleAt = 0;
uint32_t nextDhtAt = 0;

uint64_t sum135 = 0, sum4 = 0;
uint32_t nSamples = 0;
bool triggerSeen = false;

uint16_t last135 = 0, last4 = 0;
bool triggerNow = false;

float lastT = NAN, lastH = NAN;
uint32_t lastDhtOkAt = 0;
bool haveDht = false;
uint8_t dhtFailStreak = 0;

uint16_t readOversampled(uint8_t pin) {
  uint32_t acc = 0;
  for (int i = 0; i < ADC_OVERSAMPLE; ++i) acc += analogRead(pin);
  return static_cast<uint16_t>((acc + ADC_OVERSAMPLE / 2) / ADC_OVERSAMPLE);
}

void readDht(uint32_t now) {
  // force=true: we do our own rate limiting; the library would otherwise cache.
  const float t = dht.readTemperature(false, true);
  const float h = dht.readHumidity(false);  // reuses the frame read just above
  const bool ok = !isnan(t) && !isnan(h) && t >= -20 && t <= 80 && h >= 0 && h <= 100;
  if (ok) {
    lastT = t;
    lastH = h;
    lastDhtOkAt = now;
    haveDht = true;
    if (dhtFailStreak >= 3) LOGI(TAG, "DHT11 recovered: %.1f C %.0f %%", t, h);
    dhtFailStreak = 0;
    LOGD(TAG, "DHT11 %.1f C %.0f %%", t, h);
  } else if (dhtFailStreak < 255) {
    ++dhtFailStreak;
    if (dhtFailStreak == 3) LOGW(TAG, "DHT11 read failing (check wiring on GPIO %u)", pins::DHT);
  }
}

}  // namespace

void begin() {
  analogReadResolution(12);
  analogSetPinAttenuation(pins::MQ135_ADC, ADC_11db);
  analogSetPinAttenuation(pins::MQ4_ADC, ADC_11db);
  pinMode(pins::MQ135_ADC, INPUT);
  pinMode(pins::MQ4_ADC, INPUT);
  pinMode(pins::GAS_TRIGGER, INPUT_PULLUP);  // module D0 is open-collector on most boards
  dht.begin();
  const uint32_t now = millis();
  nextSampleAt = now;
  nextDhtAt = now + DHT_MIN_INTERVAL_MS;  // DHT11 needs ~1 s after power-up
}

void tick(uint32_t now) {
  if (static_cast<int32_t>(now - nextSampleAt) >= 0) {
    nextSampleAt = now + SAMPLE_PERIOD_MS;
    last135 = readOversampled(pins::MQ135_ADC);
    last4 = readOversampled(pins::MQ4_ADC);
    triggerNow = digitalRead(pins::GAS_TRIGGER) == LOW;
    sum135 += last135;
    sum4 += last4;
    ++nSamples;
    triggerSeen |= triggerNow;
  }
  if (static_cast<int32_t>(now - nextDhtAt) >= 0) {
    nextDhtAt = now + DHT_MIN_INTERVAL_MS;
    readDht(now);
  }
}

bool takeWindow(Window& out) {
  if (nSamples == 0) return false;
  out.mq135_adc = static_cast<uint16_t>((sum135 + nSamples / 2) / nSamples);
  out.mq4_adc = static_cast<uint16_t>((sum4 + nSamples / 2) / nSamples);
  out.gas_trigger = triggerSeen;
  out.samples = nSamples;
  resetWindow();
  return true;
}

void resetWindow() {
  sum135 = sum4 = 0;
  nSamples = 0;
  triggerSeen = false;
}

uint16_t lastMq135() { return last135; }
uint16_t lastMq4() { return last4; }
bool gasTriggerNow() { return triggerNow; }

bool dhtHealthy() { return haveDht && millis() - lastDhtOkAt < DHT_STALE_MS; }

bool climate(float& temperature_c, float& humidity_pct) {
  if (!dhtHealthy()) return false;
  temperature_c = lastT;
  humidity_pct = lastH;
  return true;
}

}  // namespace sensors
