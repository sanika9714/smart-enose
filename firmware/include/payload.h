// JSON wire format for the backend's ingest endpoints. Pure functions (no
// network, no globals) so they can be unit-tested on a PC.
//
// Request  (one reading, POST /api/v1/ingest):        ReadingIn object
// Request  (backlog,     POST /api/v1/ingest/batch):  {"readings": [ReadingIn, ...]}
// Response (single): {"freshness","confidence","shelf_life_days","alert","recording","duplicate"}
// Response (batch):  {"accepted","duplicates","latest": <single response>}
#pragma once
#include <stddef.h>
#include <stdint.h>

#include "types.h"

namespace payload {

constexpr size_t kMaxReadingJson = 400;  // one reading serialises to ~330 bytes
constexpr uint32_t kMaxAgeS = 7UL * 24 * 3600;  // server limit for age_s

constexpr size_t bodyCapacity(size_t readings) { return readings * kMaxReadingJson + 32; }

// Serialises `n` readings into `out`. A batch (n > 1) is wrapped in
// {"readings": [...]}. Each reading is built in its own small JsonDocument, so
// memory use does not grow with the batch size. age_s = (nowMs - measured_ms)/1000.
// Returns the body length, or 0 if it does not fit in `cap`.
size_t buildBody(const Reading* items, size_t n, bool batch, uint32_t nowMs, uint32_t bootId,
                 char* out, size_t cap);

// Parses a 200 response into res.verdict (+ accepted/duplicates). `res.batch`
// selects the batch shape. Returns false if required fields are missing.
bool parseResponse(const char* json, UploadResult& res);

}  // namespace payload
