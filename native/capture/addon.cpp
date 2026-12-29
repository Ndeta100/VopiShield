#ifndef _WIN32_WINNT
#define _WIN32_WINNT 0x0A00
#endif
#define NAPI_VERSION 8
#include "capture.hpp"
#include <node_api.h>
#include <memory>
#include <cstdio>
#include <cstring>

namespace bridge {
// Node and Electron expose the stable C ABI on their own executable.
template <class T> T symbol(const char *name) {
    auto entry = GetProcAddress(GetModuleHandleW(nullptr), name);
    T fn{};
    static_assert(sizeof fn == sizeof entry);
    std::memcpy(&fn, &entry, sizeof fn);
    return fn;
}
#define API(name) const auto name = symbol<decltype(&::name)>(#name)
API(napi_get_cb_info);
API(napi_get_buffer_info);
API(napi_get_value_uint32);
API(napi_create_buffer_copy);
API(napi_create_function);
API(napi_throw_error);
API(napi_add_env_cleanup_hook);

struct State {
    std::unique_ptr<wgc::Capture> active;
    // Set before the capture starts.
    detect::Rules rules{false, false, false, {}};
    bool pageOnly{};
    wgc::CoverStyle style;
    bool initialized{};
    ~State() {
        active.reset();
        if (initialized)
            RoUninitialize();
    }
};
void cleanup(void *data) {
    delete static_cast<State *>(data);
}

// Reported instead of a count when Windows cannot read text here.
constexpr uint32_t unavailable = 0xffffffff;

// One flag byte (emails, cards, keys, browser page only) and UTF-16 words, each ending in zero.
detect::Rules decodeRules(const void *buffer, size_t length) {
    if (length < 1 || (length - 1) % 2 != 0 || length > 1 + 2 * 64 * 65)
        throw E_INVALIDARG;
    const auto *bytes = static_cast<const uint8_t *>(buffer);
    detect::Rules rules{(bytes[0] & 1) != 0, (bytes[0] & 2) != 0, (bytes[0] & 4) != 0, {}};
    std::wstring word;
    for (size_t i = 1; i < length; i += 2) {
        const auto c = static_cast<wchar_t>(bytes[i] | bytes[i + 1] << 8);
        if (c) {
            word += c;
        } else if (!word.empty()) {
            rules.words.push_back(std::move(word));
            word.clear();
        }
    }
    if (!word.empty())
        throw E_INVALIDARG;
    return rules;
}

napi_value command(napi_env env, napi_callback_info info) {
    void *data{};
    napi_value args[2]{}, result{};
    size_t count = 2;
    uint32_t op{}, value{};
    if (napi_get_cb_info(env, info, &count, args, nullptr, &data) != napi_ok || count != 2 ||
        napi_get_value_uint32(env, args[0], &op) != napi_ok ||
        (op != 4 && op != 7 && napi_get_value_uint32(env, args[1], &value) != napi_ok)) {
        napi_throw_error(env, nullptr, "Invalid capture request");
        return nullptr;
    }
    auto &state = *static_cast<State *>(data);
    auto &active = state.active;
    struct Packet {
        uint32_t width, height, index, version;
        uint64_t handle;
        GUID name;
        uint32_t hidden, page, resized, minimized;
    } packet{};
    try {
        if (op == 0) {
            active.reset();
        } else if (op == 1 && value) {
            if (!state.initialized) {
                wgc::check(RoInitialize(RO_INIT_MULTITHREADED));
                state.initialized = true;
            }
            const auto window = reinterpret_cast<HWND>(static_cast<UINT_PTR>(value));
            try {
                active = std::make_unique<wgc::Capture>();
                active->style = state.style;
                active->start(window, state.rules, state.pageOnly);
            } catch (HRESULT error) {
                if (error != detect::Detector::unavailable)
                    throw;
                // The dashboard warns, and areas drawn by hand still work.
                active = std::make_unique<wgc::Capture>();
                active->style = state.style;
                active->start(window, {false, false, false, {}}, state.pageOnly);
                packet.hidden = unavailable;
            }
        } else if (op == 7) {
            void *buffer{};
            size_t length{};
            if (napi_get_buffer_info(env, args[1], &buffer, &length) != napi_ok)
                throw E_INVALIDARG;
            auto rules = decodeRules(buffer, length);
            state.pageOnly = (static_cast<const uint8_t *>(buffer)[0] & 8) != 0;
            if (active) {
                active->hideFrame(state.pageOnly);
                try {
                    active->hide(std::move(rules));
                } catch (HRESULT error) {
                    if (error != detect::Detector::unavailable)
                        throw;
                    packet.hidden = unavailable;
                }
            } else
                state.rules = std::move(rules);
        } else if (op == 8) {
            // 0x01000000 is frosted. Otherwise 0xRRGGBB is the color.
            const auto part = [value](int shift) { return float(value >> shift & 0xff) / 255; };
            state.style = {{part(16), part(8), part(0), 1}, (value & 0x01000000) != 0};
            if (active)
                active->paint(state.style);
        } else if (op == 6 && active) {
            active->output.resize(active->size, value >> 16, value & 0xffff);
        } else if ((op == 2 || op == 5) && active) {
            const int slot = op == 5 ? active->protectedFrame(value) : active->next();
            if (slot >= 0) {
                packet.width = op == 5 ? active->output.width : active->size.width;
                packet.height = op == 5 ? active->output.height : active->size.height;
                packet.index = slot;
                packet.version = active->version;
                packet.hidden = active->hidden;
                packet.name = active->slots[slot].name;
                packet.handle = reinterpret_cast<UINT_PTR>(active->slots[slot].handle);
            }
        } else if (op == 3 && active && value < active->slots.size()) {
            active->slots[value].busy = false;
        } else if (op == 4 && active) {
            void *buffer{};
            size_t length{};
            if (napi_get_buffer_info(env, args[1], &buffer, &length) != napi_ok || length < 4 ||
                (length - 4) % sizeof(wgc::Mask) != 0 || length > 4 + 64 * sizeof(wgc::Mask))
                throw E_INVALIDARG;
            std::array<wgc::Mask, 64> masks{};
            std::memcpy(&value, buffer, 4);
            std::memcpy(masks.data(), static_cast<const char *>(buffer) + 4, length - 4);
            active->configure(value, masks.data(), (length - 4) / sizeof(wgc::Mask));
        } else
            throw E_INVALIDARG;
        if (active) {
            packet.page = static_cast<uint32_t>(active->pageState());
            packet.resized = active->resized;
            packet.minimized = active->minimized;
        }
        if (napi_create_buffer_copy(env, sizeof packet, &packet, nullptr, &result) != napi_ok)
            throw E_OUTOFMEMORY;
        return result;
    } catch (HRESULT error) {
        char message[64];
        std::snprintf(message, sizeof message, "WGC error 0x%08lx",
                      static_cast<unsigned long>(error));
        napi_throw_error(env, nullptr, message);
    } catch (...) {
        napi_throw_error(env, nullptr, "Capture failed");
    }
    active.reset();
    return nullptr;
}
} // namespace bridge

NAPI_MODULE_INIT() {
    (void)exports;
    if (!bridge::napi_get_buffer_info || !bridge::napi_create_function ||
        !bridge::napi_get_cb_info || !bridge::napi_get_value_uint32 ||
        !bridge::napi_add_env_cleanup_hook || !bridge::napi_create_buffer_copy ||
        !bridge::napi_throw_error)
        return nullptr;
    auto *state = new bridge::State();
    napi_value fn{};
    if (bridge::napi_add_env_cleanup_hook(env, bridge::cleanup, state) != napi_ok) {
        delete state;
        return nullptr;
    }
    if (bridge::napi_create_function(env, "capture", NAPI_AUTO_LENGTH, bridge::command, state,
                                     &fn) != napi_ok)
        return nullptr;
    return fn;
}
