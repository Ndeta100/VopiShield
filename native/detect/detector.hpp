#pragma once
#include "analyzer.hpp"
#include <chrono>
#include <condition_variable>
#include <cstring>
#include <deque>
#include <list>
#include <mutex>
#include <optional>
#include <thread>
#include <unordered_map>

// Finds private text in a stream of frames.
//
// One thread splits each frame into lines and looks them up. A pool of threads
// reads the lines nobody has seen before. A line is recognized by its pixels,
// so scrolling costs nothing after the first read.
//
// A frame is reported only when every line on a plain background was read. If
// that takes longer than `patience`, the unread lines are reported as private
// and shown later, once they turn out to be harmless.
namespace detect {
class Detector {
    using Clock = std::chrono::steady_clock;
    static constexpr auto patience = std::chrono::milliseconds(110);
    // A page that did not move for this long has stopped.
    static constexpr auto settle = std::chrono::milliseconds(60);
    // A picture that did not change for this long is not a video.
    static constexpr auto still = std::chrono::milliseconds(150);
    // How long a find in moving pictures stays hidden.
    static constexpr auto linger = std::chrono::milliseconds(700);
    static constexpr std::size_t remembered = 6000, pictureJobs = 24;

public:
    // Thrown when this computer has no language that Windows can read.
    static constexpr HRESULT unavailable = static_cast<HRESULT>(0xA0560001);
    struct Found {
        std::uint64_t frame{};
        std::vector<Box> boxes;
        // Texts that are hidden, also those that could not be read.
        int hidden{};
        // Every line was read. Nothing about this frame will change.
        bool complete{};
    };

private:
    struct Key {
        std::uint64_t hash;
        int width, height;
        bool operator==(const Key &) const = default;
    };
    struct KeyHash {
        std::size_t operator()(const Key &key) const { return std::size_t(key.hash); }
    };
    struct Line {
        Key key;
        Box box;
        bool plain;
        // Appeared while the page moves. It may be cut off at an edge.
        bool fresh;
        // Only a strip of it is inside the picture. Nobody can read that.
        bool strip;
    };
    struct Job {
        Key key;
        Box box;
        bool plain;
        std::vector<std::uint8_t> pixels;
        std::uint32_t generation;
    };
    struct Entry {
        std::vector<Span> spans;
        // What the line can be in a form.
        struct Role {
            bool label{}, value{}, silent{}, mixed{}, words{};
        } role;
        // Once seen next to a label. It stays hidden when the label scrolls away.
        bool named{};
        std::list<Key>::iterator age;
    };
    struct Sticky {
        Box box;
        Clock::time_point until;
    };

    std::mutex mutex;
    std::condition_variable frames, jobs;
    bool stopping{}, progress{};
    std::shared_ptr<const Matcher> matcher;
    std::uint32_t generation{};
    // Only the newest frame matters. Older ones are never shown.
    std::uint64_t incomingId{}, checking{};
    std::vector<std::uint8_t> incoming, spare;
    bool hasIncoming{};
    std::optional<Found> result;

    std::unordered_map<Key, Entry, KeyHash> cache;
    std::list<Key> ages;
    std::deque<Job> queue;
    std::vector<Key> reading;
    std::vector<Sticky> sticky;
    const int width, height;
    std::vector<std::thread> threads;

    static Key identify(const Gray &image, const Box &box) {
        constexpr std::uint64_t prime = 0x9E3779B97F4A7C15ULL;
        std::uint64_t a = prime, b = ~prime;
        const int w = box.width();
        for (int y = box.top; y < box.bottom; ++y) {
            const auto *row = image.row(y) + box.left;
            int x = 0;
            for (; x + 8 <= w; x += 8) {
                std::uint64_t part;
                std::memcpy(&part, row + x, 8);
                a = (a ^ part) * prime;
                a ^= a >> 29;
                b = (b + part) * 0xD6E8FEB86659FD93ULL;
                b ^= b >> 32;
            }
            for (; x < w; ++x)
                a = (a ^ row[x]) * prime;
        }
        return {a ^ (b * prime), w, box.height()};
    }

    void remember(const Key &key, std::vector<Span> spans, Entry::Role role) {
        if (const auto known = cache.find(key); known != cache.end()) {
            known->second.spans = std::move(spans);
            return;
        }
        ages.push_front(key);
        cache.emplace(key, Entry{std::move(spans), role, false, ages.begin()});
        while (cache.size() > remembered) {
            cache.erase(ages.back());
            ages.pop_back();
        }
    }

