// Central configuration: pulls in the user's config.h, fills in defaults for
// anything optional, defines the (fixed) hardware pin map and checks values at
// compile time so a bad config fails the build instead of misbehaving on the bench.
#pragma once

#include "log.h"  // LOG_LEVEL_* names used by config.h

// Quoted include: include/config.h (next to this file) wins if it exists. The
// toolchain also ships an unrelated <config.h>, hence the ENOSE_CONFIG_VERSION check.
#if __has_include("config.h")
#include "config.h"
#endif
#ifndef ENOSE_CONFIG_VERSION
#error "Missing firmware/include/config.h. Copy include/config.example.h to include/config.h and fill in WIFI_SSID, WIFI_PASSWORD, API_BASE_URL and DEVICE_KEY (see firmware/README.md)."
#else  // rest of this file only makes sense with a real config

#if ENOSE_CONFIG_VERSION != 1
#error "config.h is from an older firmware version: re-copy include/config.example.h and re-enter your values."
#endif

#include <stdint.h>

#define FIRMWARE_SEMVER "2.0.0"
#define FIRMWARE_VERSION "enose-fw/" FIRMWARE_SEMVER  // sent with every reading

// ---------------------------------------------------------------------------
// Required settings
// ---------------------------------------------------------------------------
#if !defined(WIFI_SSID) || !defined(WIFI_PASSWORD)
#error "config.h must define WIFI_SSID and WIFI_PASSWORD"
#endif
#ifndef API_BASE_URL
#error "config.h must define API_BASE_URL, e.g. \"https://enose.example.com\""
#endif
#ifndef DEVICE_KEY
#error "config.h must define DEVICE_KEY (issued in the dashboard under Devices)"
#endif

// ---------------------------------------------------------------------------
// Optional settings (defaults)
// ---------------------------------------------------------------------------
#ifndef DEVICE_FRUIT
#define DEVICE_FRUIT ""
#endif
#ifndef ROOT_CA_PEM
#define ROOT_CA_PEM ""
#endif
#ifndef ALLOW_INSECURE_TLS
#define ALLOW_INSECURE_TLS 0
#endif
#ifndef SEND_INTERVAL_MS
#define SEND_INTERVAL_MS 10000
#endif
#ifndef WARMUP_COLD_S
#define WARMUP_COLD_S 60
#endif
#ifndef WARMUP_WARM_S
#define WARMUP_WARM_S 10
#endif
#ifndef CAL_PROMPT_S
#define CAL_PROMPT_S 15
#endif
#ifndef BASELINE_SAMPLES
#define BASELINE_SAMPLES 30
#endif

// Advanced tuning (override in config.h only if you know why)
#ifndef ADC_OVERSAMPLE
#define ADC_OVERSAMPLE 16            // ADC reads averaged per sample tick
#endif
#ifndef SAMPLE_PERIOD_MS
#define SAMPLE_PERIOD_MS 100         // sample tick; readings average all ticks in a window
#endif
#ifndef DHT_MIN_INTERVAL_MS
#define DHT_MIN_INTERVAL_MS 2000     // DHT11 must not be read faster than every 2 s
#endif
#ifndef DHT_STALE_MS
#define DHT_STALE_MS 30000           // last good DHT value is used for up to 30 s
#endif
#ifndef BASELINE_MIN_ADC
#define BASELINE_MIN_ADC 50          // below: sensor unplugged / shorted
#endif
#ifndef BASELINE_MAX_ADC
#define BASELINE_MAX_ADC 4000        // above: saturated, not clean air
#endif
#ifndef BASELINE_MAX_SPREAD_ADC
#define BASELINE_MAX_SPREAD_ADC 300  // max-min during capture; larger = not settled
#endif
#ifndef LCD_PAGE_MS
#define LCD_PAGE_MS 3000
#endif
#ifndef LONG_PRESS_MS
#define LONG_PRESS_MS 3000
#endif
#ifndef HTTP_CONNECT_TIMEOUT_MS
#define HTTP_CONNECT_TIMEOUT_MS 5000
#endif
#ifndef HTTP_TIMEOUT_MS
#define HTTP_TIMEOUT_MS 8000
#endif
#ifndef TLS_HANDSHAKE_TIMEOUT_S
#define TLS_HANDSHAKE_TIMEOUT_S 10
#endif
#ifndef BACKOFF_MAX_MS
#define BACKOFF_MAX_MS 120000UL      // cap for retry back-off after failures
#endif
#ifndef AUTH_RETRY_MS
#define AUTH_RETRY_MS 600000UL       // 401/403: retry only every 10 min
#endif
#ifndef WIFI_CONNECT_TIMEOUT_MS
#define WIFI_CONNECT_TIMEOUT_MS 20000
#endif
#ifndef WIFI_BACKOFF_MAX_MS
#define WIFI_BACKOFF_MAX_MS 300000UL
#endif
#ifndef WDT_TIMEOUT_S
#define WDT_TIMEOUT_S 30             // must exceed the worst-case HTTPS request time
#endif
#ifndef QUEUE_CAPACITY
#define QUEUE_CAPACITY 180           // RAM offline queue: 180 x 10 s = 30 min of readings
#endif
#ifndef BATCH_MAX
#define BATCH_MAX 25                 // readings per /ingest/batch request (server max 100)
#endif
#ifndef VERDICT_STALE_MS
#define VERDICT_STALE_MS 120000UL    // verdict older than this is marked "old" on the LCD
#endif

