#define _WIN32_WINNT 0x0A00
#include "receiver.hpp"
#include "direct.hpp"
#include "audio.hpp"
#include "live.hpp"
#include "camera.hpp"
#include "sound.hpp"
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

static FrameStore storeFor(const std::wstring &codec) {
    if (codec == L"amf_gpu")
        return FrameStore::videoEncoder;
    return codec == L"live" || codec == L"sound" ? FrameStore::gpu : FrameStore::cpu;
}

struct Recorder {
    const std::wstring codec;
    Receiver gpu;
    Encoder encoder;
    std::unique_ptr<DirectEncoder> direct;
    std::unique_ptr<LiveOutput> live;
    std::unique_ptr<CameraOutput> camera;
    std::unique_ptr<SoundOutput> speaker;
    std::unique_ptr<AppAudio> sound;
    std::unique_ptr<AudioPipe> soundPipe;
    Samples samples;
    Recorder(const std::wstring &name, VideoSettings settings)
        : codec(name), gpu(storeFor(name), settings), encoder(settings) {
        if (codec == L"amf_gpu") {
            direct = std::make_unique<DirectEncoder>(gpu, encoder);
            direct->start();
        }
    }
    void start(const wchar_t *exe, const wchar_t *path, HWND audioSource = nullptr,
               const std::wstring &device = L"") {
        if (codec == L"live") {
            live = std::make_unique<LiveOutput>(gpu);
            live->start();
            return;
        }
        if (codec == L"camera") {
            camera = std::make_unique<CameraOutput>();
            write(false);
            camera->start();
            return;
        }
        if (codec == L"sound") {
            speaker = std::make_unique<SoundOutput>();
            speaker->start(audioSource, device);
            return;
        }
        if (audioSource) {
            sound = std::make_unique<AppAudio>();
            sound->start(audioSource);
            soundPipe = std::make_unique<AudioPipe>();
            soundPipe->start();
        }
        encoder.start(exe, path, codec, soundPipe ? soundPipe->name : L"");
    }
    void write(bool approved) {
        if (live)
            return live->write(approved);
        if (camera)
            return camera->write(approved ? gpu.picture.data() : nullptr, gpu.width, gpu.height);
        if (speaker)
            return speaker->write(Samples::rate / gpu.config.fps, approved);
        if (soundPipe) {
            // Sound follows exactly the same approval as the picture.
            sound->poll(samples);
            soundPipe->write(samples.take(Samples::rate / gpu.config.fps, approved));
        }
        if (direct)
            direct->write(approved);
        else
            encoder.write(approved ? gpu.picture.data() : gpu.cover.data());
    }
    void skip() {
        if (!soundPipe)
            return;
        sound->poll(samples);
        samples.take(Samples::rate / gpu.config.fps, false);
    }
    bool finish() {
        if (live || camera || speaker)
            return true;
        if (direct)
            direct->finish();
        encoder.closeInput();
        if (soundPipe)
            soundPipe->finish();
        return encoder.finish();
    }
    Id session{}, seq{}, pulse{}, fresh{}, requested{};
    // While paused, frames are still requested, so that it continues at once.
    bool armed{}, valid{}, waiting{}, quit{}, paused{};
    HANDLE input = GetStdHandle(STD_INPUT_HANDLE);
    std::string partial;