    void readLines() {
        const HRESULT apartment = RoInitialize(RO_INIT_MULTITHREADED);
        // Keep the recorded app and the encoder ahead of this work.
        SetThreadPriority(GetCurrentThread(), THREAD_PRIORITY_BELOW_NORMAL);
        {
            std::unique_ptr<Analyzer> analyzer;
            std::unique_lock lock(mutex);
            for (;;) {
                jobs.wait(lock, [&] { return stopping || !queue.empty(); });
                if (stopping)
                    break;
                const Job job = std::move(queue.front());
                queue.pop_front();
                reading.push_back(job.key);
                const auto rules = matcher;
                lock.unlock();
                std::vector<Span> spans;
                Entry::Role role;
                const int w = job.box.width(), h = job.box.height();
                try {
                    if (!analyzer)
                        analyzer = std::make_unique<Analyzer>();
                    auto result =
                        analyzer->analyze({job.pixels.data(), w, h, w}, {0, 0, w, h}, *rules);
                    spans = std::move(result.spans);
                    role = {result.label, result.value, result.silent, result.mixed,
                            !result.words.empty()};
                } catch (...) {
                    // Hide what cannot be read, and start again with a new reader.
                    analyzer.reset();
                    if (job.plain)
                        spans.push_back({0, float(w), Kind::unread});
                }
                lock.lock();
                std::erase(reading, job.key);
                if (job.generation == generation) {
                    if (!job.plain)
                        for (const Span &span : spans)
                            sticky.push_back(
                                {{job.box.left + int(span.left) - 8, job.box.top - 6,
                                  job.box.left + int(span.right) + 9, job.box.bottom + 6},
                                 Clock::now() + linger});
                    remember(job.key, std::move(spans), role);
                    progress = true;
                    frames.notify_one();
                }
            }
        }
        if (SUCCEEDED(apartment))
            RoUninitialize();
    }

    // How far the page moved: the most common step of lines that look the same.
    static int movement(const std::vector<Line> &before, const std::vector<Line> &now) {
        std::unordered_map<int, int> steps;
        int best = 0;
        for (const Line &line : now)
            for (const Line &old : before)
                if (old.key == line.key && old.box.left == line.box.left) {
                    const int step = line.box.top - old.box.top;
                    if (step && ++steps[step] >= 2 && steps[step] > steps[best])
                        best = step;
                    break;
                }
        return best;
    }
    static bool isStrip(const Gray &image, const Box &box) {
        const bool cut = box.top <= 2 || box.bottom >= image.height - 3;
        return cut && box.height() <= 14 && countStrokes(image, box, 0, box.width()) >= 4;
    }
    // Forms put the name of a field above it or on its left.
    static bool names(const Box &label, const Box &value) {
        const int height = std::max(label.height(), value.height());
        const int below = value.top - label.bottom, beside = value.left - label.right;
        const int same = std::min(label.bottom, value.bottom) - std::max(label.top, value.top);
        if (same * 2 >= std::min(label.height(), value.height()))
            return beside >= 0 && beside <= height * 20;
        return below > -height / 3 && below <= height * 3 / 2 &&
               std::abs(value.left - label.left) <= height * 3 / 2;
    }
    // The nearest line that a label can mean, on its right or below it.
    void nameValues(const std::vector<Line> &lines) {
        for (const Line &line : lines) {
            const auto label = cache.find(line.key);
            if (label == cache.end() || (!label->second.role.label && !label->second.role.silent))
                continue;
            const Line *right = nullptr, *under = nullptr;
            for (const Line &other : lines) {
                if (&other == &line || !names(line.box, other.box))
                    continue;
                // The corner of a field is not what the label means.
                const auto read = cache.find(other.key);
                if (read != cache.end() && !read->second.role.value &&
                    (!read->second.role.words || other.box.width() <= 24))
                    continue;
                const bool beside = other.box.left >= line.box.right;
                const Line *&nearest = beside ? right : under;
                if (!nearest || (beside ? other.box.left < nearest->box.left
                                        : other.box.top < nearest->box.top))
                    nearest = &other;
            }
            for (const Line *found : {right, under})
                if (found)
                    if (const auto entry = cache.find(found->key);
                        entry != cache.end() && entry->second.role.value &&
                        (label->second.role.label || (found == under && entry->second.role.mixed)))
                        entry->second.named = true;
        }
    }
    // Its label was not read yet.
    bool mayBeNamed(const std::vector<Line> &lines, const Line &value) const {
        return std::any_of(lines.begin(), lines.end(), [&](const Line &line) {
            return &line != &value && line.plain && !cache.contains(line.key) &&
                   names(line.box, value.box);
        });
    }
    // Adds a box unless it is covered already. A cut off line keeps the boxes of
    // the last picture, so without this the list would grow with every picture.
    static void add(std::vector<Box> &list, Box box) {
        for (std::size_t i = 0; i < list.size();) {
            const Box &old = list[i];
            const bool same = old.top == box.top && old.bottom == box.bottom &&
                              old.left <= box.right && box.left <= old.right;
            if (same) {
                box.left = std::min(box.left, old.left);
                box.right = std::max(box.right, old.right);
                list.erase(list.begin() + static_cast<std::ptrdiff_t>(i));
                i = 0;
            } else if (old.left <= box.left && old.top <= box.top && old.right >= box.right &&
                       old.bottom >= box.bottom)
                return;
            else
                ++i;
        }
        list.push_back(box);
    }
    static bool touches(const Box &a, const Box &b) {
        return a.left < b.right && b.left < a.right && a.top < b.bottom && b.top < a.bottom;
    }

