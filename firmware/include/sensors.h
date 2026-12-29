// Gas sensors (MQ-135, MQ-4), gas-trigger input and DHT11.
//
// sensors::tick() runs every loop pass. Every SAMPLE_PERIOD_MS it oversamples both
// MQ channels (ADC_OVERSAMPLE reads each) and adds the result to a window
// accumulator; takeWindow() returns the mean of everything since the last call,
// so one uploaded reading = the average of one whole send interval.
// The DHT11 is read at most every DHT_MIN_INTERVAL_MS; the last good value is kept.
#pragma once
#include <stdint.h>

namespace sensors {

struct Window {
  uint16_t mq135_adc;
  uint16_t mq4_adc;
  bool gas_trigger;   // true if D0 was active at any sample in the window
  uint32_t samples;
};

void begin();
void tick(uint32_t now);

// Mean of all samples since the previous call (or resetWindow()). Returns false
// if no samples were taken.
bool takeWindow(Window& out);
void resetWindow();

// Latest single (oversampled) values, for the LCD.
uint16_t lastMq135();
uint16_t lastMq4();
bool gasTriggerNow();

// Last good temperature/humidity if it is younger than DHT_STALE_MS.
bool climate(float& temperature_c, float& humidity_pct);
bool dhtHealthy();  // false after DHT_STALE_MS without a good read

}  // namespace sensors