    void cover() { armed = valid = waiting = false; }
    // The number says why, for the log.
    enum Reason { heartbeat = 1, stale, unanswered, unreadable, protocol };
    void fault(Reason reason) {
        cover();
        send("FAULT", session, reason);
    }
    void expire() {
        const auto now = GetTickCount64();
        if (!armed)
            return;
        if (now - pulse >= 250)
            fault(heartbeat);
        else if (now - fresh >= 250)
            fault(stale);
        else if (waiting && now - requested >= 250)
            fault(unanswered);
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
            fault(protocol);
            return;
        }
        if (op == 'A' && id > session) {
            cover();
            session = id;
            seq = 0;
            pulse = fresh = GetTickCount64();
            armed = true;
        } else if (op == 'Z') {
            // Z 1 pauses the file, Z 2 continues it.
            paused = id == 1;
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
                    fault(unreadable);
                }
            }
            // Only release the producer slot after the private copy (or rejection).
            send("RELEASE", id, number);
        } else
            fault(protocol);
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
    bool run(const wchar_t *exe, const wchar_t *path, HWND audioSource,
             const std::wstring &device) {
        if (GetFileType(input) != FILE_TYPE_PIPE)
            return false;
        SetHandleInformation(input, HANDLE_FLAG_INHERIT, 0);
        SetHandleInformation(GetStdHandle(STD_OUTPUT_HANDLE), HANDLE_FLAG_INHERIT, 0);
        start(exe, path, audioSource, device);
        write(false);
        send("READY");
        auto start = Clock::now();
        Id tick = 1, frames = 0, covers = 0;
        while (!quit) {
            drain();
            if (quit || (live && live->closed()))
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
            if (paused) {
                // The clock of the file stands still, and its sound is lost.
                start += std::chrono::microseconds(1000000 / gpu.config.fps);
                skip();
                continue;
            }
            // A missing producer never disables the local cover clock.
            if (!valid)
                ++covers;
            write(valid);
            ++frames;
            ++tick;
        }
        const bool ok = finish();
        if (ok)
            send("DONE", frames, covers);
        return ok;
    }
};

// VopiRecorder <ffmpeg> <file> <codec> [size fps mbps [audio window [device]]]
// VopiRecorder <ffmpeg> --probe <codec> [size fps mbps]
// VopiRecorder --speakers
//
// Three codecs share the output instead of saving it, and ignore the first two
// arguments: "live" is a window, "camera" a virtual camera, and "sound" plays
// the audio window's app on the device given as the last argument.
int wmain(int argc, wchar_t **argv) {
    VideoSettings settings;
    if (argc == 2 && std::wstring(argv[1]) == L"--speakers") {
        CoInitializeEx(nullptr, COINIT_MULTITHREADED);
        try {
            playback::list();
            return 0;
        } catch (...) {
            return 1;
        }
    }
    if (argc != 4 && (argc < 7 || argc > 9))
        return 1;
    if (argc >= 7 && !settings.parse(argv[4], argv[5], argv[6]))
        return 1;
    HWND audioSource{};
    if (argc >= 8) {
        wchar_t *end{};
        audioSource =
            reinterpret_cast<HWND>(static_cast<UINT_PTR>(std::wcstoull(argv[7], &end, 10)));
        if (*end || !audioSource)
            return 1;
    }
    const std::wstring codec = argv[3];
    const std::wstring device = argc == 9 ? argv[8] : L"";
    if ((codec == L"sound") != !device.empty())
        return 1;
    const bool probe = std::wstring(argv[2]) == L"--probe";
    CoInitializeEx(nullptr, COINIT_MULTITHREADED);
    timeBeginPeriod(1);
    int status = 1;
    try {
        if (probe && codec != L"amf_gpu") {
            // Probe FFmpeg encoders without needing a Direct3D device.
            Encoder encoder(settings);
            encoder.start(argv[1], nullptr, codec);
            const std::vector<uint32_t> black(settings.width * settings.height, 0xff000000);
            for (int i = 0; i < 5; ++i)
                encoder.write(black.data());
            status = encoder.finish() ? 0 : 1;
        } else {
            Recorder recorder(codec, settings);
            if (probe) {
                recorder.start(argv[1], nullptr);
                for (int i = 0; i < 5; ++i)
                    recorder.write(false);
                status = recorder.finish() ? 0 : 1;
            } else if (recorder.run(argv[1], argv[2], audioSource, device))
                status = 0;
        }
    } catch (HRESULT hr) {
        if (!probe)
            send("ERROR", static_cast<DWORD>(hr));
    } catch (...) {
        if (!probe)
            send("ERROR");
    }
    timeEndPeriod(1);
    CoUninitialize();
    return status;
}
