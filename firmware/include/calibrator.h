// Non-blocking clean-air baseline capture: one averaged sample per second for
// BASELINE_SAMPLES seconds, then range + stability checks.
#pragma once
#include <stdint.h>

#include "types.h"

class Calibrator {
 public:
  enum class Result : uint8_t { Running, Done, Failed };

  void start(uint32_t now);
  Result tick(uint32_t now);  // call every loop pass while calibrating

  uint16_t samplesTaken() const { return n_; }
  const Baseline& baseline() const { return result_; }
  const char* failReason() const { return reason_; }

 private:
  uint32_t nextAt_ = 0;
  uint16_t n_ = 0;
  uint32_t sum135_ = 0, sum4_ = 0;
  uint16_t min135_ = 0, max135_ = 0, min4_ = 0, max4_ = 0;
  float sumT_ = 0, sumH_ = 0;
  uint16_t nClimate_ = 0;
  Baseline result_{};
  const char* reason_ = "";
};
