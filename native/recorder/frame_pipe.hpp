#pragma once
#include "camera_protocol.hpp"
#include "handle.hpp"
#include <atomic>
#include <condition_variable>
#include <cstring>
#include <memory>
#include <mutex>
#include <sddl.h>
#include <stdexcept>
#include <vector>

// Offers the newest approved frame to the camera service. Each client has its
// own thread and always skips to the latest frame, so a slow one can delay
// neither the clock nor a cover.
class FramePipe {
    struct Frame {
        camera::Header header;
        std::vector<std::uint8_t> pixels;
    };
    struct Client {
        FramePipe *owner{};
        Handle pipe, thread;
    };
    static constexpr int clients = 4;

    std::mutex lock;
    std::condition_variable changed;
    std::shared_ptr<const Frame> latest;
    std::uint64_t serial{};
    bool ending{};
    Handle stop;
    Client client[clients];

    // Waits for an overlapped call, and never leaves one behind.
    bool complete(HANDLE pipe, OVERLAPPED &pending, DWORD &count, DWORD timeout) {
        const HANDLE events[]{stop.value, pending.hEvent};
        const bool done = WaitForMultipleObjects(2, events, FALSE, timeout) == WAIT_OBJECT_0 + 1;
        if (!done)
            CancelIoEx(pipe, &pending);
        return GetOverlappedResult(pipe, &pending, &count, TRUE) && done;
    }
    bool connect(HANDLE pipe, HANDLE event) {
        OVERLAPPED pending{};
        pending.hEvent = event;
        if (ConnectNamedPipe(pipe, &pending) || GetLastError() == ERROR_PIPE_CONNECTED)
            return true;
        DWORD unused{};
        return GetLastError() == ERROR_IO_PENDING && complete(pipe, pending, unused, INFINITE);
    }
    bool send(HANDLE pipe, HANDLE event, const void *data, std::size_t size) {
        const auto *bytes = static_cast<const std::uint8_t *>(data);
        while (size) {
            OVERLAPPED pending{};
            pending.hEvent = event;
            DWORD sent{};
            if (!WriteFile(pipe, bytes, static_cast<DWORD>(size), nullptr, &pending) &&
                GetLastError() != ERROR_IO_PENDING)
                return false;
            if (!complete(pipe, pending, sent, 1000) || !sent)
                return false;
            bytes += sent;
            size -= sent;
        }
        return true;
    }
    void serve(HANDLE pipe) {
        Handle event;
        event.value = CreateEventW(nullptr, TRUE, FALSE, nullptr);
        while (WaitForSingleObject(stop.value, 0) != WAIT_OBJECT_0) {
            if (!connect(pipe, event.value)) {
                // A client may leave before it was served.
                DisconnectNamedPipe(pipe);
                WaitForSingleObject(stop.value, 20);
                continue;
            }
            std::uint64_t seen{};
            for (;;) {
                std::shared_ptr<const Frame> frame;
                {
                    std::unique_lock guard(lock);
                    changed.wait(guard, [&] { return ending || serial != seen; });
                    if (ending)
                        break;
                    seen = serial;
                    frame = latest;
                }
                if (!send(pipe, event.value, &frame->header, sizeof frame->header) ||
                    !send(pipe, event.value, frame->pixels.data(), frame->pixels.size()))
                    break;
            }
            DisconnectNamedPipe(pipe);
        }
    }
    static DWORD WINAPI run(void *data) {
        auto *self = static_cast<Client *>(data);
        self->owner->serve(self->pipe.value);
        return 0;
    }

public:
    FramePipe() = default;
    ~FramePipe() { close(); }
    void start() {
        // This user, and the Windows camera service, which may only read.
        SECURITY_ATTRIBUTES security{sizeof(SECURITY_ATTRIBUTES), nullptr, FALSE};
        if (!ConvertStringSecurityDescriptorToSecurityDescriptorW(
                L"D:P(A;;GA;;;OW)(A;;GR;;;LS)(A;;GR;;;SY)", SDDL_REVISION_1,
                &security.lpSecurityDescriptor, nullptr))
            throw std::runtime_error("security");
        stop.value = CreateEventW(nullptr, TRUE, FALSE, nullptr);
        bool ok = stop.value != nullptr;
        for (int i = 0; ok && i < clients; ++i) {
            client[i].owner = this;
            // The first instance fails if anyone else already owns the name.
            client[i].pipe.value =
                CreateNamedPipeW(camera::pipeName,
                                 PIPE_ACCESS_OUTBOUND | FILE_FLAG_OVERLAPPED |
                                     (i == 0 ? FILE_FLAG_FIRST_PIPE_INSTANCE : 0),
                                 PIPE_TYPE_BYTE | PIPE_WAIT | PIPE_REJECT_REMOTE_CLIENTS, clients,
                                 1 << 16, 0, 0, &security);
            ok = client[i].pipe.value != INVALID_HANDLE_VALUE;
        }
        LocalFree(security.lpSecurityDescriptor);
        if (!ok)
            throw std::runtime_error("camera pipe");
        for (Client &each : client) {
            each.thread.value = CreateThread(nullptr, 0, run, &each, 0, nullptr);
            if (!each.thread.value)
                throw std::runtime_error("camera thread");
        }
    }
    // Null pixels publish the cover.
    void publish(const std::uint32_t *bgra, unsigned width, unsigned height) {
        auto next = std::make_shared<Frame>();
        next->header = {camera::magic, width, height, bgra ? 0u : 1u};
        if (bgra) {
            next->pixels.resize(nv12::bytes(width, height));
            nv12::fromBgra(bgra, width, height, next->pixels.data());
        }
        {
            std::lock_guard guard(lock);
            latest = std::move(next);
            ++serial;
        }
        changed.notify_all();
    }
    void close() {
        {
            std::lock_guard guard(lock);
            ending = true;
        }
        if (stop.value)
            SetEvent(stop.value);
        changed.notify_all();
        for (Client &each : client) {
            if (each.thread.value)
                WaitForSingleObject(each.thread.value, INFINITE);
            each.thread.close();
            each.pipe.close();
        }
    }
};
