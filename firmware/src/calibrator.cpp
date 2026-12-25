#include "calibrator.h"

#include <Arduino.h>

#include "app_config.h"
#include "baseline_store.h"
#include "sensors.h"

namespace {
constexpr const char* TAG = "calib";
}

void Calibrator::start(uint32_t now) {
  *this = Calibrator{};
  nextAt_ = now + 1000;
  sensors::resetWindow();
  LOGI(TAG, "capturing clean-air baseline (%d samples)", BASELINE_SAMPLES);
}

Calibrator::Result Calibrator::tick(uint32_t now) {
  if (static_cast<int32_t>(now - nextAt_) < 0) return Result::Running;
  nextAt_ += 1000;

  sensors::Window w{};
  if (sensors::takeWindow(w)) {
    if (n_ == 0) {
      min135_ = max135_ = w.mq135_adc;
      min4_ = max4_ = w.mq4_adc;
    }
    sum135_ += w.mq135_adc;
    sum4_ += w.mq4_adc;
    min135_ = min(min135_, w.mq135_adc);
    max135_ = max(max135_, w.mq135_adc);
    min4_ = min(min4_, w.mq4_adc);
    max4_ = max(max4_, w.mq4_adc);
    ++n_;
    float t, h;
    if (sensors::climate(t, h)) {
      sumT_ += t;
      sumH_ += h;
      ++nClimate_;
    }
    LOGD(TAG, "sample %u: MQ135=%u MQ4=%u", n_, w.mq135_adc, w.mq4_adc);
  }
  if (n_ < BASELINE_SAMPLES) return Result::Running;

  result_.mq135_adc = static_cast<uint16_t>((sum135_ + n_ / 2) / n_);
  result_.mq4_adc = static_cast<uint16_t>((sum4_ + n_ / 2) / n_);
  result_.temperature_c = nClimate_ ? sumT_ / nClimate_ : NAN;
  result_.humidity_pct = nClimate_ ? sumH_ / nClimate_ : NAN;

  const char* why = nullptr;
  if (!baseline_store::validate(result_.mq135_adc, result_.mq4_adc, &why)) {
    reason_ = why;
  } else if (max135_ - min135_ > BASELINE_MAX_SPREAD_ADC || max4_ - min4_ > BASELINE_MAX_SPREAD_ADC) {
    reason_ = "Air not stable";
  } else if (!baseline_store::save(result_)) {
    reason_ = "NVS save failed";
  }
  if (*reason_) {
    LOGW(TAG, "calibration failed: %s (MQ135 %u..%u, MQ4 %u..%u)", reason_, min135_, max135_, min4_,
         max4_);
    result_.valid = false;
    return Result::Failed;
  }
  result_.valid = true;
  LOGI(TAG, "baseline OK: MQ135=%u (spread %u) MQ4=%u (spread %u)", result_.mq135_adc,
       max135_ - min135_, result_.mq4_adc, max4_ - min4_);
  return Result::Done;
}