    // Queues lines that were never read and forgets work nobody needs any more.
    void request(const Gray &image, const std::vector<Line> &lines) {
        std::erase_if(queue, [&](const Job &job) {
            return std::none_of(lines.begin(), lines.end(),
                                [&](const Line &line) { return line.key == job.key; });
        });
        std::size_t pictures = 0;
        for (const Line &line : lines) {
            const auto same = [&](const Key &key) { return key == line.key; };
            if (cache.contains(line.key) || std::any_of(reading.begin(), reading.end(), same) ||
                std::any_of(queue.begin(), queue.end(), [&](const Job &j) { return same(j.key); }))
                continue;
            if (!line.plain && ++pictures > pictureJobs)
                continue;
            Job job{line.key, line.box, line.plain, {}, generation};
            const int w = line.box.width(), h = line.box.height();
            job.pixels.resize(std::size_t(w) * h);
            for (int y = 0; y < h; ++y)
                std::copy_n(image.row(line.box.top + y) + line.box.left, w,
                            &job.pixels[std::size_t(y) * w]);
            if (line.plain)
                queue.push_front(std::move(job));
            else
                queue.push_back(std::move(job));
        }
        jobs.notify_all();
    }

    void analyzeFrames() {
        LineFinder finder;
        std::vector<std::uint8_t> pixels;
        std::vector<Line> lines, before;
        // Private boxes of the last frame, and those a cut off line keeps.
        std::vector<Box> secrets, kept;
        std::uint64_t frame = 0;
        std::uint32_t seen = 0;
        auto started = Clock::now();
        bool pending = false, waiting = false, moving = false, unfinished = false;
        std::unique_lock lock(mutex);
        while (!stopping) {
            const auto wake = [&] {
                return stopping || progress || (hasIncoming && !waiting) || seen != generation;
            };
            if (moving && !waiting)
                frames.wait_until(lock, started + settle, wake);
            else if (waiting)
                frames.wait_until(lock, started + patience, wake);
            else if (!sticky.empty() || unfinished)
                frames.wait_for(lock, unfinished ? still : linger, wake);
            else
                frames.wait(lock, wake);
            if (stopping)
                break;
            progress = false;
            if (hasIncoming && !waiting) {
                std::swap(pixels, incoming);
                frame = checking = incomingId;
                hasIncoming = false;
                lock.unlock();
                const Gray image{pixels.data(), width, height, width};
                std::swap(before, lines);
                lines.clear();
                for (const Box &box : finder.find(image))
                    lines.push_back({identify(image, box), box, mustRead(image, box), false,
                                     isStrip(image, box)});
                const int step = movement(before, lines);
                moving = step != 0;
                for (Line &line : lines)
                    line.fresh = moving &&
                                 std::none_of(before.begin(), before.end(),
                                              [&](const Line &old) { return old.key == line.key; });
                // Where the private boxes should be now.
                kept = std::move(secrets);
                secrets.clear();
                for (Box &box : kept)
                    box.top += step, box.bottom += step;
                lock.lock();
                started = Clock::now();
                seen = generation - 1;
            }
            if (!frame) {
                // New rules before the first frame. There is nothing to check yet.
                seen = generation;
                continue;
            }
            if (seen != generation) {
                // A new frame, or new rules for the same frame.
                seen = generation;
                pending = waiting = true;
                started = Clock::now();
                request({pixels.data(), width, height, width}, lines);
            }
            // Lines in pictures are read a few at a time. The rest has its turn
            // once the picture stands still.
            if (queue.empty() && reading.empty() && Clock::now() - started > still)
                request({pixels.data(), width, height, width}, lines);
            const auto now = Clock::now();
            if (moving && now >= started + settle && !waiting) {
                // The page stopped. What is cut off now stays that way.
                moving = false;
                pending = true;
            }
            std::size_t missing = 0;
            Found found;
            found.frame = frame;
            secrets.clear();
            nameValues(lines);
            for (const Line &line : lines) {
                if (line.strip || (line.fresh && line.plain && moving))
                    found.boxes.push_back(line.box);
                // Half of a hidden line may no longer read as private.
                if (line.box.top <= 3 || line.box.bottom >= height - 3 || line.fresh)
                    for (const Box &box : kept)
                        if (touches(box, line.box))
                            add(secrets, {box.left, line.box.top, box.right, line.box.bottom});
                const auto known = cache.find(line.key);
                if (known == cache.end()) {
                    if (line.plain) {
                        ++missing;
                        found.boxes.push_back(line.box);
                    }
                    continue;
                }
                ages.splice(ages.begin(), ages, known->second.age);
                if (known->second.named) {
                    ++found.hidden;
                    add(secrets, line.box);
                    continue;
                }
                if (known->second.role.value && line.plain && mayBeNamed(lines, line))
                    found.boxes.push_back(line.box);
                for (const Span &span : known->second.spans) {
                    const Box box{line.box.left + int(span.left), line.box.top,
                                  line.box.left + int(span.right) + 1, line.box.bottom};
                    ++found.hidden;
                    if (span.kind == Kind::unread)
                        found.boxes.push_back(box);
                    else
                        add(secrets, box);
                }
            }
            found.boxes.insert(found.boxes.end(), secrets.begin(), secrets.end());
            const bool lingering = !sticky.empty();
            std::erase_if(sticky, [&](const Sticky &item) { return item.until <= now; });
            for (const Sticky &item : sticky)
                found.boxes.push_back(item.box);
            if (missing && waiting && now < started + patience)
                continue;
            const bool unknown = std::any_of(lines.begin(), lines.end(),
                                             [&](const Line &l) { return !cache.contains(l.key); });
            if (pending || waiting || lingering) {
                found.complete = !unknown && !moving && sticky.empty();
                for (Box &box : found.boxes)
                    box = {std::clamp(box.left, 0, width), std::clamp(box.top, 0, height),
                           std::clamp(box.right, 0, width), std::clamp(box.bottom, 0, height)};
                result = std::move(found);
            }
            waiting = false;
            pending = unfinished = unknown;
        }
    }

public:
    Detector(int w, int h, Rules rules)
        : matcher(std::make_shared<Matcher>(std::move(rules))), width(w), height(h) {
        try {
            const LineReader probe;
        } catch (...) {
            throw unavailable;
        }
        // Half of the processor at most. The recorded app needs the rest.
        const unsigned cores = std::thread::hardware_concurrency();
        const unsigned readers = std::clamp(cores / 2, 2U, 8U);
        threads.emplace_back([this] { analyzeFrames(); });
        for (unsigned i = 0; i < readers; ++i)
            threads.emplace_back([this] { readLines(); });
    }
    ~Detector() {
        {
            const std::lock_guard lock(mutex);
            stopping = true;
        }
        frames.notify_all();
        jobs.notify_all();
        for (auto &thread : threads)
            thread.join();
    }
    Detector(const Detector &) = delete;
    Detector &operator=(const Detector &) = delete;

