// Fixed-size RAM ring buffer of readings waiting for upload (oldest first).
// When full, push() drops the oldest reading. Entries are removed only once the
// server has acknowledged them (popThrough), so a failed or timed-out request
// is simply retried; the server de-duplicates by client_uid.
//
// A reading flagged new_batch must reach the server exactly once. If such a
// reading is dropped without being delivered (queue overflow, trimTo, a
// rejected request), the flag moves to the oldest remaining reading, or to the
// next reading pushed if the queue is empty.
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
      dropHead(true);
      ++dropped_;
      dropped = true;
    }
    buf_[(head_ + count_) % N] = r;
    ++count_;
    if (orphanedNewBatch_) {
      buf_[(head_ + count_ - 1) % N].new_batch = true;
      orphanedNewBatch_ = false;
    }
    return dropped;
  }

  // i = 0 is the oldest.
  const Reading& at(size_t i) const { return buf_[(head_ + i) % N]; }
  const Reading& newest() const { return at(count_ - 1); }

  // Remove every reading with seq <= maxSeq. delivered=true: the server stored
  // them (acknowledged); false: they were discarded (e.g. rejected with 422).
  size_t popThrough(uint32_t maxSeq, bool delivered) {
    size_t n = 0;
    while (count_ > 0 && buf_[head_].seq <= maxSeq) {
      dropHead(!delivered);
      ++n;
    }
    return n;
  }

  // Drop all but the newest `keep` readings (undelivered).
  size_t trimTo(size_t keep) {
    size_t n = 0;
    while (count_ > keep) {
      dropHead(true);
      ++n;
    }
    return n;
  }


  size_t size() const { return count_; }
  bool empty() const { return count_ == 0; }
  static constexpr size_t capacity() { return N; }
  uint32_t droppedTotal() const { return dropped_; }

 private:
  void dropHead(bool carryNewBatch) {
    const bool flag = carryNewBatch && buf_[head_].new_batch;
    head_ = (head_ + 1) % N;
    --count_;
    if (flag) {
      if (count_ > 0) buf_[head_].new_batch = true;
      else orphanedNewBatch_ = true;
    }
  }

  Reading buf_[N];
  size_t head_ = 0;
  size_t count_ = 0;
  uint32_t dropped_ = 0;
  bool orphanedNewBatch_ = false;
};
