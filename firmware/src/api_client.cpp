#include "api_client.h"

#include <Arduino.h>
#include <ArduinoJson.h>
#include <HTTPClient.h>
#include <WiFi.h>
#include <WiFiClientSecure.h>
#include <esp_task_wdt.h>
#include <math.h>

#include "app_config.h"
#include "payload.h"

namespace api {
namespace {

constexpr const char* TAG = "api";
constexpr const char* kUrlSingle = API_BASE_URL "/api/v1/ingest";
constexpr const char* kUrlBatch = API_BASE_URL "/api/v1/ingest/batch";
constexpr size_t kBodyCap = payload::bodyCapacity(BATCH_MAX);
constexpr uint32_t kTaskStack = 12288;          // mbedTLS handshake needs a deep stack
constexpr UBaseType_t kTaskPriority = 1;
constexpr BaseType_t kTaskCore = 0;             // same core as WiFi; loop() runs on core 1

QueueHandle_t requestQ = nullptr;  // carries a 1-byte token; data lives in `request`
QueueHandle_t resultQ = nullptr;
volatile bool inFlight = false;
uint32_t bootId = 0;

// Owned by the main loop while !inFlight, by the network task while inFlight.
struct {
  Reading items[BATCH_MAX];
  size_t count;
  bool includesNewest;
} request;

char body[kBodyCap];  // static: no large stack or heap allocation per request

WiFiClient* client = nullptr;  // WiFiClientSecure when API_BASE_URL is https://
HTTPClient http;

// FastAPI errors: {"detail": "text"} or {"detail": [{"loc": [...], "msg": "..."}]}
void logErrorDetail(int code, const String& reply) {
  JsonDocument doc;
  if (deserializeJson(doc, reply)) {
    LOGW(TAG, "HTTP %d: %.120s", code, reply.c_str());
    return;
  }
  JsonVariant d = doc["detail"];
  if (d.is<const char*>()) {
    LOGW(TAG, "HTTP %d: %s", code, d.as<const char*>());
  } else if (d.is<JsonArray>() && d.size() > 0) {
    JsonVariant first = d[0];
    JsonArray loc = first["loc"];
    const char* field = loc.isNull() ? "?" : (loc[loc.size() - 1] | "?");
    LOGW(TAG, "HTTP %d: field '%s': %s (%u issue(s))", code, field, first["msg"] | "?",
         (unsigned)d.size());
  } else {
    LOGW(TAG, "HTTP %d: %.120s", code, reply.c_str());
  }
}

void logTlsError() {
  if (!kUseTls) return;
  char buf[96];
  const int e = static_cast<WiFiClientSecure*>(client)->lastError(buf, sizeof buf);
  if (e != 0) LOGW(TAG, "TLS error %d: %s", e, buf);
}

UploadResult doPost(const Reading* items, size_t n, bool includesNewest) {
  UploadResult res{};
  res.status = NetStatus::Unreachable;
  res.count = static_cast<uint8_t>(n);
  res.batch = n > 1;
  res.includes_newest = includesNewest;
  for (size_t i = 0; i < n; ++i) res.max_seq = max(res.max_seq, items[i].seq);
  const uint32_t t0 = millis();

  if (WiFi.status() != WL_CONNECTED) {
    res.status = NetStatus::NoWifi;
    return res;
  }

  const size_t len = payload::buildBody(items, n, res.batch, millis(), bootId, body, sizeof body);
  if (len == 0) {
    LOGE(TAG, "request body does not fit (%u readings)", (unsigned)n);
    res.status = NetStatus::Rejected;
    return res;
  }
  const char* url = res.batch ? kUrlBatch : kUrlSingle;
  LOGD(TAG, "POST %s (%u reading(s), %u bytes)", url, (unsigned)n, (unsigned)len);

  if (!http.begin(*client, url)) {
    LOGE(TAG, "cannot parse URL %s", url);
    return res;
  }
  http.setReuse(true);  // keep-alive: avoid a TLS handshake on every reading
  http.setConnectTimeout(HTTP_CONNECT_TIMEOUT_MS);
  http.setTimeout(HTTP_TIMEOUT_MS);
  http.setUserAgent(FIRMWARE_VERSION);
  http.addHeader("Content-Type", "application/json");
  http.addHeader("X-Device-Key", DEVICE_KEY);

  const int code = http.POST(reinterpret_cast<uint8_t*>(body), len);
  res.http_code = code;
  String reply;
  if (code > 0) reply = http.getString();
  http.end();
  res.duration_ms = millis() - t0;

  if (code <= 0) {
    LOGW(TAG, "request failed: %s (%lu ms)", HTTPClient::errorToString(code).c_str(),
         (unsigned long)res.duration_ms);
    logTlsError();
    client->stop();  // start from a clean connection next time
    return res;
  }

  switch (code) {
    case 200:
      res.status = payload::parseResponse(reply.c_str(), res) ? NetStatus::Ok : NetStatus::ServerError;
      if (res.status == NetStatus::Ok) {
        LOGI(TAG, "%s %u: %s %.0f%% shelf %.1f d%s%s%s (%lu ms)", res.batch ? "batch" : "sent",
             (unsigned)n, freshnessName(res.verdict.freshness), res.verdict.confidence * 100,
             res.verdict.shelf_life_days, res.verdict.alert ? " ALERT" : "",
             res.verdict.recording ? " REC" : "", res.duplicates ? " (dup)" : "",
             (unsigned long)res.duration_ms);
      }
      break;
    case 401:
      res.status = NetStatus::AuthFailed;
      LOGE(TAG, "401: device key rejected - check DEVICE_KEY in config.h");
      break;
    case 403:
      res.status = NetStatus::DeviceDisabled;
      LOGE(TAG, "403: device is disabled in the dashboard");
      break;
    case 503:
      res.status = NetStatus::ModelUnavailable;
      logErrorDetail(code, reply);
      break;
    default:
      res.status = (code >= 400 && code < 500) ? NetStatus::Rejected : NetStatus::ServerError;
      logErrorDetail(code, reply);
      break;
  }
  if (res.status != NetStatus::Ok) client->stop();
  return res;
}

void netTask(void*) {
  esp_task_wdt_add(nullptr);
  for (;;) {
    uint8_t token;
    if (xQueueReceive(requestQ, &token, pdMS_TO_TICKS(1000)) == pdTRUE) {
      const UploadResult res = doPost(request.items, request.count, request.includesNewest);
      xQueueOverwrite(resultQ, &res);
    }
    esp_task_wdt_reset();
  }
}

}  // namespace

bool begin(uint32_t id) {
  bootId = id;
  if (kUseTls) {
    auto* secure = new WiFiClientSecure();
#if ALLOW_INSECURE_TLS
    if (cfgcheck::isEmpty(ROOT_CA_PEM)) {
      secure->setInsecure();
      LOGW(TAG, "!!! TLS certificate verification DISABLED (ALLOW_INSECURE_TLS) - dev only !!!");
    } else {
      secure->setCACert(ROOT_CA_PEM);
    }
#else
    secure->setCACert(ROOT_CA_PEM);
#endif
    secure->setHandshakeTimeout(TLS_HANDSHAKE_TIMEOUT_S);
    client = secure;
  } else {
    client = new WiFiClient();
    LOGW(TAG, "using plain HTTP (no TLS) - fine on a trusted LAN only");
  }

  requestQ = xQueueCreate(1, sizeof(uint8_t));
  resultQ = xQueueCreate(1, sizeof(UploadResult));
  if (!requestQ || !resultQ) {
    LOGE(TAG, "queue allocation failed");
    return false;
  }
  if (xTaskCreatePinnedToCore(netTask, "net", kTaskStack, nullptr, kTaskPriority, nullptr,
                              kTaskCore) != pdPASS) {
    LOGE(TAG, "network task creation failed");
    return false;
  }
  LOGI(TAG, "endpoint %s (boot id %08lx)", kUrlSingle, (unsigned long)bootId);
  return true;
}

bool submit(const Reading* readings, size_t count, bool includesNewest) {
  if (inFlight || requestQ == nullptr || count == 0 || count > BATCH_MAX) return false;
  memcpy(request.items, readings, count * sizeof(Reading));
  request.count = count;
  request.includesNewest = includesNewest;
  inFlight = true;
  const uint8_t token = 1;
  if (xQueueSend(requestQ, &token, 0) != pdTRUE) {
    inFlight = false;
    return false;
  }
  return true;
}

bool poll(UploadResult& out) {
  if (resultQ == nullptr || xQueueReceive(resultQ, &out, 0) != pdTRUE) return false;
  inFlight = false;
  return true;
}

bool busy() { return inFlight; }

}  // namespace api