    // The current frame is checked again with the new rules.
    void setRules(Rules rules) {
        {
            const std::lock_guard lock(mutex);
            matcher = std::make_shared<Matcher>(std::move(rules));
            ++generation;
            cache.clear();
            ages.clear();
            queue.clear();
            sticky.clear();
        }
        frames.notify_one();
    }
    // Frame numbers start at 1. Rows are tightly packed after this copy.
    void submit(std::uint64_t frame, const std::uint8_t *data, std::size_t stride) {
        std::vector<std::uint8_t> copy;
        {
            const std::lock_guard lock(mutex);
            std::swap(copy, spare);
        }
        copy.resize(std::size_t(width) * height);
        for (int y = 0; y < height; ++y)
            std::memcpy(&copy[std::size_t(y) * width], data + y * stride, width);
        {
            const std::lock_guard lock(mutex);
            std::swap(incoming, copy);
            std::swap(spare, copy);
            incomingId = frame;
            hasIncoming = true;
        }
        frames.notify_one();
    }
    // The frame being checked. Older ones will not be reported any more.
    std::uint64_t current() {
        const std::lock_guard lock(mutex);
        return result ? std::min(result->frame, checking) : checking;
    }
    // The newest finding, once.
    std::optional<Found> take() {
        const std::lock_guard lock(mutex);
        return std::exchange(result, std::nullopt);
    }
};
} // namespace detect
