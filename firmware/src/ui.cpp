#include "ui.h"

#include <Arduino.h>
#include <stdio.h>
#include <string.h>

#include "app_config.h"
#include "display.h"

namespace ui {
namespace {

enum Page : uint8_t { PAGE_VERDICT, PAGE_CLIMATE, PAGE_GAS, PAGE_STATUS };

// Normal rotation, and the rotation used while something is wrong (status page
// every other slot so the problem is never more than one page away).
constexpr Page kNormal[] = {PAGE_VERDICT, PAGE_CLIMATE, PAGE_GAS, PAGE_STATUS};
constexpr Page kProblem[] = {PAGE_STATUS, PAGE_VERDICT, PAGE_STATUS, PAGE_CLIMATE, PAGE_STATUS, PAGE_GAS};

uint8_t slot = 0;
uint32_t pageSince = 0;
bool lastProblem = false;

// Top-right status glyph shown on every screen:
//   *  online, last upload OK     ~  WiFi connecting / waiting
//   x  no WiFi                    !  server-side problem
char glyph(const Model& m) {
  if (m.wifi != wifi_mgr::State::Connected) return m.wifi == wifi_mgr::State::Connecting ? '~' : 'x';
  switch (m.net) {
    case NetStatus::Ok: return '*';
    case NetStatus::Idle: return ' ';
    default: return '!';
  }
}

void withGlyph(char* line, size_t cap, char g) {
  // Pad to 15 then put the glyph in column 16.
  size_t n = strnlen(line, cap);
  while (n < display::COLS - 1 && n + 1 < cap) line[n++] = ' ';
  if (n >= display::COLS - 1 && display::COLS < cap) {
    line[display::COLS - 1] = g;
    line[display::COLS] = '\0';
  }
}

bool hasProblem(const Model& m) {
  return m.wifi != wifi_mgr::State::Connected || !m.haveClimate ||
         (m.net != NetStatus::Ok && m.net != NetStatus::Idle);
}

// Writes `text` right-aligned into columns ..16 of `line` (padding as needed).
void rightAlign(char* line, size_t cap, const char* text) {
  const size_t tl = strlen(text);
  if (tl > display::COLS || display::COLS >= cap) return;
  size_t n = strnlen(line, cap);
  while (n < display::COLS) line[n++] = ' ';
  memcpy(line + display::COLS - tl, text, tl);
  line[display::COLS] = '\0';
}

void statusLines(const Model& m, char* l1, char* l2, size_t cap) {
  // Line 1: link state (left) + offline-queue length "Q:37" (right, when non-zero).
  if (m.wifi == wifi_mgr::State::Connected) {
    snprintf(l1, cap, "WiFi %ddB", max(m.rssi, -99));
  } else if (m.wifi == wifi_mgr::State::Connecting) {
    snprintf(l1, cap, "WiFi conn..");
  } else if (m.queued > 0) {
    snprintf(l1, cap, "No WiFi");
  } else {
    snprintf(l1, cap, "No WiFi retry%lus", (unsigned long)((m.wifiRetryMs + 999) / 1000));
  }
  // A single queued reading while online is just the one about to be sent.
  if (m.queued > 1 || (m.queued > 0 && m.net != NetStatus::Ok)) {
    char q[8];
    snprintf(q, sizeof q, "Q:%u", static_cast<unsigned>(min<uint16_t>(m.queued, 999)));
    rightAlign(l1, cap, q);
  }

  // Line 2: server / sensor state.
  if (!m.haveClimate) {
    snprintf(l2, cap, "DHT11 error");
    return;
  }
  switch (m.net) {
    case NetStatus::Idle: snprintf(l2, cap, "Not sent yet"); break;
    case NetStatus::Ok:
      if (m.queued > 1) snprintf(l2, cap, "Syncing backlog");
      else snprintf(l2, cap, "Server OK %s", m.verdict.recording ? "REC" : "");
      break;
    case NetStatus::NoWifi: snprintf(l2, cap, "Offline-queueing"); break;
    case NetStatus::Unreachable: snprintf(l2, cap, "Server unreach."); break;
    case NetStatus::AuthFailed: snprintf(l2, cap, "Check device key"); break;
    case NetStatus::DeviceDisabled: snprintf(l2, cap, "Device disabled"); break;
    case NetStatus::Rejected: snprintf(l2, cap, "Data rejected%d", m.httpCode); break;
    case NetStatus::ModelUnavailable: snprintf(l2, cap, "Model not ready"); break;
    case NetStatus::ServerError: snprintf(l2, cap, "Server err %d", m.httpCode); break;
  }
}

void runningPage(const Model& m, Page p, char* l1, char* l2, size_t cap) {
  switch (p) {
    case PAGE_VERDICT:
      if (!m.haveVerdict) {
        snprintf(l1, cap, "Evaluating...");
        snprintf(l2, cap, "Waiting verdict");
        break;
      }
      snprintf(l1, cap, "%-7s%3d%%%s", freshnessName(m.verdict.freshness),
               static_cast<int>(m.verdict.confidence * 100 + 0.5f), m.verdict.recording ? " REC" : "");
      if (m.alarmMuted) {
        snprintf(l2, cap, "Alarm muted");
      } else if (m.verdictAgeMs > VERDICT_STALE_MS) {
        snprintf(l2, cap, "Shelf %.1fd old", m.verdict.shelf_life_days);
      } else {
        snprintf(l2, cap, "Shelf ~%.1f days", m.verdict.shelf_life_days);
      }
      break;
    case PAGE_CLIMATE:
      if (m.haveClimate) {
        snprintf(l1, cap, "Temp  %5.1f%cC", m.temperatureC, display::DEGREE);
        snprintf(l2, cap, "Humid %5.0f %%", m.humidityPct);
      } else {
        snprintf(l1, cap, "Temp   --");
        snprintf(l2, cap, "DHT11 error");
      }
      break;
    case PAGE_GAS:
      snprintf(l1, cap, "MQ135%5u/%4u", m.mq135, m.baseline.mq135_adc);
      snprintf(l2, cap, "MQ4  %5u/%4u%c", m.mq4, m.baseline.mq4_adc, m.gasTrigger ? 'T' : ' ');
      break;
    case PAGE_STATUS:
      statusLines(m, l1, l2, cap);
      break;
  }
}

}  // namespace

void nextPage() {
  ++slot;
  pageSince = millis();
}

void render(const Model& m) {
  constexpr size_t CAP = 40;  // generous: display::show() truncates to 16
  char l1[CAP] = "";
  char l2[CAP] = "";
  const char g = glyph(m);

  // Long-press progress overrides everything.
  if (m.buttonHeldMs >= 700) {
    snprintf(l1, CAP, "Hold: calibrate");
    const uint32_t bars = min<uint32_t>(display::COLS, m.buttonHeldMs * display::COLS / LONG_PRESS_MS);
    for (uint32_t i = 0; i < display::COLS; ++i) l2[i] = i < bars ? '#' : '.';
    l2[display::COLS] = '\0';
    display::show(l1, l2);
    return;
  }

  if (m.newBatchBanner) {
    display::show("New batch", "Evaluating...");
    return;
  }

  const bool alt = (m.now / 2000) % 2;  // alternate secondary text every 2 s
  switch (m.screen) {
    case Screen::Boot:
      snprintf(l1, CAP, "Smart E-Nose");
      snprintf(l2, CAP, "Firmware %s", FIRMWARE_SEMVER);
      break;
    case Screen::Warmup:
      snprintf(l1, CAP, "Warming up");
      if (m.calQueued && alt) snprintf(l2, CAP, "Calib queued");
      else snprintf(l2, CAP, "MQ heaters %3lus", (unsigned long)m.countdownS);
      withGlyph(l1, CAP, g);
      break;
    case Screen::CalPrompt:
      snprintf(l1, CAP, "Empty chamber!");
      if (!alt) snprintf(l2, CAP, "Calib in %lus", (unsigned long)m.countdownS);
      else snprintf(l2, CAP, m.haveOldBaseline ? "BOOT=go hold=no" : "BOOT=start now");
      break;
    case Screen::Calibrating:
      snprintf(l1, CAP, "Calibrating");
      snprintf(l2, CAP, "Clean air %u/%d", m.calSamples, BASELINE_SAMPLES);
      withGlyph(l1, CAP, g);
      break;
    case Screen::CalFailed:
      snprintf(l1, CAP, "Calib failed!");
      if (!alt) snprintf(l2, CAP, "%s", m.calFailReason);
      else if (m.haveOldBaseline) snprintf(l2, CAP, "Using old basel.");
      else snprintf(l2, CAP, "Retry %lus/hold", (unsigned long)m.countdownS);
      break;
    case Screen::Running: {
      const bool problem = hasProblem(m);
      if (problem != lastProblem) {
        lastProblem = problem;
        slot = 0;
        pageSince = m.now;
      }
      if (m.now - pageSince >= LCD_PAGE_MS) {
        ++slot;
        pageSince = m.now;
      }
      const Page* pages = problem ? kProblem : kNormal;
      const size_t count = problem ? sizeof kProblem / sizeof kProblem[0] : sizeof kNormal / sizeof kNormal[0];
      const Page p = pages[slot % count];
      runningPage(m, p, l1, l2, CAP);
      if (p != PAGE_STATUS) withGlyph(l1, CAP, g);
      break;
    }
  }
  display::show(l1, l2);
}

}  // namespace ui
