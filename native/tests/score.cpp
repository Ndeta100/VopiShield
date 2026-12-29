#include "detect/detector.hpp"
#include <cstdio>
#include <fstream>

// Runs the detector on gray pictures: DetectionScore <file> <width> <height>
// [words...]. Prints every covered box as "picture left top right bottom".
// Used by tests/detection.
using namespace detect;

int wmain(int argc, wchar_t **argv) {
    if (argc < 4 || FAILED(RoInitialize(RO_INIT_MULTITHREADED)))
        return 1;
    std::ifstream file(argv[1], std::ios::binary);
    const int width = _wtoi(argv[2]), height = _wtoi(argv[3]);
    if (!file || width <= 0 || height <= 0)
        return 1;
    try {
        Detector detector(width, height, {true, true, true, {argv + 4, argv + argc}});
        std::vector<char> pixels(std::size_t(width) * height);
        const auto bytes = static_cast<std::streamsize>(pixels.size());
        for (std::uint64_t frame = 1; file.read(pixels.data(), bytes); ++frame) {
            detector.submit(frame, reinterpret_cast<const std::uint8_t *>(pixels.data()), width);
            std::optional<Detector::Found> last;
            // Final once nothing has changed for a while.
            const auto limit = GetTickCount64() + 5000;
            auto quiet = GetTickCount64() + 1000;
            while (GetTickCount64() < quiet && GetTickCount64() < limit) {
                if (auto found = detector.take(); found && found->frame == frame) {
                    last = std::move(found);
                    quiet = GetTickCount64() + (last->complete ? 0 : 1000);
                }
                Sleep(1);
            }
            if (!last)
                return 2;
            for (const Box &box : last->boxes)
                std::printf("%llu %d %d %d %d\n", static_cast<unsigned long long>(frame - 1),
                            box.left, box.top, box.right, box.bottom);
        }
    } catch (HRESULT) {
        return 3;
    }
    return 0;
}
