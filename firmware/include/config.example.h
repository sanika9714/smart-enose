// =============================================================================
// Smart E-Nose — device configuration (EXAMPLE)
//
//   1. Copy this file to include/config.h   (config.h is git-ignored)
//   2. Fill in your WiFi, server URL and the device key from the dashboard
//   3. Build and flash:  pio run -t upload
//
// Never commit config.h: it holds your WiFi password and the device's secret key.
// =============================================================================
#pragma once

// Marks this as the Smart E-Nose config (the toolchain ships an unrelated
// config.h). Bumped when the set of settings changes incompatibly.
#define ENOSE_CONFIG_VERSION 1

// ---- WiFi (2.4 GHz only — the ESP32 cannot join 5 GHz networks) -------------
#define WIFI_SSID      "your-wifi-name"
#define WIFI_PASSWORD  "your-wifi-password"

// ---- Server ------------------------------------------------------------------
// Base URL of the Smart E-Nose backend, WITHOUT a trailing slash and without
// /api/v1. The firmware posts to  API_BASE_URL "/api/v1/ingest".
//   Local LAN testing : "http://192.168.1.100:8000"   (plain HTTP, no TLS)
//   Production        : "https://enose.example.com"    (needs ROOT_CA_PEM below)
#define API_BASE_URL   "http://192.168.1.100:8000"

// Device key, shown ONCE when an admin adds the device in the dashboard
// (Devices -> Add device). Looks like "enk_...". Treat it like a password.
#define DEVICE_KEY     "enk_paste_your_device_key_here"

// Fruit in the chamber: "Orange", "Lemon" or "Sweet lime".
// Leave empty ("") to use the fruit configured for this device in the dashboard.
#define DEVICE_FRUIT   ""

// ---- TLS (only used when API_BASE_URL starts with https://) -----------------
// Root CA certificate (PEM) that signed your server's certificate chain.
// For Let's Encrypt this is "ISRG Root X1": https://letsencrypt.org/certs/isrgrootx1.pem
// Paste it as a raw string literal, e.g.
//   #define ROOT_CA_PEM R"PEM(
//   -----BEGIN CERTIFICATE-----
//   MIIFazCCA1OgAwIBAgIRAIIQz7DSQONZRGPgu2OCiwAwDQYJKoZIhvcNAQELBQAw
//   ...
//   -----END CERTIFICATE-----
//   )PEM"
#define ROOT_CA_PEM    ""

// !!! DEVELOPMENT ONLY !!!
// 1 = accept ANY server certificate over https (no CA check). Traffic is
// encrypted but anyone on the network path can impersonate the server and steal
// the device key. Never ship a device with this set to 1.
#define ALLOW_INSECURE_TLS 0

// ---- Timing ------------------------------------------------------------------
#define SEND_INTERVAL_MS    10000   // one reading every 10 s (min 2000)
#define WARMUP_COLD_S       60      // MQ heater warm-up after power-on
#define WARMUP_WARM_S       10      // warm-up after a reset with power kept on
#define CAL_PROMPT_S        15      // time to empty the chamber before calibration
#define BASELINE_SAMPLES    30      // 1 sample/s while capturing clean-air baseline

// ---- Offline queue -------------------------------------------------------------
// Readings taken while WiFi or the server is down wait in RAM and are uploaded
// (oldest first, with their real timestamps) once the connection is back.
// RAM only: a power cut loses the queue, but flash is never worn out.
#define QUEUE_CAPACITY      180     // 180 x SEND_INTERVAL_MS(10 s) = 30 min; oldest dropped when full
#define BATCH_MAX           25      // readings per upload request while catching up

// ---- Logging -----------------------------------------------------------------
// LOG_LEVEL_ERROR, LOG_LEVEL_WARN, LOG_LEVEL_INFO or LOG_LEVEL_DEBUG
#define LOG_LEVEL      LOG_LEVEL_INFO
