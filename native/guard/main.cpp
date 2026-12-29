#ifndef _WIN32_WINNT
#define _WIN32_WINNT 0x0A00
#endif
#define WIN32_LEAN_AND_MEAN
#define NOMINMAX
#include <windows.h>
#include <charconv>
#include <cstdio>
#include <string>
#include <string_view>
#include "gate.hpp"

using shield::Gate;
using shield::Id;

struct Window {
    HWND handle{};
    DWORD process{}, thread{};
    LONG width{}, height{};
    bool bind(Id value) {
        handle = reinterpret_cast<HWND>(static_cast<UINT_PTR>(value));
        if (!handle)
            return true; // Synthetic practice slide.
        RECT rect{};
        thread = GetWindowThreadProcessId(handle, &process);
        if (!thread || !GetClientRect(handle, &rect))
            return false;
        width = rect.right;
        height = rect.bottom;
        return width > 0 && height > 0 && valid();
    }
    bool valid() const {
        if (!handle)
            return true;
        DWORD pid{};
        RECT rect{};
        return IsWindowVisible(handle) && !IsIconic(handle) &&
               GetWindowThreadProcessId(handle, &pid) == thread && pid == process &&
               GetClientRect(handle, &rect) && rect.right == width && rect.bottom == height;
    }
};

static Gate gate;
static Window source;

static void send(const char *type, Id id = 0) {
    std::printf("%s %llu\n", type, static_cast<unsigned long long>(id));
    std::fflush(stdout);
}

static void interrupt(const char *reason) {
    gate.cover();
    send(reason, gate.session);
}

static void check() {
    if (gate.state == Gate::State::covered)
        return;
    if (!source.valid())
        interrupt("!window");
    else if (gate.expired(GetTickCount64()))
        interrupt("!timeout");
}

static bool number(std::string_view &text, Id &value) {
    if (text.empty() || text.front() != ' ')
        return false;
    text.remove_prefix(1);
    const auto parsed = std::from_chars(text.data(), text.data() + text.size(), value);
    if (parsed.ec != std::errc{})
        return false;
    text.remove_prefix(parsed.ptr - text.data());
    return true;
}

// One reply per request. Unsolicited events always begin with '!'.
static void command(std::string_view text) {
    check();
    if (text == "C") {
        gate.cover();
        return send("OK");
    }
    const char op = text.empty() ? '?' : text.front();
    if (!text.empty())
        text.remove_prefix(1);
    Id id{}, seq{};
    if (number(text, id)) {
        if (op == 'P' && text.empty()) {
            gate.cover();
            if (source.bind(id))
                return send("PREVIEW", gate.preview());
        } else if (op == 'A' && text.empty() && gate.approve(id, GetTickCount64())) {
            return send("ARMED", id);
        } else if (op == 'F' && number(text, seq) && text.empty() &&
                   gate.frame(id, seq, GetTickCount64())) {
            return send("FRAME", seq);
        }
    }
    gate.cover();
    send("DENIED");
}

int main() {
    SetProcessDPIAware();
    HANDLE input = GetStdHandle(STD_INPUT_HANDLE);
    if (GetFileType(input) != FILE_TYPE_PIPE)
        return 2;
    const bool registered =
        RegisterHotKey(nullptr, 1, MOD_CONTROL | MOD_SHIFT | MOD_NOREPEAT, VK_F9);
    send("READY", registered ? 1 : 0);
    std::string line;
    for (;;) {
        MSG msg{};
        while (PeekMessageW(&msg, nullptr, 0, 0, PM_REMOVE)) {
            if (msg.message == WM_HOTKEY)
                interrupt("!shortcut");
        }
        check();
        DWORD available{};
        if (!PeekNamedPipe(input, nullptr, 0, nullptr, &available, nullptr))
            break;
        if (!available) {
            MsgWaitForMultipleObjectsEx(0, nullptr, gate.state == Gate::State::running ? 4 : 20,
                                        QS_ALLINPUT, MWMO_INPUTAVAILABLE);
            continue;
        }
        char buffer[256];
        DWORD read{};
        if (!ReadFile(input, buffer, sizeof buffer, &read, nullptr) || !read)
            break;
        for (DWORD i = 0; i < read; ++i) {
            if (buffer[i] == '\n') {
                command(line);
                line.clear();
            } else if (line.size() < 80)
                line += buffer[i];
            else
                return 3;
        }
    }
    if (registered)
        UnregisterHotKey(nullptr, 1);
    return 0;
}
