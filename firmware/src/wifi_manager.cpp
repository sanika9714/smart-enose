#include "wifi_manager.h"

#include <WiFi.h>

#include "app_config.h"

namespace wifi_mgr {
namespace {

constexpr const char* TAG = "wifi";
constexpr uint32_t BACKOFF_MIN_MS = 2000;

State st = State::Waiting;
uint32_t attemptStart = 0;
uint32_t retryAt = 0;
uint32_t backoffMs = BACKOFF_MIN_MS;
uint16_t attempt = 0;

void startAttempt(uint32_t now) {
  ++attempt;
  LOGI(TAG, "connecting to \"%s\" (attempt %u)", WIFI_SSID, attempt);
  WiFi.disconnect(false, false);
  WiFi.begin(WIFI_SSID, WIFI_PASSWORD);
  st = State::Connecting;
  attemptStart = now;
}

const char* statusText(wl_status_t s) {
  switch (s) {
    case WL_NO_SSID_AVAIL: return "SSID not found";
    case WL_CONNECT_FAILED: return "connect failed (password?)";
    case WL_CONNECTION_LOST: return "connection lost";
    case WL_DISCONNECTED: return "disconnected";
    default: return "timeout";
  }
}

}  // namespace

void begin() {
  char host[24];
  snprintf(host, sizeof host, "enose-%06llx", ESP.getEfuseMac() & 0xFFFFFFULL);
  WiFi.persistent(false);  // don't wear flash by storing credentials on every boot
  WiFi.setHostname(host);
  WiFi.mode(WIFI_STA);
  WiFi.setAutoReconnect(false);  // reconnects are handled here, with back-off
  LOGI(TAG, "hostname %s, MAC %s", host, WiFi.macAddress().c_str());
  startAttempt(millis());
}

void tick(uint32_t now) {
  const wl_status_t s = WiFi.status();
  switch (st) {
    case State::Connecting:
      if (s == WL_CONNECTED) {
        st = State::Connected;
        backoffMs = BACKOFF_MIN_MS;
        attempt = 0;
        LOGI(TAG, "connected: IP %s, RSSI %d dBm", WiFi.localIP().toString().c_str(), WiFi.RSSI());
      } else if (now - attemptStart >= WIFI_CONNECT_TIMEOUT_MS ||
                 (s == WL_CONNECT_FAILED && now - attemptStart > 3000)) {
        WiFi.disconnect(false, false);
        st = State::Waiting;
        retryAt = now + backoffMs;
        LOGW(TAG, "attempt failed: %s; retry in %lu s", statusText(s),
             (unsigned long)(backoffMs / 1000));
        backoffMs = min<uint32_t>(backoffMs * 2, WIFI_BACKOFF_MAX_MS);
      }
      break;
    case State::Connected:
      if (s != WL_CONNECTED) {
        LOGW(TAG, "link lost (%s)", statusText(s));
        startAttempt(now);
      }
      break;
    case State::Waiting:
      if (static_cast<int32_t>(now - retryAt) >= 0) startAttempt(now);
      break;
  }
}

State state() { return st; }
bool connected() { return st == State::Connected; }
int rssi() { return connected() ? WiFi.RSSI() : 0; }
uint32_t retryInMs(uint32_t now) {
  return st == State::Waiting && static_cast<int32_t>(retryAt - now) > 0 ? retryAt - now : 0;
}

}  // namespace wifi_mgr
