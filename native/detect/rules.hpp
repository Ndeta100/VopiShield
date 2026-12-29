#pragma once
#include <algorithm>
#include <cstdint>
#include <cwctype>
#include <string>
#include <string_view>
#include <vector>

// Decides which words of a line are private. The reader confuses similar
// characters (0 O, 1 l I, 5 S), so every rule accepts look-alikes. When in
// doubt a rule hides: a box too many is better than a leak.
namespace detect {
struct Word {
    std::wstring text;
    float left, right;
    // Characters that came from ordinary words, when pieces were joined.
    int ordinary = 0;
};
enum class Kind : std::uint8_t { email, card, key, word, unread };
struct Span {
    float left, right;
    Kind kind;
};
struct Rules {
    bool emails = true, cards = true, keys = true;
    std::vector<std::wstring> words;
};

namespace text {
inline bool digit(wchar_t c) {
    return c >= L'0' && c <= L'9';
}
inline bool letter(wchar_t c) {
    return std::iswalpha(c) != 0;
}
inline bool dash(wchar_t c) {
    return c == L'-' || c == L'_' || (c >= 0x2010 && c <= 0x2015) || c == 0x2212;
}
inline bool at(wchar_t c) {
    return c == L'@' || c == 0xA9 || c == 0xAE;
}
// Signs the reader returns when it merges @ with its neighbours.
inline bool likeAt(wchar_t c) {
    return at(c) || c == L'*' || c == L'&' || c == L'%' || c == L'$' || c == 0x20AC || c == 0xA2 ||
           c == 0xAB || c == 0xBB || c == 0x2022;
}
// The digit a character may be, or -1.
inline int likeDigit(wchar_t c) {
    if (digit(c))
        return c - L'0';
    switch (c) {
    case L'O':
    case L'o':
    case L'Q':
    case L'D':
    case L'e':
    case 0xD8:
    case 0xF8:
        return 0;
    case L'I':
    case L'l':
    case L'i':
    case L'|':
    case L'!':
        return 1;
    case L'Z':
    case L'z':
        return 2;
    case L'S':
    case L's':
        return 5;
    case L'G':
    case L'b':
        return 6;
    case L'B':
        return 8;
    case L'g':
    case L'q':
        return 9;
    default:
        return -1;
    }
}
// One shape for all look-alikes, for comparing with chosen words.
inline std::wstring shape(std::wstring_view value) {
    std::wstring out;
    for (wchar_t c : value) {
        c = static_cast<wchar_t>(std::towlower(c));
        if (std::iswspace(c) || c == L'.' || c == L',' || c == L'\'' || dash(c))
            continue;
        if (c == L'0' || c == 0xF8)
            c = L'o';
        else if (c == L'1' || c == L'i' || c == L'|' || c == L'!')
            c = L'l';
        else if (c == L'5')
            c = L's';
        out += c;
    }
    return out;
}
// A word as in normal writing: "startup", "Startup", "AI," or "it's".
inline bool ordinary(std::wstring_view value) {
    int letters = 0;
    bool lower = false;
    for (const wchar_t &c : value) {
        if (!letter(c)) {
            if (digit(c) || dash(c) || c == L'/' || c == L'+' || c == L'=')
                return false;
            continue;
        }
        const bool isLower = std::iswlower(c) != 0;
        if (!isLower && lower)
            return false;
        lower = lower || isLower;
        // "OPenai" is not written like a word, "Startup" and "AI" are.
        if (isLower && letters > 1 && std::iswupper(value[&c - &value[0] - 1]))
            return false;
        ++letters;
    }
    return letters > 0;
}
} // namespace text

class Matcher {
    Rules rules;
    std::vector<std::wstring> wanted;

