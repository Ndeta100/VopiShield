#pragma once
#include <algorithm>
#include <cstddef>
#include <cstdint>
#include <deque>
#include <vector>

// Keeps sound in step with the video clock: every video frame takes exactly
// one frame's worth of samples, padded with silence.
class Samples {
public:
    static constexpr unsigned rate = 48000, channels = 2;
    struct Frame {
        std::int16_t left, right;
    };
    // Bounds the delay when the app's clock runs faster than ours.
    static constexpr std::size_t limit = rate / 4;

    // Null data means silence.
    void push(const Frame *data, std::size_t count) {
        for (std::size_t i = 0; i < count; ++i)
            pending.push_back(data ? data[i] : Frame{});
        if (pending.size() > limit)
            pending.erase(pending.begin(),
                          pending.begin() + static_cast<std::ptrdiff_t>(pending.size() - limit));
    }
    // Sound heard while covered is discarded, never delayed until later.
    std::vector<Frame> take(std::size_t count, bool approved) {
        std::vector<Frame> block(count, Frame{});
        if (!approved) {
            pending.clear();
            return block;
        }
        const std::size_t ready = std::min(count, pending.size());
        std::copy_n(pending.begin(), ready, block.begin());
        pending.erase(pending.begin(), pending.begin() + static_cast<std::ptrdiff_t>(ready));
        return block;
    }

private:
    std::deque<Frame> pending;
};
