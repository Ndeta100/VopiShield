#include "camera_protocol.hpp"
#include "check.hpp"
#include <cstdlib>

static bool near(int a, int b) {
    return std::abs(a - b) <= 2;
}

int main() {
    // Known BT.709 limited-range values.
    CHECK(nv12::luma(0, 0, 0) == 16 && near(nv12::luma(255, 255, 255), 235));
    CHECK(near(nv12::luma(255, 0, 0), 63) && near(nv12::chromaV(255, 0, 0), 240));
    CHECK(near(nv12::chromaU(0, 0, 255), 240) && nv12::chromaU(128, 128, 128) == 128);

    const std::vector<std::uint32_t> red(1280 * 720, 0xffff0000);
    std::vector<std::uint8_t> frame(nv12::bytes(1280, 720)), large(nv12::bytes(1920, 1080));
    nv12::fromBgra(red.data(), 1280, 720, frame.data());
    nv12::scale(frame.data(), 1280, 720, large.data(), 1920, 1080);
    CHECK(large.front() == frame.front() && large[1920 * 1080 - 1] == frame.front());
    CHECK(large[1920 * 1080] == frame[1280 * 720] && large.back() == frame.back());

    // An edge stays in place and scaling never leaves the source range.
    std::vector<std::uint32_t> half(1280 * 720, 0xff000000);
    for (unsigned y = 0; y < 720; ++y)
        for (unsigned x = 640; x < 1280; ++x)
            half[y * 1280 + x] = 0xffffffff;
    nv12::fromBgra(half.data(), 1280, 720, frame.data());
    nv12::scale(frame.data(), 1280, 720, large.data(), 1920, 1080);
    CHECK(large[540 * 1920 + 950] == 16 && large[540 * 1920 + 970] == frame[1279]);
    nv12::scale(large.data(), 1920, 1080, frame.data(), 1280, 720);
    CHECK(frame[360 * 1280 + 630] == 16 && near(frame[360 * 1280 + 650], 235));

    using camera::Header;
    CHECK(camera::valid({camera::magic, 1920, 1080, 0}));
    CHECK(camera::payload({camera::magic, 1280, 720, 1}) == 0);
    for (const Header &bad : {Header{0, 1280, 720, 0}, Header{camera::magic, 1280, 1080, 0},
                              Header{camera::magic, 0xffffffff, 0xffffffff, 0},
                              Header{camera::magic, 0, 0, 0}, Header{camera::magic, 1280, 720, 2}})
        CHECK(!camera::valid(bad));
    std::puts("NV12 passed");
}
