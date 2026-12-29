#include "button.h"

#include <Arduino.h>

void Button::begin() {
  pinMode(pin_, INPUT_PULLUP);
  rawLast_ = digitalRead(pin_) == LOW;
  pressed_ = rawLast_;
  longFired_ = pressed_;  // held through boot: ignore until released
  rawChangedAt_ = millis();
}

void Button::tick(uint32_t now) {
  const bool raw = digitalRead(pin_) == LOW;
  if (raw != rawLast_) {
    rawLast_ = raw;
    rawChangedAt_ = now;
  }
  if (raw != pressed_ && now - rawChangedAt_ >= DEBOUNCE_MS) {
    pressed_ = raw;
    if (pressed_) {  // press started
      pressedAt_ = now;
      longFired_ = false;
      secondPress_ = pendingShort_ && now - releasedAt_ <= DOUBLE_GAP_MS;
    } else {         // released
      const bool isShort = !longFired_ && now - pressedAt_ < SHORT_MAX_MS;
      if (secondPress_) {
        if (isShort) doubleEvt_ = true;
        pendingShort_ = false;  // a long/cancelled second press swallows the pair
        secondPress_ = false;
      } else if (isShort) {
        pendingShort_ = true;
        releasedAt_ = now;
      }
      longFired_ = false;
    }
  }
  if (pressed_ && !longFired_ && now - pressedAt_ >= longMs_) {
    longFired_ = true;
    longEvt_ = true;
    pendingShort_ = secondPress_ = false;
  }
  // No second press in time: it was a single short press.
  if (pendingShort_ && !secondPress_ && now - releasedAt_ > DOUBLE_GAP_MS) {
    pendingShort_ = false;
    shortEvt_ = true;
  }
}

bool Button::takeShortPress() {
  const bool e = shortEvt_;
  shortEvt_ = false;
  return e;
}

bool Button::takeDoublePress() {
  const bool e = doubleEvt_;
  doubleEvt_ = false;
  return e;
}

bool Button::takeLongPress() {
  const bool e = longEvt_;
  longEvt_ = false;
  return e;
}

uint32_t Button::heldMs(uint32_t now) const {
  return (pressed_ && !longFired_) ? now - pressedAt_ : 0;
}
