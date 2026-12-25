// Debounced push button with short-press and long-press events (BOOT button).
//   short press : released after < SHORT_MAX_MS
//   long press  : fires once while still held, at LONG_PRESS_MS
//   releasing between the two does nothing (lets the user change their mind)
#pragma once
#include <stdint.h>

class Button {
 public:
  static constexpr uint32_t DEBOUNCE_MS = 30;
  static constexpr uint32_t SHORT_MAX_MS = 1000;

  explicit Button(uint8_t pin, uint32_t longPressMs) : pin_(pin), longMs_(longPressMs) {}
  void begin();
  void tick(uint32_t now);

  bool takeShortPress();  // true once per event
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
  bool shortEvt_ = false;
  bool longEvt_ = false;
};
