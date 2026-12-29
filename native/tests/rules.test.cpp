#include "check.hpp"
#include "detect/rules.hpp"
#include <cstdio>

using detect::Kind;
using detect::Matcher;
using detect::Rules;
using detect::Word;

namespace {
// Lays words out with a normal space between them. A tilde marks a small gap.
std::vector<Word> line(const std::wstring &text) {
    std::vector<Word> words;
    float x = 0;
    bool start = true;
    for (wchar_t c : text) {
        if (c == L' ' || c == L'\t') {
            x += c == L' ' ? 12.F : 2.F;
            start = true;
            continue;
        }
        if (start)
            words.push_back({L"", x, x});
        start = false;
        words.back().text += c;
        words.back().right = x += 8;
    }
    return words;
}
const Matcher matcher(Rules{true, true, true, {L"Kowalski", L"Project Falcon"}});
bool finds(const wchar_t *text, Kind kind) {
    for (const auto &span : matcher.match(line(text), 20))
        if (span.kind == kind)
            return true;
    return false;
}
bool quiet(const wchar_t *text) {
    return matcher.match(line(text), 20).empty();
}
} // namespace

// Narrow fonts and tight text: the pieces of a line without its spaces.
Word joined(const std::wstring &text) {
    Word all{L"", 0, 0};
    for (const Word &word : line(text)) {
        all.text += word.text;
        all.right = word.right;
        if (detect::text::ordinary(word.text))
            all.ordinary += static_cast<int>(word.text.size());
    }
    return all;
}

int main() {
    for (const wchar_t *text :
         {L"Startup", L"startup", L"AI", L"it's", L"model,", L"(Friends)", L"A"})
        CHECK(detect::text::ordinary(text));
    for (const wchar_t *text : {L"xSGxrGUS", L"50%", L"r-1", L"OPenai", L"..."})
        CHECK(!detect::text::ordinary(text));
    // Title case changes as often as a key does.
    for (const wchar_t *text :
         {L"How Two Young Friends Built a Tool to Solve", L"Up to 50% Off Yearly Plans Save"})
        CHECK(matcher.match({joined(text)}, 20).empty());
    CHECK(!matcher.match({joined(L"xSGxrGUS3PSF GJptX11exJDD")}, 20).empty());

    CHECK(finds(L"Contact: maria.lopez@example.com", Kind::email));
    CHECK(finds(L"o.\tbrien@contoso.com", Kind::email));
    CHECK(finds(L"j.tamm*example.com", Kind::email));
    CHECK(quiet(L"thanks @fluvylearning for the tip"));
    CHECK(quiet(L"\u00a9 2026 Example Ltd"));

    CHECK(finds(L"4111 1111 1111 1111", Kind::card));
    CHECK(finds(L"card=4111-1111-1111-1111", Kind::card));
    CHECK(finds(L"4111 11l1 1O11 1111", Kind::card));
    CHECK(finds(L"5194-1334-5552$982", Kind::card));
    CHECK(quiet(L"2026-12-29 21:19:57 info ready"));
    CHECK(quiet(L"Order 20481 shipped, total $1,249.00"));

    // Assembled here, so that secret scanners do not report this file.
    CHECK(finds((std::wstring(L"API_KEY=sk") + L"-proj-xSGxrGUS3PSFGJptX11exJDD").c_str(),
                Kind::key));
    CHECK(finds((std::wstring(L"gh") + L"p_hTPlQRbkRCTlEPZNmTVcc5Jg61tNTOVWk1UU").c_str(),
                Kind::key));
    CHECK(finds(L"673666e267edbec706cf81f1b3fbb61d9e2ead07", Kind::key));
    CHECK(finds(L"password: hunter2", Kind::key));
    CHECK(quiet(L"https://docs.example.com/guide/getting-started"));
    CHECK(quiet(L"npm run build -- --watch=false"));
    CHECK(quiet(L"const total = items.reduce((a, b) => a + b, 0)"));

    // Numbers that are as long as an old card, and names from programs.
    CHECK(finds(L"4222222222222", Kind::card));
    for (const wchar_t *text :
         {L"1705786304569", L"9789519978110", L"+44 20 1459 9347",
          L"createWindowCaptureSession(id, 128)", L"MAX_RETRY_COUNT_PER_USER", L"No. 86755374"})
        CHECK(quiet(text));
    // The word in front of a card is not a part of it, even if it could be digits.
    for (const wchar_t *text : {L"dog 3746 411763 39959", L"is 5577 1902 8891 8924"}) {
        const auto spans = matcher.match(line(text), 20);
        CHECK(spans.size() == 1 && spans[0].left > line(text)[0].right);
    }
    // One group of a card was not read.
    CHECK(finds(L"5177 9255     6464", Kind::card));

    // The @ was read as a letter.
    const auto doubts = [](const wchar_t *text) { return matcher.doubts(line(text), 20).size(); };
    CHECK(doubts(L"user oliver.chenecontoso.de signed in") == 1);
    CHECK(doubts(L"user marta20Qnorthwind.co.uk signed in") == 1);
    CHECK(doubts(L"oliver.\tchenecontoso.de") == 1);
    for (const wchar_t *text : {L"docs.example.com", L"github.com", L"www.contoso.com",
                                L"example.co.uk", L"photo.jpg", L"Version 4.12.0"})
        CHECK(doubts(text) == 0);

    // Fields of a form.
    for (const wchar_t *text : {L"Password", L"Your password", L"API token", L"Seret"})
        CHECK(matcher.labels(line(text)));
    for (const wchar_t *text : {L"Company", L"Forgot your password?", L"Your password was changed"})
        CHECK(!matcher.labels(line(text)));
    for (const wchar_t *text : {L"travel8430", L"garden_result", L"sunshine"})
        CHECK(matcher.value(line(text)));
    for (const wchar_t *text : {L"Change", L"Show", L"Yuki Aziz Patel"})
        CHECK(!matcher.value(line(text)));

    CHECK(finds(L"Assigned to Kowalski", Kind::word));
    CHECK(finds(L"Assigned to KowaIsk1", Kind::word));
    CHECK(finds(L"Re: project falcon", Kind::word));
    CHECK(quiet(L"The quick brown fox"));

    // Nothing is hidden that was not asked for.
    CHECK(!Matcher(Rules{false, false, false, {}}).active());
    CHECK(Matcher(Rules{false, true, false, {}}).match(line(L"a.b@example.com"), 20).empty());
    std::puts("rules ok");
}
