// Clean-air baseline persisted in NVS (Preferences), so a reboot with fruit in
// the chamber reuses the real clean-air reference instead of capturing a
// polluted one.
#pragma once
#include <stdint.h>

#include "types.h"

namespace baseline_store {

// Loads and validates the stored baseline. Returns false if none / invalid.
bool load(Baseline& out);
bool save(const Baseline& b);
void clear();

// Range check for a candidate baseline. On failure sets *reason to a short,
// LCD-safe (<=16 chars) explanation.
bool validate(uint16_t mq135_adc, uint16_t mq4_adc, const char** reason);

}  // namespace baseline_store
