#pragma once
#include "camera_protocol.hpp"
#include "handle.hpp"
#include <atomic>
#include <mutex>
#include <vector>

// Receives masked frames from the recorder. Anything unexpected, including
// silence, leaves the camera showing its own cover.
class FrameReceiver {
    Handle thread, stop;
    std::mutex lock;
    std::vector<std::uint8_t> latest;
    camera::Header header{};
    std::uint64_t received{};
    bool fresh{};

    void cover() {
        std::lock_guard guard(lock);
        fresh = false;
    }
    bool stopping(DWORD wait = 0) const {
        return WaitForSingleObject(stop.value, wait) == WAIT_OBJECT_0;
    }
    bool read(HANDLE pipe, void *data, std::size_t count) {
        auto *out = static_cast<std::uint8_t *>(data);
        Handle done;
        done.value = CreateEventW(nullptr, TRUE, FALSE, nullptr);
        while (count) {
            OVERLAPPED pending{};
            pending.hEvent = done.value;
            DWORD got{};
            if (!ReadFile(pipe, out, static_cast<DWORD>(count), nullptr, &pending) &&
                GetLastError() != ERROR_IO_PENDING)
                return false;
            const HANDLE events[]{stop.value, done.value};
            const bool finished =
                WaitForMultipleObjects(2, events, FALSE, 1000) == WAIT_OBJECT_0 + 1;
            if (!finished)
                CancelIoEx(pipe, &pending);
            // Always wait: the kernel may still own the buffer.
            if (!GetOverlappedResult(pipe, &pending, &got, TRUE) || !finished || !got)
                return false;
            out += got;
            count -= got;
        }
        return true;
    }
    void session(HANDLE pipe) {
        std::vector<std::uint8_t> next;
        for (;;) {
            camera::Header incoming{};
            if (!read(pipe, &incoming, sizeof incoming) || !camera::valid(incoming))
                return;
            next.resize(camera::payload(incoming));
            if (!next.empty() && !read(pipe, next.data(), next.size()))
                return;
            std::lock_guard guard(lock);
            fresh = !incoming.covered;
            header = incoming;
            received = GetTickCount64();
            latest.swap(next);
        }
    }
    static DWORD WINAPI run(void *data) {
        auto *self = static_cast<FrameReceiver *>(data);
        while (!self->stopping()) {
            // Never let the other end impersonate this service.
            Handle pipe;
            pipe.value = CreateFileW(
                camera::pipeName, GENERIC_READ, 0, nullptr, OPEN_EXISTING,
                FILE_FLAG_OVERLAPPED | SECURITY_SQOS_PRESENT | SECURITY_ANONYMOUS, nullptr);
            try {
                if (pipe.value != INVALID_HANDLE_VALUE)
                    self->session(pipe.value);
            } catch (...) {
                // Out of memory. Show the cover and reconnect; never take the
                // camera service down.
            }
            self->cover();
            if (self->stopping(50))
                break;
        }
        return 0;
    }

public:
    FrameReceiver() = default;
    ~FrameReceiver() { close(); }
    bool open() {
        close();
        stop.value = CreateEventW(nullptr, TRUE, FALSE, nullptr);
        thread.value = stop.value ? CreateThread(nullptr, 0, run, this, 0, nullptr) : nullptr;
        return thread.value != nullptr;
    }
    void close() {
        if (thread.value) {
            SetEvent(stop.value);
            WaitForSingleObject(thread.value, INFINITE);
        }
        thread.close();
        stop.close();
        cover();
    }
    // Fills a complete NV12 frame: approved and recent, or the cover.
    void draw(std::uint8_t *out, unsigned width, unsigned height) {
        std::lock_guard guard(lock);
        if (fresh && GetTickCount64() - received < camera::timeout)
            nv12::scale(latest.data(), header.width, header.height, out, width, height);
        else
            nv12::fill(out, width, height, nv12::cover);
    }
};
