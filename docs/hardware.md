# Hardware

The full firmware guide (building, flashing, calibration, offline queue, LCD
screens, troubleshooting) is in **[firmware/README.md](../firmware/README.md)**.
This page is a short reference for the wiring and how the device talks to the API.

## Parts

| Part | Role |
| --- | --- |
| ESP32 DevKit (esp32dev) | Reads the sensors, posts readings over Wi-Fi |
| MQ-135 gas sensor module | Air quality / VOCs, NH3, CO2-equivalent (analog) |
| MQ-4 gas sensor module | Methane (analog), plus its D0 threshold output |
| DHT11 | Temperature and relative humidity |
| 16x2 LCD with I2C backpack (PCF8574, address 0x27) | Shows the verdict |
| Active buzzer | Sounds on a new alert |

## Wiring

The pin map is fixed in `firmware/include/app_config.h` (`namespace pins`).

| Signal | ESP32 pin | Notes |
| --- | --- | --- |
| MQ-135 analog out (A0) | GPIO34 | ADC1_CH6, input only |
| MQ-4 analog out (A0) | GPIO35 | ADC1_CH7, input only |
| Gas module digital out (D0) | GPIO4 | Active LOW threshold trigger (set with the module's potentiometer) |
| DHT11 data | GPIO5 | |
| Buzzer | GPIO2 | Active buzzer, HIGH = on |
| LCD SDA | GPIO21 | I2C, address 0x27 |
| LCD SCL | GPIO22 | I2C |
| BOOT button | GPIO0 | On-board button, active LOW (used by the firmware's UI) |

The MQ modules' heaters need 5 V. The ESP32's ADC tops out around 3.3 V, so if
a module's analog output can exceed that, feed it through a voltage divider and
set the device's **divider gain** (`(R1 + R2) / R2`) on the Devices page. The
supply voltage and ADC reference are also editable there; the API uses them to
turn raw ADC counts into sensor resistance ratios (`app/ml/features.py`).

## What the device sends

Raw 12-bit ADC values, the clean-air baselines captured at calibration, the D0
trigger state and the DHT11 values, as JSON to `POST /api/v1/ingest` with the
header `X-Device-Key: enk_...`. The server does all the maths and the model; the
reply is a small verdict (`freshness`, `confidence`, `shelf_life_days`, `alert`,
`recording`, `duplicate`) that the firmware shows on the LCD.

Every reading carries a `client_uid`. When Wi-Fi or the server is down, the
firmware keeps readings in a RAM queue (default 180 readings = 30 min at one
reading per 10 s) and later uploads them to `POST /api/v1/ingest/batch` with each
reading's `age_s`, so they are stored with the time they were measured. Retried
uploads are de-duplicated by `client_uid`. See [architecture.md](architecture.md).

## No hardware?

`backend/scripts/fake_device.py` posts simulated readings exactly like the
device, including offline bursts. See the main [README](../README.md#5-no-hardware-run-the-device-emulator).
