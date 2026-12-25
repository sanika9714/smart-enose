// Backend client.
//   1 reading   -> POST {API_BASE_URL}/api/v1/ingest
//   2+ readings -> POST {API_BASE_URL}/api/v1/ingest/batch   {"readings": [...]}
// Both with header X-Device-Key. Every reading carries client_uid ("<boot id>-<seq>")
// and age_s (seconds since measurement, computed just before sending).
//
// HTTP(S) requests block for up to several seconds (DNS, TLS handshake, server
// time), so they run in a dedicated FreeRTOS task on core 0. The main loop on
// core 1 stays fully responsive (buttons, buzzer, LCD). submit() copies the
// readings into the task's request buffer; poll() returns the result.
#pragma once
#include <stddef.h>

#include "types.h"

namespace api {

bool begin(uint32_t bootId);
// Copies `count` (1..BATCH_MAX) readings, oldest first. False if busy.
bool submit(const Reading* readings, size_t count, bool includesNewest);
bool poll(UploadResult& out);  // true once per finished request
bool busy();

}  // namespace api
