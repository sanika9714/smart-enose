#include "display.h"

#include <LiquidCrystal_I2C.h>
#include <Wire.h>
#include <string.h>

#include "app_config.h"

namespace display {
namespace {

constexpr const char* TAG = "lcd";
LiquidCrystal_I2C lcd(LCD_I2C_ADDR, COLS, 2);
bool lcdPresent = false;
char shown[2][COLS + 1] = {{0}, {0}};

void fit(const char* in, char out[COLS + 1]) {
  int i = 0;
  for (; in && in[i] && i < COLS; ++i) out[i] = in[i];
  for (; i < COLS; ++i) out[i] = ' ';
  out[COLS] = '\0';
}

}  // namespace

bool begin() {
  Wire.begin(pins::I2C_SDA, pins::I2C_SCL);
  Wire.setClock(100000);
  Wire.beginTransmission(LCD_I2C_ADDR);
  lcdPresent = Wire.endTransmission() == 0;
  if (!lcdPresent) {
    LOGW(TAG, "no LCD at I2C 0x%02X (SDA %u, SCL %u) - continuing without display", LCD_I2C_ADDR,
         pins::I2C_SDA, pins::I2C_SCL);
    return false;
  }
  lcd.init();
  lcd.backlight();
  lcd.clear();
  memset(shown, ' ', sizeof shown);
  shown[0][COLS] = shown[1][COLS] = '\0';
  return true;
}

bool present() { return lcdPresent; }

void show(const char* line1, const char* line2) {
  const char* in[2] = {line1, line2};
  for (int row = 0; row < 2; ++row) {
    char buf[COLS + 1];
    fit(in[row], buf);
    if (memcmp(buf, shown[row], COLS) == 0) continue;
    memcpy(shown[row], buf, sizeof buf);
    if (!lcdPresent) continue;
    lcd.setCursor(0, row);
    for (int i = 0; i < COLS; ++i) lcd.write(static_cast<uint8_t>(buf[i]));
  }
}

}  // namespace display
