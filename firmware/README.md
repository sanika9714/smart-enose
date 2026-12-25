# Smart E-Nose — ESP32 firmware

Firmware for the Smart E-Nose citrus-freshness chamber. The ESP32 measures the
gas sensors, temperature and humidity and sends the **raw** averaged values plus
the clean-air baseline to the backend. The server does the ML (freshness, shelf
life), the temperature/humidity compensation and the smoothing, then replies with
a verdict, which the device shows on its LCD and buzzer.

```
MQ-135 / MQ-4 / D0 / DHT11 ──► average every 10 s ──► offline queue (RAM)
                                                         │
                          HTTPS POST /api/v1/ingest ◄────┘  (backlog: /ingest/batch)
                                                         │
          LCD pages + buzzer ◄── verdict {Fresh|Medium|Spoiled, confidence, shelf days}
```

## Contents

- [Wiring](#wiring)
- [1. Get a device key](#1-get-a-device-key)
- [2. Configure `config.h`](#2-configure-configh)
- [3. Build and flash](#3-build-and-flash)
- [4. Serial monitor](#4-serial-monitor)
- [5. Calibration (clean-air baseline)](#5-calibration-clean-air-baseline)
- [Using the device: LCD, button and buzzer](#using-the-device-lcd-button-and-buzzer)
- [Connectivity and the offline queue](#connectivity-and-the-offline-queue)
- [Troubleshooting](#troubleshooting)
- [Code layout](#code-layout)

## Wiring

The hardware is unchanged from the original build.

| Part | Part pin | ESP32 pin | Notes |
|---|---|---|---|
| MQ-135 module | AO | **GPIO 34** | ADC1_CH6, input-only. ADC1 keeps working while WiFi is on. |
| MQ-4 module | AO | **GPIO 35** | ADC1_CH7, input-only. |
| Gas module (threshold output) | DO | **GPIO 4** | Active LOW when gas is above the module's potentiometer threshold. GPIO 4 is ADC2, so it is read digitally only. |
| DHT11 | DATA | **GPIO 5** | 10 kΩ pull-up to 3.3 V if your DHT11 is a bare sensor (modules have one). |
| Buzzer (active) | + | **GPIO 2** | HIGH = sound. GPIO 2 is also the on-board LED on most dev boards. |
| 16x2 LCD with I2C backpack | SDA | **GPIO 21** | Address **0x27**. |
| | SCL | **GPIO 22** | |
| BOOT button | — | GPIO 0 | The button already on the dev board. |
| All modules | GND | GND | Common ground. |

> **Voltage:** the ESP32 is a 3.3 V part. MQ heaters need 5 V, but the analog
> outputs must not exceed ~3.3 V at the ESP32 pin (use a divider if your module
> can swing higher; set the matching *divider gain* for the device in the
> dashboard). The same applies to the gas module's DO pin if the module is
> powered from 5 V.

ADC: 12-bit (0–4095) with 11 dB attenuation. Each sample is the mean of 16 ADC
reads, taken every 100 ms; one uploaded reading is the mean of every sample in
the 10 s window. The `gas_trigger` flag is true if DO was active at any sample in
that window.

## 1. Get a device key

Each device authenticates with its own key.

1. Sign in to the dashboard as an **admin**.
2. Go to **Devices → Add device**, enter a name, location and the fruit it will
   monitor, and save.
3. The dashboard shows the key **once** (it looks like `enk_…`). Copy it now; the
   server stores only a hash. If you lose it, create a new key for the device.

If a device is disabled in the dashboard the firmware shows **Device disabled**;
if the key is wrong or revoked it shows **Check device key**.

## 2. Configure `config.h`

Secrets live in `include/config.h`, which is git-ignored. Never commit it.

```bash
cd firmware
cp include/config.example.h include/config.h
```

Then edit `include/config.h`:

| Setting | What to put |
|---|---|
| `WIFI_SSID`, `WIFI_PASSWORD` | Your 2.4 GHz network (the ESP32 cannot join 5 GHz). |
| `API_BASE_URL` | Backend URL **without** a trailing slash and without `/api/v1`, e.g. `https://enose.example.com` or `http://192.168.1.100:8000` for local testing. |
| `DEVICE_KEY` | The `enk_…` key from step 1. |
| `DEVICE_FRUIT` | `"Orange"`, `"Lemon"`, `"Sweet lime"`, or `""` to use the fruit set for the device in the dashboard (recommended). |
| `ROOT_CA_PEM` | Required for `https://`. The root CA of your server's certificate chain, pasted as a raw string (see the example in the file). For Let's Encrypt it is *ISRG Root X1*: <https://letsencrypt.org/certs/isrgrootx1.pem>. To find your server's root: `openssl s_client -connect enose.example.com:443 -showcerts </dev/null` and take the **last** certificate in the chain. |
| `ALLOW_INSECURE_TLS` | **Development only.** `1` accepts any certificate over https. Traffic is encrypted, but anyone on the network path could impersonate the server and steal the device key. The build prints a warning while it is on. |
| `SEND_INTERVAL_MS` | How often a reading is taken and sent (default 10 s, minimum 2 s). |
| `WARMUP_COLD_S` / `WARMUP_WARM_S` | MQ heater warm-up after power-on (default 60 s) / after a reset with power kept on (10 s). |
| `CAL_PROMPT_S`, `BASELINE_SAMPLES` | Time to empty the chamber before calibration (15 s) and how many 1-second samples make up the baseline (30). |
| `QUEUE_CAPACITY`, `BATCH_MAX` | Offline queue size (180 readings = 30 min at 10 s) and readings per catch-up request (25). |
| `LOG_LEVEL` | `LOG_LEVEL_ERROR`, `_WARN`, `_INFO` (default) or `_DEBUG`. |

Plain `http://` is accepted for testing on a trusted LAN. The build stops with a
clear error if `config.h` is missing, the URL is malformed or ends in `/`,
`https://` is used without a root CA (and without `ALLOW_INSECURE_TLS`), or
`DEVICE_FRUIT` is not one of the three fruits.

## 3. Build and flash

Everything is pinned in `platformio.ini` (platform `espressif32@6.9.0` = Arduino
core 2.0.17, ArduinoJson 7.2.1, LiquidCrystal_I2C 1.1.4, DHT sensor library
1.4.6, Adafruit Unified Sensor 1.1.14), so builds are reproducible. The first
build downloads the ESP32 toolchain (a few hundred MB).

### Command line

```bash
# Install PlatformIO once (any of these):
pipx install platformio        # or: pip install platformio
# or run it without installing:  uvx --from platformio pio ...

cd firmware
pio run                        # build
pio run -t upload              # build + flash (USB cable, board auto-detected)
pio device monitor             # serial monitor (115200 baud)
pio run -t upload -t monitor   # all of the above
```

If more than one serial port is present: `pio run -t upload --upload-port /dev/cu.usbserial-0001`
(Windows: `COM5`). If uploading stalls at `Connecting...`, hold **BOOT** until it starts.

### VS Code

1. Install the **PlatformIO IDE** extension.
2. *File → Open Folder…* and open the `firmware/` folder (the one with `platformio.ini`).
3. Use the PlatformIO toolbar at the bottom: ✓ **Build**, → **Upload**, 🔌 **Serial Monitor**.

### Arduino IDE (single file)

[`arduino/SmartENose/SmartENose.ino`](arduino/SmartENose/SmartENose.ino) is the
whole firmware in one sketch, for the Arduino IDE.

1. *Boards Manager*: install **esp32** by Espressif, then pick **ESP32 Dev Module**.
2. *Library Manager*: install **ArduinoJson** (7.x), **LiquidCrystal I2C**,
   **DHT sensor library** and **Adafruit Unified Sensor**.
3. In `arduino/SmartENose/`, copy `config.example.h` to `config.h` and fill it in
   as in [step 2](#2-configure-configh). `config.h` is git-ignored.
4. Open `SmartENose.ino`, then **Upload**. Serial monitor at 115200 baud.

The sketch is generated: don't edit it. Change `include/` and `src/`, then run
`python3 tools/make_ino.py` from `firmware/`. CI fails if the sketch is out of date.

## 4. Serial monitor

115200 baud. The monitor decodes crash backtraces (`esp32_exception_decoder`)
and timestamps lines. Typical output:

```
[      312] I app    Smart E-Nose enose-fw/2.1.0 | reset: power-on | chip rev 3, 290 KB heap
[      315] I app    device key enk_ab12... fruit (server default)
[      402] I nvs    baseline loaded: MQ135=812 MQ4=640 (24.1 C, 58 %)
[      410] I wifi   connecting to "lab-wifi" (attempt 1)
[     2950] I wifi   connected: IP 192.168.1.57, RSSI -61 dBm
[    61510] I app    running: one reading every 10 s, queue 0/180
[    71640] I api    sent 1: FRESH 93% shelf 6.2 d (128 ms)
```

Only the first 8 characters of the device key are ever printed. Set
`LOG_LEVEL_DEBUG` to see every sample, request size and back-off decision.
A heartbeat line every 5 minutes reports state, queue length, dropped readings
and free heap.

## 5. Calibration (clean-air baseline)

MQ sensors are read relative to their resistance in clean air, so the device
needs a **baseline** captured with the chamber **empty and aired out**.

- The baseline (both ADC values plus the temperature and humidity at capture) is
  stored in flash (NVS) and reused after every reboot. A power cut with fruit in
  the chamber therefore does **not** corrupt it.
- On first boot (no baseline stored) the device calibrates automatically after
  warm-up.
- To recalibrate: **hold BOOT for 3 seconds** (a progress bar fills the LCD).

Procedure:

1. Let the device warm up (60 s countdown after power-on; for best accuracy let
   new MQ sensors burn in for 24–48 h first).
2. Hold BOOT for 3 s. The LCD says **Empty chamber!** and counts down 15 s.
3. Take the fruit out, open the lid and let fresh air in, close it again. Press
   BOOT briefly to start immediately, or wait for the countdown.
   Holding BOOT again cancels and keeps the previous baseline.
4. **Calibrating x/30** — one sample per second for 30 s. Don't open the chamber.
5. A short + long beep = saved. Put the fruit back.

The baseline is rejected (**Calib failed!**) if a sensor reads near 0 (unplugged,
`MQ135 too low`), near 4095 (saturated, `… too high`), or drifts by more than 300
counts during capture (`Air not stable` — wait longer after warm-up). With an old
baseline the device goes back to it after 10 s; without one it retries after 60 s
(or hold BOOT to retry now).

## Using the device: LCD, button and buzzer

### Screens

| When | Line 1 | Line 2 |
|---|---|---|
| Power-on | `Smart E-Nose` | `Firmware 2.1.0` |
| Warm-up | `Warming up` | `MQ heaters  45s` |
| Calibration prompt | `Empty chamber!` | `Calib in 12s` / `BOOT=go hold=no` |
| Calibrating | `Calibrating` | `Clean air 12/30` |
| Holding BOOT | `Hold: calibrate` | progress bar `#######.........` |

While running, the LCD rotates every 3 s through:

| Page | Example | Meaning |
|---|---|---|
| Verdict | `FRESH   93% REC*` / `Shelf ~6.2 days` (`Evaluating...` until the first verdict, e.g. after a new batch) | Server verdict, confidence, estimated shelf life. `REC` = a data-collection session is recording this device. `old` = no new verdict for 2 min. `Alarm muted` when you silenced the spoiled alarm. |
| Climate | `Temp   24.3°C` / `Humid    58 %` | DHT11 values. |
| Gas | `MQ135  934/ 812` / `MQ4    702/ 640T` | Current raw ADC / baseline. `T` = gas trigger (DO) active. |
| Status | `WiFi -61dB  Q:37` / `Syncing backlog` | Signal strength, offline-queue length, server state (below). |

When something is wrong the status page is shown every other page.

The last character of line 1 is a status glyph: `*` online and last upload OK,
`~` WiFi connecting, `x` no WiFi (waiting to retry), `!` server-side problem.

Status page, line 2:

| Text | Meaning |
|---|---|
| `Server OK` (`REC`) | Last upload succeeded. |
| `Syncing backlog` | Online and uploading queued readings. |
| `Offline-queueing` | No WiFi: readings are kept in the offline queue. |
| `Server unreach.` | WiFi OK but the server can't be reached (DNS, TCP, TLS or timeout). Retrying with back-off. |
| `Check device key` | HTTP 401 — wrong or revoked `DEVICE_KEY`. Uploads pause (one try per 10 min). |
| `Device disabled` | HTTP 403 — an admin disabled the device. Same pause. |
| `Model not ready` | HTTP 503 — the backend has no trained model loaded. Readings stay queued. |
| `Data rejected422` | The server refused the values (see serial log for the field). Those readings are dropped. |
| `Server err 500` | Other server error. Retrying with back-off. |
| `DHT11 error` | No valid temperature/humidity for 30 s; readings are skipped (the server needs them). |

### BOOT button

| Action | Effect |
|---|---|
| Short press (< 1 s) while running | Mutes the spoiled alarm; otherwise shows the next LCD page. Acts ~0.6 s after release (the device first waits to see whether a second press follows). |
| **Double press** (two short presses, the second within 0.6 s) | **New batch**: you put new fruit in. The LCD shows `New batch` / `Evaluating...` for 2 s, three quick ticks sound, the verdict resets and any spoiled alarm stops. The next reading is sent with `new_batch: true`, so the server restarts smoothing and the 24 h trend for the new fruit and closes the old fruit's spoiled/medium alerts. |
| Short press on `Empty chamber!` | Starts calibration now. |
| Hold 3 s | Recalibrate (during warm-up: queued until warm-up ends). On the calibration prompt/while calibrating: cancel and keep the old baseline. |

### Buzzer

| Pattern | Meaning |
|---|---|
| 2 short beeps | Power-on. |
| 3 beeps + 2 s pause, repeating | **Spoiled.** Repeats until the verdict changes or you short-press BOOT (mute lasts until the verdict changes). Keeps sounding while offline — the fruit is still spoiled. |
| One chirp | Verdict changed to **Medium** (once per change, not every reading). |
| Double chirp | The server raised an alert (other than spoiled). |
| Short + long | Calibration saved. |
| One long beep | New error: bad key / device disabled, 3 failed uploads in a row, or calibration failed. |
| Three quick ticks | New batch marked (double press). |
| Tiny tick | Button action accepted. |

## Connectivity and the offline queue

- **WiFi** is managed without blocking: a connection attempt times out after 20 s,
  then retries with exponential back-off (2 s, 4 s, 8 s … max 5 min). A dropped
  link is retried immediately.
- **Offline queue (RAM only).** Every reading goes into a ring buffer of
  `QUEUE_CAPACITY` readings (default 180 ≈ 30 min). It is uploaded oldest-first as
  soon as WiFi and the server are available — a single reading to `/api/v1/ingest`,
  a backlog in chunks of up to `BATCH_MAX` (25) to `/api/v1/ingest/batch`. When the
  queue is full the oldest reading is dropped (counted in the heartbeat log). The
  queue is **not** written to flash, to avoid flash wear; a power cut loses it.
- **Correct timestamps.** Each reading carries `age_s` (seconds between measuring
  and sending), so the server stores queued readings at the time they were measured.
- **Safe retries.** Each reading has a unique `client_uid` (`<random boot id>-<sequence>`).
  If a request times out after the server stored it, the retry is recognised as a
  duplicate and not stored twice.
- **New batch flag.** After a double press exactly one reading carries
  `new_batch: true`. It goes through the same queue, so it survives an outage, and
  its `client_uid` makes a retry harmless. If that reading is ever dropped
  undelivered (queue overflow, rejected, bad key), the flag moves to the next
  reading so the server still hears about the new fruit. Verdicts for readings
  taken before the press are ignored.
- **Back-off.** After two failures in a row the uploader waits 20 s, 40 s, 80 s …
  (max 2 min). Reconnecting WiFi resets the back-off so the backlog drains at once.
  401/403 drop the backlog (retrying can't succeed) and only probe once every
  10 minutes with a fresh reading; 422 drops just the rejected readings.
- **Timeouts.** 5 s TCP connect, 10 s TLS handshake, 8 s response. HTTP runs in its
  own FreeRTOS task, so the LCD, buzzer and button never freeze during a slow request.
  HTTPS connections are kept alive between readings to avoid a TLS handshake each time.
- **Watchdog.** The task watchdog (30 s) restarts the board if the main loop or the
  network task ever hangs; the reset reason is printed on the next boot and a
  watchdog reset only needs the short (10 s) warm-up.

## Troubleshooting

| Symptom | What to check |
|---|---|
| Build error *Missing firmware/include/config.h* | `cp include/config.example.h include/config.h` and fill it in. |
| Build error about `ROOT_CA_PEM` | You use `https://`: paste the root CA, or for a dev server set `ALLOW_INSECURE_TLS 1`. |
| LCD blank or only blocks | Turn the contrast pot on the I2C backpack. Serial says `no LCD at I2C 0x27`? Check SDA 21 / SCL 22 / 5 V / GND; some backpacks use 0x3F (change `LCD_I2C_ADDR` in `include/app_config.h`). The firmware keeps working without an LCD. |
| `No WiFi` forever | 2.4 GHz network? SSID/password exact (case-sensitive)? Serial shows `SSID not found` or `connect failed (password?)`. |
| `Server unreach.` | Is `API_BASE_URL` reachable from the device's network (not `localhost`)? For a LAN server, run it bound to `0.0.0.0`. With https, the serial log shows the TLS error (e.g. certificate verify failed → wrong `ROOT_CA_PEM`). |
| `Check device key` | Re-copy the key from the dashboard (it is shown once; create a new one if lost). |
| `Device disabled` | Re-enable the device in the dashboard → Devices. Uploads resume within 10 min, or reset the board. |
| `Model not ready` | Train / load a model on the backend. Readings stay queued meanwhile. |
| `DHT11 error` | Wiring on GPIO 5, pull-up, 3.3–5 V supply. Readings are not uploaded without temperature. |
| `Calib failed! MQ135 too low` | Sensor unplugged, or AO wired to the wrong pin. |
| `Calib failed! Air not stable` | Sensors not warmed up or chamber not aired. Wait a few minutes and hold BOOT to retry. |
| Readings look wrong after moving the device | Recalibrate in clean air (hold BOOT 3 s). |
| Random resets | Check the reset reason in the serial log. `brownout` = weak USB supply (MQ heaters draw ~150 mA each): use a powered hub or a 5 V 2 A supply. |

## Code layout

```
firmware/
├── platformio.ini            pinned platform + libraries, warning flags
├── include/
│   ├── config.example.h      template for the git-ignored config.h (secrets)
│   ├── app_config.h          loads config.h, defaults, pin map, compile-time checks
│   ├── log.h                 LOGE/LOGW/LOGI/LOGD with a compile-time level
│   ├── types.h               Reading, Baseline, Verdict, UploadResult, NetStatus
│   ├── reading_queue.h       RAM ring buffer (offline queue)
│   ├── sensors.h             ADC oversampling windows, gas trigger, DHT11
│   ├── calibrator.h          non-blocking clean-air baseline capture
│   ├── baseline_store.h      baseline in NVS (Preferences) + validation
│   ├── wifi_manager.h        WiFi with exponential back-off
│   ├── api_client.h          HTTP(S) uploads in a FreeRTOS task
│   ├── payload.h             JSON request/response format (pure, host-testable)
│   ├── display.h             LCD wrapper (flicker-free, works without LCD)
│   ├── ui.h                  LCD screens / page rotation
│   ├── buzzer.h              non-blocking buzzer patterns (alarm + cues)
│   └── button.h              debounced short / long press
└── src/                      one .cpp per header, plus main.cpp (state machine)
```

The main loop never calls `delay()`: every activity runs off `millis()` timers
and yields one RTOS tick per pass. The only short blocking is inside the DHT
library (~20 ms wake-up pulse every 2 s).
