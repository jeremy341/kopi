import Foundation

public enum LyricsResult: Equatable, Sendable {
    case synced([LyricLine], LyricSource)
    case untimed
    case instrumental
    case notFound
}

/// Finds lyrics, word-timed where possible, and caches the answers on disk.
public struct LyricsStore: Sendable {
    struct Record: Codable {
        var duration: Double?
        var instrumental: Bool?
        var plainLyrics: String?
        var syncedLyrics: String?
    }

    public init() {}

    /// Removes saved lyrics so the next lookup asks the sources.
    public func forget(_ track: Track) {
        for kind in ["words", "lyrics"] {
            try? FileManager.default.removeItem(at: DiskCache.file(kind, track))
        }
    }

    /// Throws only when no word source has the song and LRCLIB could not be reached.
    /// `early` receives LRCLIB's line timing if it arrives while the word sources are still being asked,
    /// so there is something to show. It is never called after this returns.
    public func lyrics(for track: Track, useTapped: Bool = false,
                       early: (@MainActor @Sendable ([LyricLine], LyricSource) -> Void)? = nil) async throws -> LyricsResult {
        // The user's own timing beats every source.
        if useTapped, let own = TimingStore().lines(for: track) { return .synced(own, .tapped) }
        // Both are asked at once, so a song without word timing is not waited on twice.
        let wordsAnswered = Flag()
        async let fallback = attempt {
            let answer = try await fromLRCLIB(track)
            if let early, case .synced(let lines, let source) = answer, !wordsAnswered.isSet {
                await early(lines, source)
            }
            return answer
        }
        let words = await WordSources().answer(for: track)
        wordsAnswered.set()
        if let found = words.timed { return .synced(found.lines, found.source) }

        var lrclib = LyricsResult.notFound
        var failure: Error?
        switch await fallback {
        case .success(let answer): lrclib = answer
        case .failure(let error): failure = error
        }
        if case .synced = lrclib { return lrclib }
        // NetEase's line timing covers many small releases that LRCLIB lacks.
        if let text = words.netEaseLines {
            let lines = LRCParser.parse(Self.withoutCredits(text), trackDuration: track.duration)
            if lines.contains(where: { !$0.words.isEmpty }) { return .synced(lines, .netEaseLines) }
        }
        if let failure { throw failure }
        return lrclib
    }

    private func attempt<T: Sendable>(_ work: @Sendable () async throws -> T) async -> Result<T, Error> {
        do { return .success(try await work()) } catch { return .failure(error) }
    }

    /// Drops lines naming writers and producers, which NetEase puts among the lyrics.
    public static func withoutCredits(_ lrc: String) -> String {
        let credit = "\\](\\s*)(作词|作曲|编曲|制作人|词|曲|混音|母带|和声|监制|录音|吉他|(?i:lyrics? by|composed by|produced by|written by))\\s*[:：]"
        return lrc.split(whereSeparator: \.isNewline)
            .filter { $0.range(of: credit, options: .regularExpression) == nil }
            .joined(separator: "\n")
    }

    private func fromLRCLIB(_ track: Track) async throws -> LyricsResult {
        let file = DiskCache.file("lyrics", track)
        if let record: Record = DiskCache.read(file) {
            return result(from: record, duration: track.duration)
        }
        guard let record = try await fetch(track) else { return .notFound }
        DiskCache.write(record, to: file)
        return result(from: record, duration: track.duration)
    }

    private func result(from record: Record, duration: Double) -> LyricsResult {
        if let synced = record.syncedLyrics {
            let lines = LRCParser.parse(synced, trackDuration: duration)
            if !lines.isEmpty { // Word times here are estimates, spread across each line.
            return .synced(lines, .lrclib) }
        }
        if record.instrumental == true { return .instrumental }
        return record.plainLyrics?.isEmpty == false ? .untimed : .notFound
    }

    private func fetch(_ track: Track) async throws -> Record? {
        let names = ["track_name": track.title, "artist_name": track.artist]
        let full = names.merging(["album_name": track.album,
                                  "duration": String(Int(exactly: track.duration.rounded()) ?? 0)]) { a, _ in a }
        let exact: Record? = try await HTTP.get("https://lrclib.net/api/get", full)
        if let exact, exact.syncedLyrics != nil { return exact }

        // Fall back to search, accepting only versions of about the same length.
#if KOPI_UNVERIFIED_MAC_FIXES
        // A failed search keeps the exact match that already arrived.
        let found: [Record] = (try? await HTTP.get("https://lrclib.net/api/search", names)) ?? []
#else
        let found: [Record] = try await HTTP.get("https://lrclib.net/api/search", names) ?? []
#endif
        let distance = { (record: Record) in abs((record.duration ?? 0) - track.duration) }
        let close = found
            .filter { $0.syncedLyrics != nil && distance($0) <= 3 }
            .min { distance($0) < distance($1) }
        return close ?? exact
    }
}


/// Set once, read from another task.
private final class Flag: @unchecked Sendable {
    private let lock = NSLock()
    private var value = false
    var isSet: Bool { lock.withLock { value } }
    func set() { lock.withLock { value = true } }
}
