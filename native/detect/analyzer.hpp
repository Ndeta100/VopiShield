#pragma once
#include "reader.hpp"
#include "rules.hpp"

// Reads a line and returns the parts to hide, in image pixels. Text that is
// visible but could not be read is hidden too.
namespace detect {
// Text on a plain background, as in documents, chats and code. Photos and video
// also contain letter-like shapes, but their shades are never this even.
inline bool plainBackground(const Gray &image, const Box &box) {
    int histogram[256]{};
    for (int y = box.top; y < box.bottom; ++y)
        for (int x = box.left; x < box.right; ++x)
            ++histogram[image.row(y)[x]];
    const int most = static_cast<int>(std::max_element(histogram, histogram + 256) - histogram);
    int even = 0;
    for (int i = std::max(0, most - 1); i <= std::min(255, most + 1); ++i)
        even += histogram[i];
    return even * 100 >= box.width() * box.height() * 45;
}
// A line of text has empty space above and below. The edge of a button, a card
// or a picture does not.
inline bool standsAlone(const Gray &image, const Box &box) {
    int histogram[256]{};
    for (int y = box.top; y < box.bottom; ++y)
        for (int x = box.left; x < box.right; ++x)
            ++histogram[image.row(y)[x]];
    const int most = static_cast<int>(std::max_element(histogram, histogram + 256) - histogram);
    int empty = 0, count = 0;
    // A line that is cut off by the edge of the picture has letters there.
    const auto check = [&](int y) {
        for (int x = box.left; x < box.right; ++x, ++count)
            empty += std::abs(image.row(y)[x] - most) <= 8;
    };
    if (box.top > 0)
        check(box.top), check(box.top + 1);
    if (box.bottom < image.height)
        check(box.bottom - 1), check(box.bottom - 2);
    return empty * 100 >= count * 70;
}
// The most edges that any row crosses.
inline int countStrokes(const Gray &image, const Box &box, int left, int right) {
    constexpr int contrast = 30;
    int most = 0;
    for (int y = box.top; y < box.bottom; ++y) {
        const auto *row = image.row(y) + box.left;
        int count = 0, direction = 0;
        for (int x = std::max(2, left); x < right; ++x) {
            const int step = row[x] - row[x - 2];
            const int now = step >= contrast ? 1 : step <= -contrast ? -1 : 0;
            count += now != 0 && now != direction;
            if (now)
                direction = now;
        }
        most = std::max(most, count);
    }
    return most;
}
// Letters are many strokes close together. Icons, buttons and folds are not.
inline bool strokes(const Gray &image, const Box &box, int left, int right) {
    // A line that is cut off is low but still has all its letters side by side.
    const int letters = (right - left) * 2 / std::max(10, box.height() - 6);
    return countStrokes(image, box, left, right) >= std::max(4, letters * 3 / 2);
}
// Which columns of a line hold ink. Columns of the background are empty.
inline std::vector<bool> inkColumns(const Gray &image, const Box &box) {
    constexpr int contrast = 36;
    int histogram[256]{};
    for (int y = box.top; y < box.bottom; ++y)
        for (int x = box.left; x < box.right; ++x)
            ++histogram[image.row(y)[x]];
    const int background =
        static_cast<int>(std::max_element(histogram, histogram + 256) - histogram);
    std::vector<bool> ink(box.width());
    for (int y = box.top; y < box.bottom; ++y) {
        const auto *row = image.row(y) + box.left;
        for (int x = 0; x < box.width(); ++x)
            if (std::abs(row[x] - background) >= contrast)
                ink[x] = true;
    }
    return ink;
}
// Boxes have a margin of three pixels above and below the letters.
inline int spaceWidth(int height, bool wide = false) {
    // Keys are split most often. Rather hide a neighbor than show their end.
    if (wide)
        return std::max(3, height * 22 / 100);
    return std::max(3, ((height - 6) * 19 + 50) / 100);
}
// The reader may split a word. Pieces without a real space between them are one.
inline std::vector<Word> joinPieces(const std::vector<Word> &words, int height, bool wide) {
    std::vector<Word> out;
    for (const Word &word : words) {
        const int ordinary = text::ordinary(word.text) ? static_cast<int>(word.text.size()) : 0;
        if (!out.empty() && word.left - out.back().right < float(spaceWidth(height, wide))) {
            out.back().text += word.text;
            out.back().right = std::max(out.back().right, word.right);
            out.back().ordinary += ordinary;
        } else {
            out.push_back(word);
            out.back().ordinary = ordinary;
        }
    }
    return out;
}
// The reader may stop too early. Hide up to the next real space.
inline void grow(Span &span, const std::vector<bool> &ink, int height) {
    const int space = spaceWidth(height, span.kind == Kind::key),
              width = static_cast<int>(ink.size());
    int left = std::clamp(static_cast<int>(span.left), 0, width - 1);
    for (int x = left, empty = 0; x >= 0 && empty < space; --x)
        if (ink[x])
            left = x, empty = 0;
        else
            ++empty;
    int right = std::clamp(static_cast<int>(span.right), 0, width - 1);
    for (int x = right, empty = 0; x < width && empty < space; ++x)
        if (ink[x])
            right = x, empty = 0;
        else
            ++empty;
    span.left = std::min(span.left, float(left));
    span.right = std::max(span.right, float(right + 1));
}
inline std::vector<Span> unreadParts(const Gray &image, const Box &box,
                                     const std::vector<bool> &ink, const std::vector<Word> &words) {
    const int height = box.height();
    std::vector<Span> parts;
    int start = -1, last = -1;
    const auto finish = [&] {
        // Icons, bullets and check marks are small. Words are wider.
        if (start >= 0 && last - start >= height * 2 && strokes(image, box, start, last + 1))
            parts.push_back({float(start), float(last + 1), Kind::unread});
        start = -1;
    };
    std::size_t next = 0;
    for (int x = 0; x < static_cast<int>(ink.size()); ++x) {
        while (next < words.size() && words[next].right + 2 < x)
            ++next;
        if (next < words.size() && words[next].left - 2 <= x) {
            finish();
            continue;
        }
        if (!ink[x])
            continue;
        if (start >= 0 && x - last > height)
            finish();
        if (start < 0)
            start = x;
        last = x;
    }
    finish();
    return parts;
}

// Lines that must be read, or else be covered.
inline bool mustRead(const Gray &image, const Box &box) {
    return plainBackground(image, box) &&
           (box.width() < box.height() * 3 || strokes(image, box, 0, box.width()));
}

class Analyzer {
    LineReader reader;

public:
    struct Result {
        std::vector<Word> words;
        std::vector<Span> spans;
        int passes{};
    };
    Result analyze(const Gray &image, const Box &box, const Matcher &matcher) {
        const bool plain = mustRead(image, box);
        Result best;
        std::vector<Span> unread;
        float missing = 0;
        // Small text reads best at twice its size. A line that stays partly
        // unread gets other chances, then it is covered.
        const auto ink = inkColumns(image, box);
        const int normal = box.height() > 40 ? 1 : 2;
        for (const auto &[scale, copies] : {std::pair{normal, 1}, std::pair{normal + 1, 1},
                                            std::pair{normal, 2}, std::pair{normal + 1, 2}}) {
            auto words = reader.read(image, box, scale, copies);
            auto parts = unreadParts(image, box, ink, words);
            float width = 0;
            for (const Span &part : parts)
                width += part.right - part.left;
            auto spans = matcher.match(words, float(box.height()));
            for (const bool wide : {false, true})
                for (const Span &span :
                     matcher.match(joinPieces(words, box.height(), wide), float(box.height())))
                    if (!wide || span.kind == Kind::key)
                        spans.push_back(span);
            // Anything private seen in any pass counts.
            best.spans.insert(best.spans.end(), spans.begin(), spans.end());
            if (!best.passes || width < missing) {
                missing = width;
                unread = std::move(parts);
                best.words = std::move(words);
            }
            ++best.passes;
            if (!plain || unread.empty())
                break;
        }
        // Without a single word it may as well be the edge of a button.
        if (plain && (!best.words.empty() || standsAlone(image, box)))
            best.spans.insert(best.spans.end(), unread.begin(), unread.end());
        for (Span &span : best.spans) {
            grow(span, ink, box.height());
            span.left = std::max(float(box.left), box.left + span.left - 3);
            span.right = std::min(float(box.right), box.left + span.right + 3);
        }
        // Two passes can find the same text. Count it once.
        std::sort(best.spans.begin(), best.spans.end(),
                  [](const Span &a, const Span &b) { return a.left < b.left; });
        std::vector<Span> merged;
        for (const Span &span : best.spans)
            if (!merged.empty() && span.left <= merged.back().right) {
                merged.back().right = std::max(merged.back().right, span.right);
                if (merged.back().kind == Kind::unread)
                    merged.back().kind = span.kind;
            } else
                merged.push_back(span);
        best.spans = std::move(merged);
        return best;
    }
};
} // namespace detect
