#pragma once
#include <algorithm>
#include <cstddef>
#include <cstdint>
#include <cstring>
#include <vector>

// NV12: a full-size brightness plane followed by interleaved half-size color.
// Limited-range BT.709, as cameras deliver it.
namespace nv12 {
constexpr std::size_t bytes(unsigned width, unsigned height) {
    return std::size_t(width) * height * 3 / 2;
}
struct Color {
    std::uint8_t y, u, v;
};
constexpr std::uint8_t luma(int r, int g, int b) {
    return std::uint8_t(16 + ((47 * r + 157 * g + 16 * b + 128) >> 8));
}
constexpr std::uint8_t chromaU(int r, int g, int b) {
    return std::uint8_t(128 + ((-26 * r - 86 * g + 112 * b + 128) >> 8));
}
constexpr std::uint8_t chromaV(int r, int g, int b) {
    return std::uint8_t(128 + ((112 * r - 102 * g - 10 * b + 128) >> 8));
}
// The same dark cover as every other output: #111827.
constexpr Color cover{luma(17, 24, 39), chromaU(17, 24, 39), chromaV(17, 24, 39)};

inline void fill(std::uint8_t *out, unsigned width, unsigned height, Color color) {
    const std::size_t pixels = std::size_t(width) * height;
    std::memset(out, color.y, pixels);
    for (std::size_t i = 0; i < pixels / 2; i += 2) {
        out[pixels + i] = color.u;
        out[pixels + i + 1] = color.v;
    }
}

// Expects tightly packed BGRA and even dimensions.
inline void fromBgra(const std::uint32_t *in, unsigned width, unsigned height, std::uint8_t *out) {
    for (std::size_t i = 0, n = std::size_t(width) * height; i < n; ++i) {
        const std::uint32_t p = in[i];
        out[i] = luma((p >> 16) & 255, (p >> 8) & 255, p & 255);
    }
    std::uint8_t *color = out + std::size_t(width) * height;
    for (unsigned y = 0; y < height; y += 2) {
        const std::uint32_t *top = in + std::size_t(y) * width, *low = top + width;
        for (unsigned x = 0; x < width; x += 2) {
            int r = 2, g = 2, b = 2;
            for (const std::uint32_t p : {top[x], top[x + 1], low[x], low[x + 1]}) {
                r += (p >> 16) & 255;
                g += (p >> 8) & 255;
                b += p & 255;
            }
            *color++ = chromaU(r >> 2, g >> 2, b >> 2);
            *color++ = chromaV(r >> 2, g >> 2, b >> 2);
        }
    }
}

namespace detail {
struct Step {
    unsigned low, high, weight;
};
// Center-aligned sample positions with 8-bit weights, clamped at the edges.
inline std::vector<Step> steps(unsigned from, unsigned to) {
    std::vector<Step> result(to);
    for (unsigned i = 0; i < to; ++i) {
        const std::int64_t position =
            std::max<std::int64_t>(0, ((2 * std::int64_t(i) + 1) * from * 128) / to - 128);
        const unsigned low = std::min(unsigned(position >> 8), from - 1);
        result[i] = {low, std::min(low + 1, from - 1), unsigned(position & 255)};
    }
    return result;
}
inline void plane(const std::uint8_t *in, unsigned width, unsigned height, std::uint8_t *out,
                  unsigned toWidth, unsigned toHeight, unsigned channels) {
    const auto across = steps(width, toWidth), down = steps(height, toHeight);
    for (const Step &row : down) {
        const std::uint8_t *top = in + std::size_t(row.low) * width * channels;
        const std::uint8_t *low = in + std::size_t(row.high) * width * channels;
        for (const Step &column : across)
            for (unsigned c = 0; c < channels; ++c) {
                const unsigned a = column.low * channels + c, b = column.high * channels + c;
                const unsigned upper = top[a] * (256 - column.weight) + top[b] * column.weight;
                const unsigned lower = low[a] * (256 - column.weight) + low[b] * column.weight;
                *out++ = std::uint8_t(
                    (upper * (256 - row.weight) + lower * row.weight + (1u << 15)) >> 16);
            }
    }
}
} // namespace detail

inline void scale(const std::uint8_t *in, unsigned width, unsigned height, std::uint8_t *out,
                  unsigned toWidth, unsigned toHeight) {
    if (width == toWidth && height == toHeight) {
        std::memcpy(out, in, bytes(width, height));
        return;
    }
    detail::plane(in, width, height, out, toWidth, toHeight, 1);
    detail::plane(in + std::size_t(width) * height, width / 2, height / 2,
                  out + std::size_t(toWidth) * toHeight, toWidth / 2, toHeight / 2, 2);
}
} // namespace nv12
