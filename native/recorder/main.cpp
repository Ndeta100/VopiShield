#define _WIN32_WINNT 0x0A00
#include "receiver.hpp"
#include "direct.hpp"
#include <memory>
#include <mmsystem.h>
#include <chrono>
#include <sstream>
#include <cstdio>

using Id = uint64_t;
using Clock = std::chrono::steady_clock;
static void send(const char *type, Id session = 0, Id seq = 0) {
    std::printf("%s %llu %llu\n", type, static_cast<unsigned long long>(session),
                static_cast<unsigned long long>(seq));
    std::fflush(stdout);
}

struct Recorder {
    Receiver gpu;
    Encoder encoder;
    std::unique_ptr<DirectEncoder> direct;
    Recorder(bool useGPU, VideoSettings settings) : gpu(useGPU, settings), encoder(settings) {
        if (useGPU) {
            direct = std::make_unique<DirectEncoder>(gpu, encoder);
            direct->start();
        }
    }
    void write(bool approved) {
        if (direct)
            direct->write(approved);
        else
            encoder.write(approved ? gpu.picture.data() : gpu.cover.data());
    }
    Id session{}, seq{}, pulse{}, fresh{}, requested{};
    bool armed{}, valid{}, waiting{}, quit{};
    HANDLE input = GetStdHandle(STD_INPUT_HANDLE);
    std::string partial;

    void cover() { armed = valid = waiting = false; }
    void fault() {
        cover();
        send("FAULT", session);
    }
    void expire() {
        const auto now = GetTickCount64();
        if (armed &&
            (now - pulse >= 250 || now - fresh >= 250 || (waiting && now - requested >= 250)))
            fault();
    }
    void command(const std::string &line) {
        expire();
        if (line == "S") {
            cover();
            quit = true;
            return;
        }
        if (line == "C") {
            cover();
            return;
        }
        std::istringstream parser(line);
        char op{};
        Id id{}, number{};
        if (!(parser >> op >> id)) {
            fault();
            return;
        }
        if (op == 'A' && id > session) {
            cover();
            session = id;
            seq = 0;
            pulse = fresh = GetTickCount64();
            armed = true;
        } else if (op == 'H') {
            if (armed && session == id)
                pulse = GetTickCount64();
        } else if (op == 'V' && parser >> number) {
            std::string name;
            parser >> name;
            if (armed && waiting && session == id && seq == number) {
                try {
                    gpu.read(name);
                    expire();
                    if (armed) {
                        fresh = GetTickCount64();
                        valid = true;
                        waiting = false;
                    }
                } catch (...) {
                    fault();
                }
            }
            // Only release the producer slot after the private copy (or rejection).
            send("RELEASE", id, number);
        } else
            fault();
    }
    void drain() {
        DWORD available{};
        if (!PeekNamedPipe(input, nullptr, 0, nullptr, &available, nullptr)) {
            quit = true;
            return;
        }
        if (!available)
            return;
        char data[1024];
        DWORD n{};
        if (!ReadFile(input, data, sizeof data, &n, nullptr) || !n) {
            quit = true;
            return;
        }
        for (DWORD i = 0; i < n && !quit; ++i) {
            if (data[i] == '\n') {
                command(partial);
                partial.clear();
            } else if (partial.size() < 120)
                partial += data[i];
            else
                throw std::runtime_error("protocol");
        }
    }
    bool run(const wchar_t *exe, const wchar_t *path, const wchar_t *codec) {
        if (GetFileType(input) != FILE_TYPE_PIPE)
            return false;
        SetHandleInformation(input, HANDLE_FLAG_INHERIT, 0);
        SetHandleInformation(GetStdHandle(STD_OUTPUT_HANDLE), HANDLE_FLAG_INHERIT, 0);
        encoder.start(exe, path, codec);
        write(false);
        send("READY");
        const auto start = Clock::now();
        Id tick = 1, frames = 0, covers = 0;
        while (!quit) {
            drain();
            if (quit)
                break;
            expire();
            const auto deadline =
                start + std::chrono::microseconds(tick * 1000000 / gpu.config.fps);
            if (Clock::now() < deadline) {
                Sleep(2);
                continue;
            }
            if (armed && !waiting) {
                requested = GetTickCount64();
                waiting = true;
                send("REQUEST", session, ++seq);
            }
            // A missing producer never disables the local cover clock.
            if (!valid)
                ++covers;
            write(valid);
            ++frames;
            ++tick;
        }
        if (direct)
            direct->finish();
        const bool ok = encoder.finish();
        if (ok)
            send("DONE", frames, covers);
        return ok;
    }
};

int wmain(int argc, wchar_t **argv) {
    VideoSettings settings;
    if (argc != 3 && argc != 4 && argc != 7)
        return 1;
    if (argc == 7 && !settings.parse(argv[4], argv[5], argv[6]))
        return 1;
    if (argc >= 4 && std::wstring(argv[2]) == L"--probe") {
        try {
            if (std::wstring(argv[3]) == L"amf_gpu") {
                Recorder test(true, settings);
                test.encoder.start(argv[1], nullptr, argv[3]);
                for (int i = 0; i < 5; ++i)
                    test.write(false);
                test.direct->finish();
                return test.encoder.finish() ? 0 : 1;
            }
            Encoder probe(settings);
            probe.start(argv[1], nullptr, argv[3]);
            std::vector<uint32_t> black(settings.width * settings.height, 0xff000000);
            for (int i = 0; i < 5; ++i)
                probe.write(black.data());
            return probe.finish() ? 0 : 1;
        } catch (...) {
            return 1;
        }
    }
    timeBeginPeriod(1);
    int status = 1;
    try {
        Recorder recorder(argc >= 4 && std::wstring(argv[3]) == L"amf_gpu", settings);
        if (recorder.run(argv[1], argv[2], argc >= 4 ? argv[3] : L"vp8"))
            status = 0;
    } catch (HRESULT hr) {
        send("ERROR", static_cast<DWORD>(hr));
    } catch (...) {
        send("ERROR");
    }
    timeEndPeriod(1);
    return status;
}
