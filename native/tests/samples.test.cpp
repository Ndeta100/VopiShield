#include "recorder/samples.hpp"
#include "check.hpp"

using Frame = Samples::Frame;

int main() {
    const std::vector<Frame> loud(1000, Frame{100, -100});

    Samples samples;
    samples.push(loud.data(), loud.size());
    auto block = samples.take(800, true);
    CHECK(block.size() == 800 && block[799].left == 100);
    block = samples.take(800, true); // Only 200 left: the rest is silence.
    CHECK(block.size() == 800 && block[199].right == -100 && block[200].left == 0);

    // Covered sound is silent now and must not surface after resuming.
    samples.push(loud.data(), loud.size());
    for (const auto &frame : samples.take(800, false))
        CHECK(frame.left == 0 && frame.right == 0);
    for (const auto &frame : samples.take(800, true))
        CHECK(frame.left == 0 && frame.right == 0);

    // A fast source cannot build up an ever-growing delay.
    for (int i = 0; i < 100; ++i)
        samples.push(loud.data(), loud.size());
    samples.push(nullptr, 1);
    block = samples.take(Samples::limit + 1, true);
    CHECK(block[Samples::limit - 1].left == 0 && block[Samples::limit - 2].left == 100);
    std::puts("Samples passed");
}