    static bool tokenPart(wchar_t c) {
        return std::iswalnum(c) || text::dash(c) || c == L'.' || c == L'/' || c == L'+' ||
               c == L'=' || c == L'\'' || c == L'~';
    }
    // How often a token changes between lower case, upper case and digits.
    static int switches(std::wstring_view value) {
        int count = 0, before = -1;
        for (wchar_t c : value) {
            const int type = text::digit(c) ? 0 : std::iswupper(c) ? 1 : std::iswlower(c) ? 2 : -1;
            if (type < 0)
                continue;
            // "Hello" is a word, not a change of type.
            if (before >= 0 && type != before && !(before == 1 && type == 2))
                ++count;
            before = type;
        }
        return count;
    }
    static bool hex(std::wstring_view value) {
        std::size_t good = 0, digits = 0;
        for (wchar_t c : value) {
            const auto low = std::towlower(c);
            good += text::likeDigit(c) >= 0 || (low >= L'a' && low <= L'f');
            digits += text::digit(c);
        }
        return value.size() >= 24 && good * 20 >= value.size() * 19 && digits * 6 >= value.size();
    }
    static bool random(std::wstring_view value) {
        std::size_t plain = 0;
        for (wchar_t c : value)
            plain += std::iswalnum(c) != 0;
        if (plain < 8)
            return false;
        return switches(value) * 7 >= static_cast<int>(plain);
    }
    // "How Two Friends" without its spaces changes case as often as a key does.
    static bool random(const Word &word) {
        return word.ordinary * 2 <= static_cast<int>(word.text.size()) && random(word.text);
    }
    static bool knownPrefix(std::wstring_view raw) {
        static constexpr std::wstring_view prefixes[] = {
            L"sk-",        L"sk_",  L"pk_",  L"rk_", L"ghp_",   L"gho_",   L"ghs_",
            L"github_pat", L"akia", L"asia", L"eyj", L"xox",    L"aiza",   L"glpat",
            L"npm_",       L"hf_",  L"ya29", L"sg.", L"whsec_", L"dop_v1", L"shpat_"};
        const auto same = [](wchar_t a, wchar_t b) {
            if (text::dash(a) && text::dash(b))
                return true;
            return text::shape({&a, 1}) == text::shape({&b, 1});
        };
        for (const auto prefix : prefixes)
            if (raw.size() >= prefix.size() + 8 &&
                std::equal(prefix.begin(), prefix.end(), raw.begin(), same))
                return true;
        return false;
    }
    static bool label(std::wstring_view raw) {
        static constexpr std::wstring_view names[] = {
            L"password", L"passwd", L"passcode",   L"secret",    L"apikey",
            L"token",    L"bearer", L"privatekey", L"accesskey", L"clientsecret"};
        const std::wstring value = text::shape(raw);
        for (const auto name : names)
            if (value.size() >= name.size() && value.ends_with(text::shape(name)))
                return true;
        return false;
    }

