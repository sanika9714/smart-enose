// Debounced push button with short, double and long-press events (BOOT button).
//   short press  : released after < SHORT_MAX_MS, and no second press follows
//                  within DOUBLE_GAP_MS (so a single press is reported ~0.6 s
//                  after release, once it is clear it was not a double press)
//   double press : two short presses, the second starting <= DOUBLE_GAP_MS
//                  after the first was released
//   long press   : fires once while still held, at the long-press threshold
//   releasing between short and long does nothing (lets the user change their mind)
#pragma once
#include <stdint.h>

class Button {
 public:
  static constexpr uint32_t DEBOUNCE_MS = 30;
  static constexpr uint32_t SHORT_MAX_MS = 1000;
  static constexpr uint32_t DOUBLE_GAP_MS = 600;

  explicit Button(uint8_t pin, uint32_t longPressMs) : pin_(pin), longMs_(longPressMs) {}
  void begin();
  void tick(uint32_t now);

  bool takeShortPress();  // each: true once per event
  bool takeDoublePress();
  bool takeLongPress();
  uint32_t heldMs(uint32_t now) const;  // 0 if not pressed / long press already fired

 private:
  uint8_t pin_;
  uint32_t longMs_;
  bool rawLast_ = false;
  bool pressed_ = false;
  bool longFired_ = false;
  uint32_t rawChangedAt_ = 0;
  uint32_t pressedAt_ = 0;
  bool pendingShort_ = false;   // first short press released, waiting for a second
  bool secondPress_ = false;    // second press of a possible double is in progress
  uint32_t releasedAt_ = 0;
  bool shortEvt_ = false;
  bool doubleEvt_ = false;
  bool longEvt_ = false;
};
