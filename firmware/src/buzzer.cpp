#include "buzzer.h"

#include <Arduino.h>

#include "app_config.h"

namespace buzzer {
namespace {

// Durations in ms, alternating ON, OFF, ON, OFF ... ; terminated by 0.
constexpr uint16_t kStartup[] = {80, 80, 80, 0};
constexpr uint16_t kAck[] = {30, 0};
constexpr uint16_t kMedium[] = {150, 0};
constexpr uint16_t kAlert[] = {90, 90, 90, 0};
constexpr uint16_t kCalDone[] = {100, 100, 400, 0};
constexpr uint16_t kError[] = {700, 0};
constexpr uint16_t kNewBatch[] = {40, 50, 40, 50, 40, 0};
// Spoiled alarm: 3 beeps then a 2 s pause, repeated.
constexpr uint16_t kAlarm[] = {200, 150, 200, 150, 200, 2000, 0};

const uint16_t* cuePattern(Cue c) {
  switch (c) {
    case Cue::Startup: return kStartup;
    case Cue::Ack: return kAck;
    case Cue::Medium: return kMedium;
    case Cue::Alert: return kAlert;
    case Cue::CalDone: return kCalDone;
    case Cue::Error: return kError;
    case Cue::NewBatch: return kNewBatch;
  }
  return kAck;
}

const uint16_t* pattern = nullptr;  // currently playing
bool playingAlarm = false;
uint8_t step = 0;
uint32_t stepStart = 0;
bool alarmWanted = false;

void output(bool on) { digitalWrite(pins::BUZZER, on ? HIGH : LOW); }

void startPattern(const uint16_t* p, bool isAlarm, uint32_t now) {
  pattern = p;
  playingAlarm = isAlarm;
  step = 0;
  stepStart = now;
  output(true);
}

void stopPattern() {
  pattern = nullptr;
  playingAlarm = false;
  output(false);
}

}  // namespace

void begin() {
  pinMode(pins::BUZZER, OUTPUT);
  output(false);
}

void play(Cue cue) { startPattern(cuePattern(cue), false, millis()); }

void setAlarm(bool on) {
  if (on == alarmWanted) return;
  alarmWanted = on;
  if (on && pattern == nullptr) startPattern(kAlarm, true, millis());
  if (!on && playingAlarm) stopPattern();
}

bool alarmOn() { return alarmWanted; }

void tick(uint32_t now) {
  if (pattern == nullptr) {
    if (alarmWanted) startPattern(kAlarm, true, now);
    return;
  }
  if (now - stepStart < pattern[step]) return;
  stepStart = now;
  ++step;
  if (pattern[step] == 0) {  // end of pattern
    if (playingAlarm && alarmWanted) {
      startPattern(kAlarm, true, now);
    } else {
      stopPattern();  // the alarm (if wanted) restarts on the next tick
    }
    return;
  }
  output(step % 2 == 0);  // even steps are ON
}

}  // namespace buzzer