    void emails(const std::vector<Word> &words, float height, std::vector<Span> &out) const {
        for (std::size_t i = 0; i < words.size(); ++i) {
            const auto &value = words[i].text;
            auto found = std::find_if(value.begin(), value.end(), text::at);
            if (found == value.end()) {
                // Another sign counts between a name and something like example.com.
                found = std::find_if(value.begin(), value.end(), text::likeAt);
                if (found == value.begin() || found == value.end() || !std::iswalnum(found[-1]))
                    continue;
                const auto dot = std::find(found, value.end(), L'.');
                if (dot - found < 3 || value.end() - dot < 3 || !text::letter(dot[1]))
                    continue;
            }
            std::size_t first = i, last = i;
            // The reader may split a name after a dot or before the sign.
            const auto close = [&](std::size_t a, std::size_t b) {
                return words[b].left - words[a].right < height * .45F;
            };
            const auto joins = [](wchar_t c) { return c == L'.' || c == L'+' || text::dash(c); };
            while (first > 0 && close(first - 1, first) &&
                   (joins(words[first - 1].text.back()) || joins(words[first].text.front()) ||
                    text::at(words[first].text.front())))
                --first;
            while (last + 1 < words.size() && close(last, last + 1) &&
                   (joins(words[last].text.back()) || joins(words[last + 1].text.front()) ||
                    text::at(words[last].text.back())))
                ++last;
            // @name alone is a public handle and (C) alone a notice.
            if (first == i && found == value.begin())
                continue;
            if (last == i && value.end() - found < 3)
                continue;
            out.push_back({words[first].left, words[last].right, Kind::email});
        }
    }
    void cards(const std::vector<Word> &words, std::vector<Span> &out) const {
        // Digits may be spread over several words, but nothing else may be between.
        for (std::size_t i = 0; i < words.size(); ++i) {
            int digits = 0, exact = 0, odd = 0;
            for (std::size_t j = i; j < words.size() && j < i + 12; ++j) {
                std::wstring_view part = words[j].text;
                // Skip a label such as "card=" in front.
                if (j == i)
                    if (const auto cut = part.find_last_of(L"=:#"); cut != part.npos)
                        part.remove_prefix(cut + 1);
                bool number = !part.empty();
                for (wchar_t c : part) {
                    if (text::dash(c) || c == L'.' || c == L',')
                        continue;
                    // One unreadable character does not make it another number.
                    if (text::likeDigit(c) < 0 && (++odd > 1 || c == L':' || c == L'/')) {
                        number = false;
                        break;
                    }
                    ++digits;
                    exact += text::digit(c);
                }
                if (!number || digits > 19)
                    break;
                if (digits >= 13 && exact * 10 >= digits * 6) {
                    const bool ends =
                        j + 1 == words.size() || text::likeDigit(words[j + 1].text[0]) < 0;
                    if (ends || digits >= 15) {
                        out.push_back({words[i].left, words[j].right, Kind::card});
                        if (ends)
                            break;
                    }
                }
            }
        }
    }
    void keys(const std::vector<Word> &words, std::vector<Span> &out) const {
        for (std::size_t i = 0; i < words.size(); ++i) {
            std::wstring_view value = words[i].text;
            if (value.find(L"://") != value.npos)
                continue;
            // NAME=value: judge the value, and trust the name.
            bool named = false;
            if (const auto cut = value.find_first_of(L"=:"); cut != value.npos) {
                named = label(value.substr(0, cut));
                if (named && cut + 1 == value.size() && i + 1 < words.size())
                    out.push_back({words[i + 1].left, words[i + 1].right, Kind::key});
                if (cut + 1 < value.size() && cut < value.size() / 2 + 8)
                    value.remove_prefix(cut + 1);
            } else if (text::shape(value) == L"bearer" && i + 1 < words.size() &&
                       words[i + 1].text.size() >= 8) {
                out.push_back({words[i + 1].left, words[i + 1].right, Kind::key});
            }
            const bool token = std::count_if(value.begin(), value.end(), tokenPart) * 20 >=
                               static_cast<std::ptrdiff_t>(value.size()) * 17;
            const bool secret = (named && value.size() >= 4) || knownPrefix(value) || hex(value) ||
                                (token && value.size() >= 20 && random(value) && random(words[i]));
            if (secret) {
                std::size_t last = i;
                // A key that was split in two has a random second half.
                while (last + 1 < words.size() && random(words[last + 1]))
                    ++last;
                out.push_back({words[i].left, words[last].right, Kind::key});
                i = last;
                continue;
            }
            std::size_t last = i, length = value.size();
            while (last + 1 < words.size() && random(words[last]) && random(words[last + 1]))
                length += words[++last].text.size();
            if (last > i && length >= 18) {
                out.push_back({words[i].left, words[last].right, Kind::key});
                i = last;
            }
        }
    }
    // Edits needed to find `want` anywhere in `line`, and where it ends.
    void chosen(const std::vector<Word> &words, std::vector<Span> &out) const {
        if (wanted.empty())
            return;
        std::wstring line;
        std::vector<std::size_t> owner;
        for (std::size_t i = 0; i < words.size(); ++i)
            for (wchar_t c : text::shape(words[i].text)) {
                line += c;
                owner.push_back(i);
            }
        for (const auto &want : wanted) {
            const int allowed = static_cast<int>(want.size()) / 7;
            const std::size_t rows = want.size() + 1;
            // cost and start of the best match ending at each position
            std::vector<int> cost(rows), next(rows);
            std::vector<std::size_t> from(rows, 0), begin(rows, 0);
            for (std::size_t r = 0; r < rows; ++r)
                cost[r] = static_cast<int>(r);
            for (std::size_t c = 0; c < line.size(); ++c) {
                next[0] = 0;
                begin[0] = c + 1;
                for (std::size_t r = 1; r < rows; ++r) {
                    next[r] = cost[r - 1] + (want[r - 1] != line[c]);
                    begin[r] = from[r - 1];
                    if (cost[r] + 1 < next[r])
                        next[r] = cost[r] + 1, begin[r] = from[r];
                    if (next[r - 1] + 1 < next[r])
                        next[r] = next[r - 1] + 1, begin[r] = begin[r - 1];
                }
                std::swap(cost, next);
                std::swap(from, begin);
                if (cost[rows - 1] <= allowed && from[rows - 1] <= c)
                    out.push_back(
                        {words[owner[from[rows - 1]]].left, words[owner[c]].right, Kind::word});
            }
        }
    }

public:
    explicit Matcher(Rules value = {}) : rules(std::move(value)) {
        for (const auto &word : rules.words)
            if (auto shaped = text::shape(word); shaped.size() >= 2)
                wanted.push_back(std::move(shaped));
    }
    bool active() const { return rules.emails || rules.cards || rules.keys || !wanted.empty(); }
    // Words must be ordered from left to right. Height is that of the line.
    std::vector<Span> match(const std::vector<Word> &words, float height) const {
        std::vector<Span> found, out;
        if (rules.emails)
            emails(words, height, found);
        if (rules.cards)
            cards(words, found);
        if (rules.keys)
            keys(words, found);
        chosen(words, found);
        std::sort(found.begin(), found.end(),
                  [](const Span &a, const Span &b) { return a.left < b.left; });
        for (const Span &span : found)
            if (!out.empty() && span.left <= out.back().right)
                out.back().right = std::max(out.back().right, span.right);
            else
                out.push_back(span);
        return out;
    }
};
} // namespace detect
