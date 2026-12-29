// Non-blocking WiFi station management with exponential back-off.
//   Connecting -> (connected) Connected -> (link lost) Connecting ...
//   Connecting -> (timeout)  Waiting (2 s, 4 s, 8 s ... WIFI_BACKOFF_MAX_MS) -> Connecting
#pragma once
#include <stdint.h>

namespace wifi_mgr {

enum class State : uint8_t { Connecting, Connected, Waiting };

void begin();
void tick(uint32_t now);
State state();
bool connected();
int rssi();                                // dBm, 0 when not connected
uint32_t retryInMs(uint32_t now);          // while Waiting

}  // namespace wifi_mgr
