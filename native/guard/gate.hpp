#pragma once
#include <cstdint>

namespace shield {
using Id = std::uint64_t;
struct Gate {
    static constexpr Id timeout = 250;
    enum class State { covered, preview, running };
    State state = State::covered;
    Id session = 0, last = 0, sequence = 0;

    void cover() { state = State::covered; }
    Id preview() {
        state = State::preview;
        sequence = 0;
        return ++session;
    }
    bool approve(Id id, Id now) {
        if (state != State::preview || session != id)
            return false;
        state = State::running;
        last = now;
        return true;
    }
    bool expired(Id now) const { return state == State::running && now - last >= timeout; }
    bool frame(Id id, Id number, Id now) {
        if (expired(now))
            cover();
        if (state != State::running || session != id || number <= sequence)
            return false;
        sequence = number;
        last = now;
        return true;
    }
};
} // namespace shield
