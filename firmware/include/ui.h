// Composes the 16x2 LCD screens from a snapshot of the application state.
// Pure presentation: no side effects other than writing to the display.
#pragma once
#include <stdint.h>

#include "types.h"
#include "wifi_manager.h"

namespace ui {

enum class Screen : uint8_t { Boot, Warmup, CalPrompt, Calibrating, CalFailed, Running };

struct Model {
  Screen screen = Screen::Boot;
  uint32_t now = 0;

  // Warm-up / calibration
  uint32_t countdownS = 0;      // warm-up or prompt seconds left, or CalFailed auto-retry
  uint16_t calSamples = 0;
  const char* calFailReason = "";
  bool haveOldBaseline = false;
  bool calQueued = false;       // long press during warm-up
  uint32_t buttonHeldMs = 0;    // >0 while BOOT is held (long-press progress)
  bool newBatchBanner = false;  // ~2 s after a BOOT double-press

  // Running data
  bool haveVerdict = false;
  Verdict verdict;
  uint32_t verdictAgeMs = 0;
  bool alarmMuted = false;
  bool haveClimate = false;
  float temperatureC = 0, humidityPct = 0;
  uint16_t mq135 = 0, mq4 = 0;
  bool gasTrigger = false;
  Baseline baseline;

  // Connectivity
  wifi_mgr::State wifi = wifi_mgr::State::Connecting;
  int rssi = 0;
  uint32_t wifiRetryMs = 0;
  NetStatus net = NetStatus::Idle;
  int httpCode = 0;
  uint16_t queued = 0;          // readings waiting in the offline queue
};

void render(const Model& m);
void nextPage();  // manual page advance (short press when no alarm)

}  // namespace ui
