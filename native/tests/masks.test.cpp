#include "capture/masks.hpp"
#include <cstdio>
#include <stdexcept>

using namespace wgc;

static void require(bool ok) {
    if (!ok)
        throw std::runtime_error("Mask geometry mismatch");
}

// Check pixel coverage independently of the subdivision algorithm.
static void verify(Size size, const std::vector<Mask> &masks) {
    const auto areas = visibleAreas(size, masks.data(), masks.size());
    const int w = size.width, h = size.height;
    std::vector<unsigned char> copied(w * h);
    for (const auto &area : areas) {
        require(area.left < area.right && area.top < area.bottom);
        require(area.right <= UINT(w) && area.bottom <= UINT(h));
        for (auto y = area.top; y < area.bottom; ++y)
            for (auto x = area.left; x < area.right; ++x)
                require(!copied[y * w + x]++);
    }
    const double scale = std::min(1280.0 / w, 720.0 / h);
    for (int y = 0; y < h; ++y)
        for (int x = 0; x < w; ++x) {
            const double left = 640 + (x - w * 0.5) * scale, top = 360 + (y - h * 0.5) * scale;
            bool intersects = false, adjacent = false;
            for (const auto &m : masks) {
                if (left < m.right && left + scale > m.left && top < m.bottom &&
                    top + scale > m.top)
                    intersects = true;
                if (left - scale <= m.right && left + 2 * scale >= m.left &&
                    top - scale <= m.bottom && top + 2 * scale >= m.top)
                    adjacent = true;
            }
            if (intersects)
                require(!copied[y * w + x]);
            if (!adjacent)
                require(copied[y * w + x]);
        }
}

int main() {
    for (Size s : {Size{320, 180}, Size{181, 320}, Size{343, 137}, Size{1920, 1080}}) {
        verify(s, {});
        verify(s, {{0, 0, 1280, 720}});
        verify(s, {{0, 0, 11, 11}, {480, 200, 800, 400}, {640, 360, 1279, 720}, {50, 90, 54, 93}});
        verify(s, {{100, 0, 101, 720}, {1, 359, 1279, 361}, {639, 0, 640, 719}});
    }
    std::vector<Mask> grid;
    for (UINT i = 0; i < 32; ++i) {
        grid.push_back({i * 40, 0, i * 40 + 5, 720});
        grid.push_back({0, i * 22, 1280, i * 22 + 5});
    }
    verify({641, 361}, grid);
    try {
        visibleAreas({10, 10}, grid.data(), 65);
        return 1;
    } catch (HRESULT) {
    }
    const Mask bad{900, 300, 100, 600};
    try {
        visibleAreas({10, 10}, &bad, 1);
        return 1;
    } catch (HRESULT) {
    }
    std::puts(
        "Native mask geometry passed: landscape, portrait, ultrawide, edges, overlap and 64 masks");
}