// ---------------------------------------------------------------------------
// Hardware pin map (matches the existing board — do not change)
// ---------------------------------------------------------------------------
namespace pins {
constexpr uint8_t MQ135_ADC   = 34;  // ADC1_CH6, input only
constexpr uint8_t MQ4_ADC     = 35;  // ADC1_CH7, input only
constexpr uint8_t GAS_TRIGGER = 4;   // module D0, active LOW (digital only: ADC2 is busy with WiFi)
constexpr uint8_t DHT         = 5;
constexpr uint8_t BUZZER      = 2;   // active buzzer, HIGH = on
constexpr uint8_t I2C_SDA     = 21;
constexpr uint8_t I2C_SCL     = 22;
constexpr uint8_t BOOT_BUTTON = 0;   // on-board BOOT, active LOW
}  // namespace pins

constexpr uint8_t LCD_I2C_ADDR = 0x27;

// ---------------------------------------------------------------------------
// Compile-time checks
// ---------------------------------------------------------------------------
namespace cfgcheck {
constexpr bool startsWith(const char* s, const char* p) {
  return *p == '\0' ? true : (*s == *p && startsWith(s + 1, p + 1));
}
constexpr bool endsWithSlash(const char* s) {
  return *s == '\0' ? false : (s[1] == '\0' ? *s == '/' : endsWithSlash(s + 1));
}
constexpr bool isEmpty(const char* s) { return *s == '\0'; }
constexpr bool strEq(const char* a, const char* b) {
  return *a != *b ? false : (*a == '\0' ? true : strEq(a + 1, b + 1));
}
}  // namespace cfgcheck

constexpr bool kUseTls = cfgcheck::startsWith(API_BASE_URL, "https://");

static_assert(kUseTls || cfgcheck::startsWith(API_BASE_URL, "http://"),
              "API_BASE_URL must start with http:// or https://");
static_assert(!cfgcheck::endsWithSlash(API_BASE_URL),
              "API_BASE_URL must not end with '/'");
static_assert(!kUseTls || !cfgcheck::isEmpty(ROOT_CA_PEM) || ALLOW_INSECURE_TLS,
              "API_BASE_URL is https:// but ROOT_CA_PEM is empty. Paste the server's root CA "
              "into config.h (or, for development only, set ALLOW_INSECURE_TLS 1).");
static_assert(!cfgcheck::isEmpty(WIFI_SSID), "WIFI_SSID is empty");
static_assert(!cfgcheck::isEmpty(DEVICE_KEY), "DEVICE_KEY is empty");
static_assert(cfgcheck::isEmpty(DEVICE_FRUIT) || cfgcheck::strEq(DEVICE_FRUIT, "Orange") ||
                  cfgcheck::strEq(DEVICE_FRUIT, "Lemon") ||
                  cfgcheck::strEq(DEVICE_FRUIT, "Sweet lime"),
              "DEVICE_FRUIT must be \"\", \"Orange\", \"Lemon\" or \"Sweet lime\"");
static_assert(SEND_INTERVAL_MS >= 2000, "SEND_INTERVAL_MS must be at least 2000");
static_assert(BASELINE_SAMPLES >= 5 && BASELINE_SAMPLES <= 600, "BASELINE_SAMPLES out of range");
static_assert(ADC_OVERSAMPLE >= 1 && ADC_OVERSAMPLE <= 256, "ADC_OVERSAMPLE out of range");
static_assert(QUEUE_CAPACITY >= 1 && QUEUE_CAPACITY <= 1000, "QUEUE_CAPACITY out of range");
static_assert(BATCH_MAX >= 1 && BATCH_MAX <= 50, "BATCH_MAX must be 1..50 (keeps request bodies small)");
static_assert(WDT_TIMEOUT_S * 1000 >
                  HTTP_CONNECT_TIMEOUT_MS + HTTP_TIMEOUT_MS + TLS_HANDSHAKE_TIMEOUT_S * 1000,
              "WDT_TIMEOUT_S is shorter than a worst-case HTTP request");

#if ALLOW_INSECURE_TLS
#warning "ALLOW_INSECURE_TLS is enabled: server certificates are NOT verified. Development only!"
#endif

#endif  // ENOSE_CONFIG_VERSION
