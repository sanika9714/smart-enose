#include <math.h>

#include "types.h"

const char* freshnessName(Freshness f) {
  switch (f) {
    case Freshness::Fresh: return "FRESH";
    case Freshness::Medium: return "MEDIUM";
    case Freshness::Spoiled: return "SPOILED";
    default: return "--";
  }
}

const char* netStatusName(NetStatus s) {
  switch (s) {
    case NetStatus::Idle: return "idle";
    case NetStatus::Ok: return "ok";
    case NetStatus::NoWifi: return "no-wifi";
    case NetStatus::Unreachable: return "unreachable";
    case NetStatus::AuthFailed: return "auth-failed";
    case NetStatus::DeviceDisabled: return "device-disabled";
    case NetStatus::Rejected: return "rejected";
    case NetStatus::ModelUnavailable: return "model-unavailable";
    case NetStatus::ServerError: return "server-error";
  }
  return "?";
}
