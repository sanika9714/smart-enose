// Fixed-size RAM ring buffer of readings waiting for upload (oldest first).
// When full, push() drops the oldest reading. Entries are removed only once the
// server has acknowledged them (popThrough), so a failed or timed-out request
// is simply retried; the server de-duplicates by client_uid.
#pragma once
#include <stddef.h>
#include <stdint.h>

#include "types.h"

template <size_t N>
class ReadingQueue {
 public:
  // Returns true if the oldest reading had to be dropped to make room.
  bool push(const Reading& r) {
    bool dropped = false;
    if (count_ == N) {
      head_ = (head_ + 1) % N;
      --count_;
      ++dropped_;
      dropped = true;
    }
    buf_[(head_ + count_) % N] = r;
    ++count_;
    return dropped;
  }

  // i = 0 is the oldest.
  const Reading& at(size_t i) const { return buf_[(head_ + i) % N]; }
  const Reading& newest() const { return at(count_ - 1); }

  // Remove every reading with seq <= maxSeq (acknowledged by the server).
  size_t popThrough(uint32_t maxSeq) {
    size_t n = 0;
    while (count_ > 0 && buf_[head_].seq <= maxSeq) {
      head_ = (head_ + 1) % N;
      --count_;
      ++n;
    }
    return n;
  }

  // Drop all but the newest `keep` readings.
  size_t trimTo(size_t keep) {
    size_t n = 0;
    while (count_ > keep) {
      head_ = (head_ + 1) % N;
      --count_;
      ++n;
    }
    return n;
  }

  size_t size() const { return count_; }
  bool empty() const { return count_ == 0; }
  static constexpr size_t capacity() { return N; }
  uint32_t droppedTotal() const { return dropped_; }

 private:
  Reading buf_[N];
  size_t head_ = 0;
  size_t count_ = 0;
  uint32_t dropped_ = 0;
};
