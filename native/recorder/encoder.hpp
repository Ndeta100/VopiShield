#pragma once
#include "handle.hpp"
#include "settings.hpp"
#include <string>
#include <stdexcept>
#include <windows.h>

// Only the protected frames or compressed packets and a local, exclusive output handle
// enter FFmpeg. It never receives capture access, the source title or a URL.
class Encoder {
    Handle input, process;

public:
    const VideoSettings config;
    const DWORD bytes;
    explicit Encoder(VideoSettings settings)
        : config(settings), bytes(settings.width * settings.height * 4) {}
    void start(const wchar_t *exe, const wchar_t *path, const std::wstring &codec,
               const std::wstring &audio = {}) {
        SECURITY_ATTRIBUTES sa{sizeof(SECURITY_ATTRIBUTES), nullptr, TRUE};
        Handle reader, file, errors;
        if (!CreatePipe(&reader.value, &input.value, &sa, 1 << 20) ||
            !SetHandleInformation(input.value, HANDLE_FLAG_INHERIT, 0))
            throw std::runtime_error("pipe");
        file.value = path ? CreateFileW(path, GENERIC_WRITE, FILE_SHARE_READ, &sa, CREATE_NEW,
                                        FILE_ATTRIBUTE_NORMAL, nullptr)
                          : CreateFileW(L"NUL", GENERIC_WRITE, FILE_SHARE_READ | FILE_SHARE_WRITE,
                                        &sa, OPEN_EXISTING, 0, nullptr);
        if (file.value == INVALID_HANDLE_VALUE)
            throw std::runtime_error("file");
        errors.value = CreateFileW(L"NUL", GENERIC_WRITE, FILE_SHARE_READ | FILE_SHARE_WRITE, &sa,
                                   OPEN_EXISTING, 0, nullptr);
        STARTUPINFOW info{};
        info.cb = sizeof(info);
        info.dwFlags = STARTF_USESTDHANDLES;
        info.hStdInput = reader.value;
        info.hStdOutput = file.value;
        info.hStdError = errors.value;
        PROCESS_INFORMATION pi{};
        // Raw PCM needs no probing. Open it first: FFmpeg opens its inputs in
        // order, and the audio pipe always has data before the first picture.
        const std::wstring sound =
            audio.empty() ? L""
                          : L"-thread_queue_size 1024 -probesize 32 -analyzeduration 0 "
                            L"-f s16le -ar 48000 -ac 2 -i " +
                                audio + L" ";
        const std::wstring streams = audio.empty() ? L"-an "
                                     : codec == L"vp8"
                                         ? L"-map 1:v -map 0:a -c:a libopus -b:a 128k "
                                         : L"-map 1:v -map 0:a -c:a aac -b:a 160k ";
        const auto rate = [&](unsigned factor) {
            return std::to_wstring(config.mbps * factor) + L"M ";
        };
        std::wstring command =
            L"ffmpeg -nostdin -loglevel error " + sound +
            L"-f rawvideo -pixel_format bgra -video_size " + std::to_wstring(config.width) + L"x" +
            std::to_wstring(config.height) + L" -framerate " + std::to_wstring(config.fps) +
            L" -i pipe:0 " + streams + L"-b:v " + std::to_wstring(config.mbps) + L"M -g " +
            std::to_wstring(config.fps * 2) + L" " +
            // Without this, FFmpeg uses the colors of standard-definition TV.
            L"-vf scale=out_color_matrix=bt709:out_range=tv -colorspace bt709 "
            L"-color_primaries bt709 -color_trc bt709 -color_range tv ";
        if (codec == L"amf_gpu") {
            command = L"ffmpeg -nostdin -loglevel error " + sound + L"-fflags +genpts -framerate " +
                      std::to_wstring(config.fps) + L" -f h264 -i pipe:0 " + streams +
                      L"-c:v copy -movflags +frag_keyframe+empty_moov+default_base_moof "
                      L"-frag_duration 500000 -f mp4 pipe:1";
        } else if (codec == L"vp8") {
            command +=
                L"-c:v libvpx -deadline realtime -cpu-used 8 -qmax 40 -threads 8 -lag-in-frames 0 "
                L"-pix_fmt yuv420p -cluster_time_limit 500 -f webm pipe:1";
        } else {
            // Use identical arguments for the synthetic probe and the recording.
            if (codec == L"amf")
                command += L"-c:v h264_amf -usage lowlatency -quality quality -pix_fmt nv12 ";
            else if (codec == L"nvenc")
                command += L"-c:v h264_nvenc -preset p4 -tune ll -rc vbr -maxrate " + rate(2) +
                           L"-bufsize " + rate(2) + L"-pix_fmt nv12 ";
            else if (codec == L"qsv")
                command += L"-c:v h264_qsv -async_depth 1 -pix_fmt nv12 ";
            else if (codec == L"x264")
                command += L"-c:v libx264 -preset veryfast -tune zerolatency -threads 8 -crf 18 "
                           L"-maxrate " +
                           rate(1) + L"-bufsize " + rate(2) + L"-pix_fmt yuv420p ";
            else
                throw std::runtime_error("codec");
            command += L"-bf 0 -movflags +frag_keyframe+empty_moov+default_base_moof "
                       L"-frag_duration 500000 -f mp4 pipe:1";
        }
        if (!CreateProcessW(exe, command.data(), nullptr, nullptr, TRUE, CREATE_NO_WINDOW, nullptr,
                            nullptr, &info, &pi))
            throw std::runtime_error("encoder");
        CloseHandle(pi.hThread);
        process.value = pi.hProcess;
    }
    void write(const void *data) { write(data, bytes); }
    void write(const void *data, DWORD count) {
        DWORD total = 0;
        while (total < count) {
            DWORD sent{};
            if (!WriteFile(input.value, static_cast<const char *>(data) + total, count - total,
                           &sent, nullptr) ||
                !sent)
                throw std::runtime_error("write");
            total += sent;
        }
    }
    // Ends the video stream. FFmpeg then waits for the audio to end as well.
    void closeInput() { input.close(); }
    bool finish() {
        closeInput();
        DWORD result = 1;
        if (WaitForSingleObject(process.value, 10000) != WAIT_OBJECT_0) {
            TerminateProcess(process.value, 1);
            return false;
        }
        return GetExitCodeProcess(process.value, &result) && result == 0;
    }
};
