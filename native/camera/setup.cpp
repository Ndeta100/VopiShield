// Installs, checks and removes the camera component.
//
//   status     0 ready, 10 missing, 11 outdated, 12 unsupported Windows
//   install    copies the embedded library and registers it (administrator)
//   uninstall  removes both (administrator)
//   request-install, request-uninstall
//              show the administrator prompt, wait and pass the result on
#include "camera_protocol.hpp"
#include "handle.hpp"
#include <shellapi.h>
#include <shlobj.h>
#include <stdexcept>
#include <string>
#include <vector>

enum Result { ready = 0, failed = 1, declined = 2, missing = 10, outdated = 11, unsupported = 12 };
using Bytes = std::vector<unsigned char>;

static const std::wstring registryPath =
    std::wstring(L"SOFTWARE\\Classes\\CLSID\\") + camera::classText;

static void check(bool ok) {
    if (!ok)
        throw std::runtime_error("setup");
}
static Bytes embedded() {
    const HRSRC found = FindResourceW(nullptr, L"VOPICAMERA", MAKEINTRESOURCEW(10)) /* RT_RCDATA */;
    const HGLOBAL loaded = found ? LoadResource(nullptr, found) : nullptr;
    const auto *data = loaded ? static_cast<const unsigned char *>(LockResource(loaded)) : nullptr;
    check(data);
    return {data, data + SizeofResource(nullptr, found)};
}
static Bytes contents(const std::wstring &path) {
    Handle file;
    file.value = CreateFileW(path.c_str(), GENERIC_READ, FILE_SHARE_READ | FILE_SHARE_DELETE,
                             nullptr, OPEN_EXISTING, 0, nullptr);
    LARGE_INTEGER size{};
    if (file.value == INVALID_HANDLE_VALUE || !GetFileSizeEx(file.value, &size) ||
        size.QuadPart > (64 << 20))
        return {};
    Bytes data(static_cast<std::size_t>(size.QuadPart));
    DWORD read{};
    if (!ReadFile(file.value, data.data(), static_cast<DWORD>(data.size()), &read, nullptr) ||
        read != data.size())
        return {};
    return data;
}
static std::wstring registered() {
    wchar_t path[MAX_PATH]{};
    DWORD size = sizeof path;
    const auto key = registryPath + L"\\InprocServer32";
    return RegGetValueW(HKEY_LOCAL_MACHINE, key.c_str(), nullptr, RRF_RT_REG_SZ, nullptr, path,
                        &size) == ERROR_SUCCESS
               ? path
               : L"";
}
static bool supported() {
    // Virtual cameras need Windows 11. GetVersionEx reports what a manifest
    // claims, so ask the kernel.
    using Query = LONG(WINAPI *)(OSVERSIONINFOW *);
    const auto symbol = GetProcAddress(GetModuleHandleW(L"ntdll.dll"), "RtlGetVersion");
    Query query{};
    static_assert(sizeof query == sizeof symbol);
    memcpy(&query, &symbol, sizeof query);
    OSVERSIONINFOW version{};
    version.dwOSVersionInfoSize = sizeof version;
    return query && query(&version) == 0 && version.dwBuildNumber >= 22000;
}
static int status() {
    if (!supported())
        return unsupported;
    const auto path = registered();
    if (path.empty())
        return missing;
    return contents(path) == embedded() ? ready : outdated;
}
static std::wstring directory() {
    PWSTR root{};
    check(SUCCEEDED(SHGetKnownFolderPath(FOLDERID_ProgramFiles, 0, nullptr, &root)));
    const std::wstring result = std::wstring(root) + L"\\VopiShield Camera";
    CoTaskMemFree(root);
    return result;
}
// Removes libraries other than the one to keep. The camera service may still
// hold an old one: Windows then deletes it at the next restart.
static void clean(const std::wstring &folder, const std::wstring &keep) {
    WIN32_FIND_DATAW entry{};
    const HANDLE search = FindFirstFileW((folder + L"\\VopiCamera-*.dll").c_str(), &entry);
    if (search == INVALID_HANDLE_VALUE)
        return;
    do {
        const auto path = folder + L"\\" + entry.cFileName;
        if (path != keep && !DeleteFileW(path.c_str()))
            MoveFileExW(path.c_str(), nullptr, MOVEFILE_DELAY_UNTIL_REBOOT);
    } while (FindNextFileW(search, &entry));
    FindClose(search);
}
static void setValue(HKEY key, const wchar_t *name, const std::wstring &value) {
    check(RegSetValueExW(key, name, 0, REG_SZ, reinterpret_cast<const BYTE *>(value.c_str()),
                         static_cast<DWORD>((value.size() + 1) * sizeof(wchar_t))) ==
          ERROR_SUCCESS);
}
static int install() {
    if (!supported())
        return unsupported;
    const Bytes library = embedded();
    // Name the file after its contents: an update never touches a loaded file.
    unsigned long long hash = 1469598103934665603ull;
    for (const unsigned char byte : library)
        hash = (hash ^ byte) * 1099511628211ull;
    wchar_t name[48]{};
    swprintf(name, 48, L"\\VopiCamera-%016llx.dll", hash);
    // Program Files: readable by the camera service, writable only by admins.
    const auto folder = directory(), path = folder + name;
    check(CreateDirectoryW(folder.c_str(), nullptr) || GetLastError() == ERROR_ALREADY_EXISTS);
    if (contents(path) != library) {
        Handle file;
        file.value = CreateFileW(path.c_str(), GENERIC_WRITE, 0, nullptr, CREATE_ALWAYS,
                                 FILE_ATTRIBUTE_NORMAL, nullptr);
        DWORD written{};
        check(file.value != INVALID_HANDLE_VALUE &&
              WriteFile(file.value, library.data(), static_cast<DWORD>(library.size()), &written,
                        nullptr) &&
              written == library.size());
    }
    HKEY key{};
    const auto server = registryPath + L"\\InprocServer32";
    check(RegCreateKeyExW(HKEY_LOCAL_MACHINE, server.c_str(), 0, nullptr, 0, KEY_SET_VALUE, nullptr,
                          &key, nullptr) == ERROR_SUCCESS);
    try {
        setValue(key, nullptr, path);
        setValue(key, L"ThreadingModel", L"Both");
    } catch (...) {
        RegCloseKey(key);
        throw;
    }
    RegCloseKey(key);
    clean(folder, path);
    return status();
}
static int uninstall() {
    const LSTATUS removed = RegDeleteTreeW(HKEY_LOCAL_MACHINE, registryPath.c_str());
    check(removed == ERROR_SUCCESS || removed == ERROR_FILE_NOT_FOUND);
    const auto folder = directory();
    clean(folder, L"");
    if (!RemoveDirectoryW(folder.c_str()) && GetLastError() == ERROR_DIR_NOT_EMPTY)
        MoveFileExW(folder.c_str(), nullptr, MOVEFILE_DELAY_UNTIL_REBOOT);
    return ready;
}
static int elevate(const wchar_t *action) {
    wchar_t self[32768]{};
    check(GetModuleFileNameW(nullptr, self, 32768) < 32768);
    SHELLEXECUTEINFOW request{};
    request.cbSize = sizeof request;
    request.fMask = SEE_MASK_NOCLOSEPROCESS | SEE_MASK_NOASYNC;
    request.lpVerb = L"runas";
    request.lpFile = self;
    request.lpParameters = action;
    request.nShow = SW_HIDE;
    if (!ShellExecuteExW(&request))
        return GetLastError() == ERROR_CANCELLED ? declined : failed;
    Handle process;
    process.value = request.hProcess;
    DWORD code = failed;
    WaitForSingleObject(process.value, INFINITE);
    GetExitCodeProcess(process.value, &code);
    return static_cast<int>(code);
}

int wmain(int argc, wchar_t **argv) {
    // Never load a library from the folder this program was started in.
    SetDefaultDllDirectories(LOAD_LIBRARY_SEARCH_SYSTEM32);
    if (argc != 2)
        return failed;
    const std::wstring action = argv[1];
    try {
        if (action == L"status")
            return status();
        if (action == L"install")
            return install();
        if (action == L"uninstall")
            return uninstall();
        if (action == L"request-install")
            return elevate(L"install");
        if (action == L"request-uninstall")
            return elevate(L"uninstall");
    } catch (...) {
    }
    return failed;
}
