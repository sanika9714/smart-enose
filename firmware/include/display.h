// 16x2 I2C LCD wrapper. show() pads/truncates each line to exactly 16 chars and
// only writes lines that changed (no clear(), so no flicker). If no LCD answers
// on the I2C bus the firmware keeps running and display calls become no-ops.
#pragma once

namespace display {

constexpr int COLS = 16;
constexpr char DEGREE = '\xDF';  // HD44780 ROM A00 degree sign

bool begin();
bool present();
void show(const char* line1, const char* line2);

}  // namespace display
