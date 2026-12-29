#pragma once
#include "abi.hpp"
#include <algorithm>
#include <cmath>
#include <vector>

namespace wgc {
// UI coordinates are integral, half-open bounds in the 1280x720 preview.
// Keep the letterbox offset until after the inverse scale. Expand outward
// by one source texel so filtering at the preview edges cannot reveal a seam.
struct Mask {
    uint32_t left, top, right, bottom;
};
static_assert(sizeof(Mask) == 16);

inline std::vector<D3D11_BOX> visibleAreas(Size size, const Mask *masks, size_t count) {
    if (count > 64 || size.width <= 0 || size.height <= 0)
        throw E_INVALIDARG;
    const UINT w = size.width, h = size.height;
    const double scale = std::min(1280.0 / w, 720.0 / h);
    const double dx = (1280.0 - w * scale) / 2, dy = (720.0 - h * scale) / 2;
    const auto edge = [scale](UINT v, double offset, UINT limit, bool high) {
        const double x = std::clamp((v - offset) / scale, 0.0, double(limit));
        if (x == 0 || x == limit)
            return UINT(x);
        return high ? std::min(limit, UINT(std::ceil(x)) + 1)
                    : UINT(std::max(0.0, std::floor(x) - 1));
    };
    std::vector<D3D11_BOX> visible{{0, 0, 0, w, h, 1}}, next;
    for (size_t i = 0; i < count; ++i) {
        const auto m = masks[i];
        if (m.left >= m.right || m.top >= m.bottom || m.right > 1280 || m.bottom > 720)
            throw E_INVALIDARG;
        const UINT x0 = edge(m.left, dx, w, false), x1 = edge(m.right, dx, w, true);
        const UINT y0 = edge(m.top, dy, h, false), y1 = edge(m.bottom, dy, h, true);
        next.clear();
        // Subtract each mask from disjoint copy regions, once per edit.
        for (const auto &r : visible) {
            const UINT l = std::max(r.left, x0), t = std::max(r.top, y0);
            const UINT b = std::min(r.bottom, y1), right = std::min(r.right, x1);
            if (l >= right || t >= b) {
                next.push_back(r);
                continue;
            }
            if (t > r.top)
                next.push_back({r.left, r.top, 0, r.right, t, 1});
            if (b < r.bottom)
                next.push_back({r.left, b, 0, r.right, r.bottom, 1});
            if (l > r.left)
                next.push_back({r.left, t, 0, l, b, 1});
            if (right < r.right)
                next.push_back({right, t, 0, r.right, b, 1});
        }
        visible.swap(next);
    }
    return visible;
}
} // namespace wgc
