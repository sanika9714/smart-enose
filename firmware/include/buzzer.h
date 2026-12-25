// Non-blocking active-buzzer driver.
//
// Two layers:
//  * a repeating ALARM (spoiled fruit) that sounds until setAlarm(false);
//  * one-shot CUES (chirps, error tone) that briefly interrupt the alarm and
//    then hand back to it.
// Each pattern is a list of on/off durations stepped by tick() using millis().
#pragma once
#include <stdint.h>

namespace buzzer {

enum class Cue : uint8_t {
  Startup,      // 2 short beeps at boot
  Ack,          // tiny tick: button action accepted
  Medium,       // single chirp: freshness changed to Medium
  Alert,        // double chirp: server raised an alert
  CalDone,      // short-long: calibration saved
  Error,        // one long low beep: new error condition
  NewBatch,     // three quick ticks: new fruit batch marked
};

void begin();
void tick(uint32_t now);
void play(Cue cue);
void setAlarm(bool on);
bool alarmOn();

}  // namespace buzzer
