#pragma once
#include <algorithm>
#include <cstdint>
#include <cstdlib>
#include <vector>

// Finds everything that could be a line of text. It must not miss any: a line
// it skips is never read. Pictures may produce extra boxes, which only cost
// time.
namespace detect {
struct Gray {
    const std::uint8_t *data;
    int width, height, stride;
    const std::uint8_t *row(int y) const { return data + std::size_t(y) * stride; }
};
struct Box {
    int left, top, right, bottom;
    int width() const { return right - left; }
    int height() const { return bottom - top; }
};

class LineFinder {
    // Letters have vertical strokes. Eight columns share one cell.
    static constexpr int cell = 8, contrast = 14;
    static constexpr int tallest = 72;
    std::vector<std::uint8_t> ink;
    std::vector<int> parent, label;
    std::vector<Box> parts;
    int columns{}, rows{};

    int root(int i) {
        while (parent[i] != i)
            i = parent[i] = parent[parent[i]];
        return i;
    }
    void mark(const Gray &image) {
        columns = (image.width + cell - 1) / cell;
        rows = image.height;
        ink.assign(std::size_t(columns) * rows, 0);
        for (int y = 0; y < rows; ++y) {
            const auto *pixel = image.row(y);
            auto *out = &ink[std::size_t(y) * columns];
            for (int c = 0; c < columns; ++c) {
                const int from = std::max(1, c * cell), to = std::min(image.width, from + cell);
                int strongest = 0;
                for (int x = from; x < to; ++x)
                    strongest = std::max(strongest, std::abs(pixel[x] - pixel[x - 1]));
                out[c] = static_cast<std::uint8_t>(strongest >= contrast ? strongest : 0);
            }
        }
        // The sides of input fields and chat bubbles are faint and perfectly even.
        for (int c = 0; c < columns; ++c)
            for (int y = 0; y < rows;) {
                const int first = ink[std::size_t(y) * columns + c];
                int end = y + 1;
                while (end < rows && std::abs(ink[std::size_t(end) * columns + c] - first) <= 1)
                    ++end;
                if (first && first < 40 && end - y >= 14)
                    for (int i = y; i < end; ++i)
                        ink[std::size_t(i) * columns + c] = 0;
                y = end;
            }
        for (auto &value : ink)
            value = value != 0;
        // Frames and scroll bars are long vertical strokes, not letters.
        for (int c = 0; c < columns; ++c)
            for (int y = 0; y < rows;) {
                if (!ink[std::size_t(y) * columns + c]) {
                    ++y;
                    continue;
                }
                int end = y;
                while (end < rows && ink[std::size_t(end) * columns + c])
                    ++end;
                if (end - y > tallest)
                    for (int i = y; i < end; ++i)
                        ink[std::size_t(i) * columns + c] = 0;
                y = end;
            }
    }
    void connect() {
        parent.clear();
        label.assign(ink.size(), -1);
        parts.clear();
        for (int y = 0; y < rows; ++y)
            for (int c = 0; c < columns; ++c) {
                const int i = y * columns + c;
                if (!ink[i])
                    continue;
                int id = -1;
                const auto join = [&](int other) {
                    if (label[other] < 0)
                        return;
                    const int r = root(label[other]);
                    if (id < 0)
                        id = r;
                    else if (r != id)
                        parent[std::max(r, id)] = std::min(r, id), id = std::min(r, id);
                };
                // One empty cell between letters of a word is normal.
                for (int back = 1; back <= 2 && c >= back; ++back)
                    join(i - back);
                // The dot of an i and the bars of an = float above the rest.
                for (int up = 1; up <= 2 && y >= up; ++up)
                    join(i - up * columns);
                if (id < 0) {
                    id = static_cast<int>(parent.size());
                    parent.push_back(id);
                    parts.push_back({c, y, c + 1, y + 1});
                }
                label[i] = id;
                Box &box = parts[id];
                box.left = std::min(box.left, c);
                box.right = std::max(box.right, c + 1);
                box.top = std::min(box.top, y);
                box.bottom = std::max(box.bottom, y + 1);
            }
        for (int i = static_cast<int>(parent.size()) - 1; i >= 0; --i) {
            const int r = root(i);
            if (r == i)
                continue;
            parts[r] = {std::min(parts[r].left, parts[i].left),
                        std::min(parts[r].top, parts[i].top),
                        std::max(parts[r].right, parts[i].right),
                        std::max(parts[r].bottom, parts[i].bottom)};
            parts[i] = {0, 0, 0, 0};
        }
        std::erase_if(parts, [](const Box &box) { return box.width() == 0; });
    }
    // Tight lines touch through their g and l. Cut where the ink is thinnest.
    void split(const Box &box, std::vector<Box> &out, int depth = 0) {
        if (box.height() <= 30 || depth > 8) {
            out.push_back(box);
            return;
        }
        std::vector<int> amount(box.height());
        int most = 0;
        for (int y = box.top; y < box.bottom; ++y) {
            for (int c = box.left; c < box.right; ++c)
                amount[y - box.top] += ink[std::size_t(y) * columns + c];
            most = std::max(most, amount[y - box.top]);
        }
        int best = -1;
        for (int i = 7; i < box.height() - 7; ++i)
            if (best < 0 || amount[i] < amount[best])
                best = i;
        if (best < 0 || amount[best] * 4 > most) {
            out.push_back(box);
            return;
        }
        split({box.left, box.top, box.right, box.top + best}, out, depth + 1);
        split({box.left, box.top + best, box.right, box.bottom}, out, depth + 1);
    }
    // Words of one line belong together: a card number has spaces.
    static bool sameLine(const Box &a, const Box &b) {
        const int overlap = std::min(a.bottom, b.bottom) - std::max(a.top, b.top);
        const int low = std::min(a.height(), b.height()), high = std::max(a.height(), b.height());
        const int gap = (std::max(a.left, b.left) - std::min(a.right, b.right)) * cell;
        const int both = std::max(a.bottom, b.bottom) - std::min(a.top, b.top);
        return overlap * 2 >= low && high <= 40 && both * 3 <= high * 4 &&
               (high <= 26 || low * 2 >= high) && gap <= std::max(12, high * 4 / 5);
    }

public:
    // Pixel boxes, in reading order.
    std::vector<Box> find(const Gray &image) {
        mark(image);
        connect();
        std::vector<Box> pieces;
        for (const Box &part : parts)
            split(part, pieces);
        std::sort(pieces.begin(), pieces.end(),
                  [](const Box &a, const Box &b) { return a.left < b.left; });
        std::vector<Box> lines;
        for (const Box &piece : pieces) {
            Box merged = piece;
            // A piece can close the gap between two lines found so far.
            for (std::size_t i = 0; i < lines.size();)
                if (sameLine(lines[i], merged)) {
                    merged = {std::min(lines[i].left, merged.left),
                              std::min(lines[i].top, merged.top),
                              std::max(lines[i].right, merged.right),
                              std::max(lines[i].bottom, merged.bottom)};
                    lines.erase(lines.begin() + static_cast<std::ptrdiff_t>(i));
                    i = 0;
                } else
                    ++i;
            lines.push_back(merged);
        }
        // Lone specks are not text, unless they continue outside the picture.
        std::erase_if(lines, [&](const Box &box) {
            const bool cut = box.top <= 2 || box.bottom >= image.height - 3;
            return box.height() < (cut ? 1 : 4);
        });
        for (Box &box : lines) {
            box.left = std::max(0, box.left * cell - 4);
            box.right = std::min(image.width, box.right * cell + 4);
            box.top = std::max(0, box.top - 3);
            box.bottom = std::min(image.height, box.bottom + 3);
        }
        std::sort(lines.begin(), lines.end(), [](const Box &a, const Box &b) {
            return a.top != b.top ? a.top < b.top : a.left < b.left;
        });
        return lines;
    }
};
} // namespace detect
