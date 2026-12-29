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
// How far the letters of a line are from its background. Faint text has little.
inline int inkStrength(const Gray &image, const Box &box) {
    int histogram[256]{};
    for (int y = box.top; y < box.bottom; ++y)
        for (int x = box.left; x < box.right; ++x)
            ++histogram[image.row(y)[x]];
    const int most = static_cast<int>(std::max_element(histogram, histogram + 256) - histogram);
    const int odd = std::max(2, box.width() * box.height() / 200);
    int seen = 0, strongest = 128;
    for (; strongest > 0; --strongest) {
        seen += most + strongest < 256 ? histogram[most + strongest] : 0;
        seen += most - strongest >= 0 ? histogram[most - strongest] : 0;
        if (seen >= odd)
            break;
    }
    return strongest;
}
// The most edges that any row crosses.
inline int countStrokes(const Gray &image, const Box &box, int left, int right) {
    const int contrast = std::clamp(inkStrength(image, box) * 2 / 5, 8, 30);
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
    int histogram[256]{};
    for (int y = box.top; y < box.bottom; ++y)
        for (int x = box.left; x < box.right; ++x)
            ++histogram[image.row(y)[x]];
    const int background =
        static_cast<int>(std::max_element(histogram, histogram + 256) - histogram);
    const int contrast = std::clamp(inkStrength(image, box) * 2 / 5, 10, 36);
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
// The height a line would have without the bubble or field around it.
inline int textHeight(const Gray &image, const Box &box) {
    int histogram[256]{};
    for (int y = box.top; y < box.bottom; ++y)
        for (int x = box.left; x < box.right; ++x)
            ++histogram[image.row(y)[x]];
    const int most = static_cast<int>(std::max_element(histogram, histogram + 256) - histogram);
    const int contrast = std::clamp(inkStrength(image, box) / 2, 10, 90);
    int first = -1, last = -1;
    for (int y = box.top; y < box.bottom; ++y) {
        int count = 0;
        for (int x = box.left; x < box.right; ++x)
            count += std::abs(image.row(y)[x] - most) >= contrast;
        if (count >= 3) {
            first = first < 0 ? y : first;
            last = y;
        }
    }
    return first < 0 ? box.height() : std::min(box.height(), last - first + 7);
}
// Letters of a code font all have the same width, so there is much space beside
// an i or a dot. Returns the least width of a real space, or 0 for other fonts.
inline float codeSpace(const std::vector<Word> &words) {
    std::vector<float> widths;
    std::size_t letters = 0;
    for (const Word &word : words)
        if (word.text.size() >= 4) {
            widths.push_back((word.right - word.left) / (float(word.text.size()) - .2F));
            letters += word.text.size();
        }
    std::vector<float> gaps;
    for (std::size_t i = 1; i < words.size(); ++i)
        gaps.push_back(words[i].left - words[i - 1].right);
    if (widths.size() < 2 || letters < 12)
        return 0;
    std::sort(gaps.begin(), gaps.end());
    std::sort(widths.begin(), widths.end());
    const float middle = widths[widths.size() / 2];
    // A space is as wide as a letter there, and much narrower elsewhere.
    if (gaps.back() < middle * .8F)
        return 0;
    const auto same = std::count_if(widths.begin(), widths.end(), [&](float width) {
        return std::abs(width - middle) <= middle * .05F;
    });
    return same * 10 >= static_cast<std::ptrdiff_t>(widths.size()) * 7 ? middle * .8F : 0;
}
// The reader may split a word. Pieces without a real space between them are one.
inline std::vector<Word> joinPieces(const std::vector<Word> &words, int height, bool wide) {
    const float space = std::max(float(spaceWidth(height, wide)), codeSpace(words));
    std::vector<Word> out;
    for (const Word &word : words) {
        const int ordinary = text::ordinary(word.text) ? static_cast<int>(word.text.size()) : 0;
        if (!out.empty() && word.left - out.back().right < space) {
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
inline void grow(Span &span, const std::vector<bool> &ink, int height, int least) {
    const int space = std::max(least, spaceWidth(height, span.kind == Kind::key)),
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
        // The line names a secret next to it, or could be such a secret.
        bool label{}, value{};
        // Looks like text, but nothing was read.
        bool silent{};
        // The value has digits or signs, as passwords do and names do not.
        bool mixed{};
    };
    Result analyze(const Gray &image, const Box &box, const Matcher &matcher) {
        const bool plain = mustRead(image, box);
        Result best;
        const int tall = textHeight(image, box);
        std::vector<Span> unread, doubts, known;
        float missing = 0, space = 0;
        // Small text reads best at twice its size. A line that stays partly
        // unread gets other chances, then it is covered.
        const auto ink = inkColumns(image, box);
        const int normal = box.height() > 40 ? 1 : 2;
        // A short word on its own, such as the name of a field, needs more size.
        const bool alone = plain && box.width() <= tall * 8;
        std::vector<std::pair<int, int>> ways{{normal, 1}};
        if (alone)
            ways.push_back({5, 2});
        ways.insert(ways.end(), {{normal + 1, 1}, {normal + 2, 1}, {normal, 2}, {normal + 1, 2}});
        for (const auto &[scale, copies] : ways) {
            auto words = reader.read(image, box, scale, copies);
            auto parts = unreadParts(image, box, ink, words);
            float width = 0;
            for (const Span &part : parts)
                width += part.right - part.left;
            const float height = float(tall);
            space = std::max(space, codeSpace(words));
            const auto pieces = joinPieces(words, tall, false);
            auto spans = matcher.match(words, height);
            for (const Span &span : matcher.match(pieces, height))
                spans.push_back(span);
            for (const Span &span : matcher.match(joinPieces(words, tall, true), height))
                if (span.kind == Kind::key)
                    spans.push_back(span);
            // Moving pictures are full of shapes that read like anything.
            if (plain)
                for (const auto &list :
                     {matcher.doubts(words, height), matcher.doubts(pieces, height)})
                    doubts.insert(doubts.end(), list.begin(), list.end());
            best.label |= matcher.labels(words);
            best.value |= matcher.value(pieces);
            best.mixed |= best.value && Matcher::mixed(pieces);
            // Anything private seen in any pass counts.
            best.spans.insert(best.spans.end(), spans.begin(), spans.end());
            if (!best.passes || width < missing) {
                missing = width;
                unread = std::move(parts);
                best.words = std::move(words);
            }
            ++best.passes;
            for (const auto &list : {matcher.sites(words), matcher.sites(pieces)})
                known.insert(known.end(), list.begin(), list.end());
            std::erase_if(doubts, [&](const Span &doubt) {
                if (std::any_of(known.begin(), known.end(), [&](const Span &span) {
                        return span.left < doubt.right && doubt.left < span.right;
                    }))
                    return true;
                return std::any_of(best.spans.begin(), best.spans.end(), [&](const Span &span) {
                    return span.kind == Kind::email && span.left < doubt.right &&
                           doubt.left < span.right;
                });
            });
            if (best.passes > int(alone) && doubts.empty() && (!plain || unread.empty()))
                break;
        }
        best.silent = best.words.empty() && box.width() >= box.height() * 2 &&
                      strokes(image, box, 0, box.width());
        // Read in every way, and still neither a site nor an address.
        best.spans.insert(best.spans.end(), doubts.begin(), doubts.end());
        // Without a single word it may as well be the edge of a button.
        if (plain && (!best.words.empty() || standsAlone(image, box)))
            best.spans.insert(best.spans.end(), unread.begin(), unread.end());
        for (Span &span : best.spans) {
            grow(span, ink, tall, static_cast<int>(space));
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
