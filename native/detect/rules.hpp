#pragma once
#include <algorithm>
#include <cstdint>
#include <cwctype>
#include <optional>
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
           c == 0xAB || c == 0xBB || c == 0x2022 || c == L'>';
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
// A name from a program, such as "getUserName": capitals only start words.
inline bool programName(std::wstring_view value) {
    int run = 0, parts = 0;
    for (wchar_t c : value) {
        if (c == L'(')
            break;
        // An l or an o in the middle of a word.
        if ((c == L'1' || c == L'0') && run > 1)
            c = L'l';
        if (digit(c))
            return false;
        if (std::iswupper(c)) {
            if (parts && run < 3)
                return false;
            run = 1;
            ++parts;
        } else if (std::iswlower(c)) {
            parts += parts == 0;
            ++run;
        } else if (!dash(c))
            return false;
    }
    return parts > 1 && run >= 3;
}
// Ends like a mail address: "nowebereexample.net", "x.co.uk". The reader often
// takes the @ of a small font for a letter.
inline bool endsLikeAddress(std::wstring_view value) {
    while (!value.empty() && !std::iswalnum(value.back()))
        value.remove_suffix(1);
    while (!value.empty() && !std::iswalnum(value.front()))
        value.remove_prefix(1);
    const auto dot = value.rfind(L'.');
    if (dot == value.npos || dot < 6)
        return false;
    for (wchar_t c : value.substr(0, dot))
        if (c < 0x80 && !std::iswalnum(c) && !dash(c) && c != L'.' && c != L'+')
            return false;
    static constexpr std::wstring_view endings[] = {
        L"com", L"org", L"net", L"edu", L"gov", L"info", L"uk", L"de", L"fr", L"es",   L"it", L"nl",
        L"eu",  L"io",  L"co",  L"us",  L"ca",  L"au",   L"ch", L"at", L"be", L"se",   L"no", L"dk",
        L"fi",  L"pl",  L"pt",  L"br",  L"in",  L"jp",   L"cm", L"ai", L"me", L"corn", L"ccn"};
    const auto last = shape(value.substr(dot + 1));
    return std::any_of(std::begin(endings), std::end(endings), [&](std::wstring_view ending) {
        const auto want = shape(ending);
        // A quote mark behind it may have become one more letter.
        if (last == want)
            return true;
        return (want.size() == 3 || want == L"de" || want == L"uk") &&
               last.size() == want.size() + 1 && last.starts_with(want) &&
               std::wstring_view(L"anol").find(last.back()) != std::wstring_view::npos;
    });
}
// The address of a site and not of a person: "docs.example.com", "github.com".
inline bool siteName(std::wstring_view value) {
    while (!value.empty() && !std::iswalnum(value.front()))
        value.remove_prefix(1);
    static constexpr std::wstring_view hosts[] = {
        L"www",  L"docs", L"api",     L"app", L"blog",   L"cdn", L"dev",  L"en",
        L"help", L"news", L"support", L"m",   L"static", L"my",  L"shop", L"store"};
    const auto dot = value.find(L'.');
    const auto first = value.substr(0, dot);
    if (std::find(std::begin(hosts), std::end(hosts), first) != std::end(hosts))
        return true;
    // "example.co.uk" has no more parts than "example.com".
    auto end = value.rfind(L'.');
    if (value.size() - end <= 3 && end != dot)
        if (const auto before = value.rfind(L'.', end - 1); end - before <= 4)
            end = before;
    // Names of sites are short words. A person and a site in one are longer.
    return dot == end && first.size() < 14 &&
           std::none_of(
               first.begin(), first.end(),
               [](wchar_t c) { return digit(c) || dash(c) || c == L'+'; });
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
        // Capitals and digits in one long word, such as the keys of AWS.
        const auto digits = std::count_if(value.begin(), value.end(), text::digit);
        if (plain >= 18 && digits >= 2 && plain - std::size_t(digits) >= 8 &&
            switches(value) >= 2 &&
            std::none_of(value.begin(), value.end(), [](wchar_t c) { return std::iswlower(c); }))
            return true;
        return switches(value) * 7 >= static_cast<int>(plain) && !text::programName(value);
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
    // An address whose @ was read as a letter. It can be split at a dot:
    // "oliver. chenecontoso.de". Returns its first word.
    static std::optional<std::size_t> doubtful(const std::vector<Word> &words, std::size_t i,
                                               float height) {
        std::wstring value = words[i].text;
        std::size_t first = i;
        while (first > 0 && words[first].left - words[first - 1].right < height * .2F &&
               (words[first - 1].text.ends_with(L'.') || words[first].text.starts_with(L'.')))
            value.insert(0, words[--first].text);
        if (std::any_of(value.begin(), value.end(), text::at) || !text::endsLikeAddress(value) ||
            text::siteName(value))
            return {};
        return first;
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

    // One letter of a small label may be missing or wrong: "Seret".
    static bool nearLabel(std::wstring_view raw) {
        // "Forgot your password?" is a link.
        if (raw.ends_with(L'?'))
            return false;
        if (label(raw))
            return true;
        const std::wstring value = text::shape(raw);
        for (const std::wstring_view name : {L"password", L"passcode", L"secret"}) {
            const auto want = text::shape(name);
            std::size_t same = 0, tail = 0;
            const auto least = std::min(want.size(), value.size());
            while (same < least && want[same] == value[same])
                ++same;
            while (tail < least - same &&
                   want[want.size() - 1 - tail] == value[value.size() - 1 - tail])
                ++tail;
            if (std::max(want.size(), value.size()) - same - tail <= 1)
                return true;
        }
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
            const auto close = [&](std::size_t a, std::size_t b, float share = .3F) {
                return words[b].left - words[a].right < height * share;
            };
            // "Thanks @team" has a real space, a name before its own @ has not.
            constexpr float tight = .15F;
            const auto joins = [](wchar_t c) { return c == L'.' || c == L'+' || text::dash(c); };
            while (first > 0 && close(first - 1, first) &&
                   (joins(words[first - 1].text.back()) || joins(words[first].text.front()) ||
                    text::digit(words[first].text.front()) ||
                    (text::at(words[first].text.front()) && close(first - 1, first, tight))))
                --first;
            while (last + 1 < words.size() && close(last, last + 1) &&
                   (joins(words[last].text.back()) || joins(words[last + 1].text.front()) ||
                    text::at(words[last].text.back())))
                ++last;
            // A name of a site that was split: "fabri kam. com".
            std::wstring site = words[last].text;
            const auto whole = [&] {
                const auto sign = std::find_if(site.begin(), site.end(), text::likeAt);
                const auto from = sign == site.end() ? site.begin() : sign + 1;
                return text::endsLikeAddress(L"someone" + std::wstring(from, site.end()));
            };
            for (int more = 0;
                 more < 4 && last + 1 < words.size() && !whole() && close(last, last + 1, .45F) &&
                 (std::iswlower(words[last + 1].text[0]) || words[last + 1].text[0] == L'.');
                 ++more)
                site += words[++last].text;
            // @name alone is a public handle and (C) alone a notice.
            if (first == i && found == value.begin())
                continue;
            if (last != i && !whole() && site.find(L'.') == site.npos)
                last = i;
            if (last == i && value.end() - found < 3)
                continue;
            float right = words[last].right;
            // The ending after the last dot was not read.
            if (words[last].text.ends_with(L'.')) {
                right += height * 2;
                if (last + 1 < words.size())
                    right = std::max(words[last].right, std::min(right, words[last + 1].left));
            }
            out.push_back({words[first].left, right, Kind::email});
        }
    }
    // Cards with 13 or 14 digits start with 4 or 3. Times in milliseconds and
    // the numbers of books, which are as long, start with 1 and 9.
    static bool oldCard(std::wstring_view value) {
        const auto first = std::find_if(value.begin(), value.end(), text::digit);
        return first != value.end() && (*first == L'3' || *first == L'4');
    }
    void cards(const std::vector<Word> &words, std::vector<Span> &out) const {
        // Digits may be spread over several words, but nothing else may be between.
        for (std::size_t i = 0; i < words.size(); ++i) {
            int digits = 0, exact = 0, odd = 0;
            for (std::size_t j = i; j < words.size() && j < i + 12; ++j) {
                std::wstring_view part = words[j].text;
                // +44 20 1234 5678 is a phone number.
                if (part.starts_with(L"+"))
                    break;
                // "is 5577" and "dog 3746" are not longer numbers.
                const auto real = std::count_if(part.begin(), part.end(), text::digit);
                if (j == i && real * 2 < static_cast<std::ptrdiff_t>(part.size()))
                    break;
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
                    if (digits < 15 && !oldCard(words[i].text))
                        continue;
                    if (ends || digits >= 15) {
                        out.push_back({words[i].left, words[j].right, Kind::card});
                        if (ends)
                            break;
                    }
                }
            }
        }
    }
    // "5177 9255 ____ 6464": the reader skipped one group.
    static void brokenCards(const std::vector<Word> &words, std::vector<Span> &out) {
        const auto group = [](const Word &word) {
            return word.text.size() == 4 &&
                   std::count_if(word.text.begin(), word.text.end(), text::digit) >= 3;
        };
        for (std::size_t i = 0; i + 2 < words.size(); ++i)
            if (group(words[i]) && group(words[i + 1]) && group(words[i + 2])) {
                const float width = words[i].right - words[i].left;
                const float a = words[i + 1].left - words[i].right,
                            b = words[i + 2].left - words[i + 1].right;
                if (std::max(a, b) > width && std::max(a, b) < width * 2 &&
                    std::min(a, b) < width / 2)
                    out.push_back({words[i].left, words[i + 2].right, Kind::card});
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
                named = named && cut + 1 < value.size();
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
    // Worth another look: probably addresses whose @ was not recognized.
    std::vector<Span> doubts(const std::vector<Word> &words, float height) const {
        std::vector<Span> out;
        for (std::size_t i = 0; rules.emails && i < words.size(); ++i)
            if (const auto first = doubtful(words, i, height))
                out.push_back({words[*first].left, words[i].right, Kind::email});
        return out;
    }
    // Names of sites that were read well enough to leave them alone.
    std::vector<Span> sites(const std::vector<Word> &words) const {
        std::vector<Span> out;
        for (const Word &word : words)
            if (text::endsLikeAddress(word.text) && text::siteName(word.text))
                out.push_back({word.left, word.right, Kind::email});
        return out;
    }
    // A line that only names what stands next to it or below: "Your password".
    bool labels(const std::vector<Word> &words) const {
        return rules.keys && !words.empty() && words.size() <= 4 && nearLabel(words.back().text) &&
               std::all_of(words.begin(), words.end(), [](const Word &word) {
                   return std::none_of(word.text.begin(), word.text.end(), text::digit);
               });
    }
    // One word that can be a password. "Change" and "Show" are buttons.
    bool value(const std::vector<Word> &words) const {
        if (!rules.keys || words.empty() || words.size() > 2)
            return false;
        std::wstring all;
        for (const Word &word : words)
            all += word.text;
        return all.size() >= 4 && !(std::iswupper(all[0]) && text::ordinary(all));
    }
    static bool mixed(const std::vector<Word> &words) {
        if (words.size() != 1)
            return false;
        const auto &value = words[0].text;
        // "IMG_2041.jpg" and "github.com" have dots.
        return value.find(L'.') == value.npos && !text::programName(value) &&
               std::any_of(value.begin(), value.end(), text::letter) &&
               std::any_of(value.begin(), value.end(),
                           [](wchar_t c) { return !text::letter(c) && c != L'.' && c != L','; });
    }
    // Words must be ordered from left to right. Height is that of the line.
    std::vector<Span> match(const std::vector<Word> &words, float height) const {
        std::vector<Span> found, out;
        if (rules.emails)
            emails(words, height, found);
        if (rules.cards) {
            cards(words, found);
            brokenCards(words, found);
        }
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
