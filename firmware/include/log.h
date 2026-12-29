// Serial logging with a compile-time level.  LOGE/LOGW/LOGI/LOGD("tag", "fmt", ...)
// Messages above LOG_LEVEL compile to nothing, so debug logging costs no flash
// or CPU in a normal build.
#pragma once
#include <Arduino.h>

#define LOG_LEVEL_NONE  0
#define LOG_LEVEL_ERROR 1
#define LOG_LEVEL_WARN  2
#define LOG_LEVEL_INFO  3
#define LOG_LEVEL_DEBUG 4

#ifndef LOG_LEVEL
#define LOG_LEVEL LOG_LEVEL_INFO
#endif

#define LOG_PRINT_(lvl, tag, fmt, ...) \
  Serial.printf("[%9lu] %s %-6s " fmt "\n", (unsigned long)millis(), lvl, tag, ##__VA_ARGS__)

#if LOG_LEVEL >= LOG_LEVEL_ERROR
#define LOGE(tag, fmt, ...) LOG_PRINT_("E", tag, fmt, ##__VA_ARGS__)
#else
#define LOGE(tag, fmt, ...) do {} while (0)
#endif
#if LOG_LEVEL >= LOG_LEVEL_WARN
#define LOGW(tag, fmt, ...) LOG_PRINT_("W", tag, fmt, ##__VA_ARGS__)
#else
#define LOGW(tag, fmt, ...) do {} while (0)
#endif
#if LOG_LEVEL >= LOG_LEVEL_INFO
#define LOGI(tag, fmt, ...) LOG_PRINT_("I", tag, fmt, ##__VA_ARGS__)
#else
#define LOGI(tag, fmt, ...) do {} while (0)
#endif
#if LOG_LEVEL >= LOG_LEVEL_DEBUG
#define LOGD(tag, fmt, ...) LOG_PRINT_("D", tag, fmt, ##__VA_ARGS__)
#else
#define LOGD(tag, fmt, ...) do {} while (0)
#endif
