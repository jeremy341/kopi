import Foundation

/// Tempo and mood. A failed source only leaves fields empty.
public struct FeatureStore: Sendable {
    public init() {}

    public func features(for track: Track) async -> SongFeatures {
        let file = DiskCache.file("features", track)
        if let cached: SongFeatures = DiskCache.read(file) { return cached.checked }

        var features = SongFeatures()
        if let id = track.spotifyID, let found = try? await reccoBeats(spotifyID: id) {
            features = found
        }
        features = features.checked
        if features.tempo == nil { features.tempo = track.bpmTag }
        if features.tempo == nil { features.tempo = try? await deezerTempo(track) }
        features = features.checked

#if KOPI_UNVERIFIED_MAC_FIXES
        // Cache only once a tempo is known, so a missing tempo is asked again next time.
        if features.tempo != nil { DiskCache.write(features, to: file) }
#else
        // Do not cache a total miss, so it is asked again next time.
        if features != SongFeatures() { DiskCache.write(features, to: file) }
#endif
        return features
    }

    private func reccoBeats(spotifyID: String) async throws -> SongFeatures? {
        struct List: Decodable { struct Item: Decodable { var id: String }; var content: [Item] }
        struct Audio: Decodable { var tempo: Double?; var energy: Double?; var valence: Double? }
        let base = "https://api.reccobeats.com/v1/track"
        guard let list: List = try await HTTP.get(base, ["ids": spotifyID]),
              let id = list.content.first?.id,
              let audio: Audio = try await HTTP.get("\(base)/\(id)/audio-features") else { return nil }
        return SongFeatures(tempo: audio.tempo.flatMap { $0 > 0 ? $0 : nil },
                            energy: audio.energy, positivity: audio.valence)
    }

    private func deezerTempo(_ track: Track) async throws -> Double? {
        struct Search: Decodable {
            struct Item: Decodable { var id: Int; var duration: Double }
            var data: [Item]
        }
        struct Detail: Decodable { var bpm: Double? }
        let query = "artist:\"\(track.artist)\" track:\"\(track.title)\""
        guard let found: Search = try await HTTP.get("https://api.deezer.com/search", ["q": query]),
              // Skip other versions of the song.
              let match = found.data.first(where: { abs($0.duration - track.duration) <= 3 }),
              let detail: Detail = try await HTTP.get("https://api.deezer.com/track/\(match.id)"),
              let bpm = detail.bpm, bpm > 0 else { return nil }
        return bpm
    }
}

private extension SongFeatures {
    /// Drops a tempo no song could have, whether it came from a source or from the cache.
    var checked: SongFeatures {
        var result = self
        if result.tempo?.isMusicalTempo == false { result.tempo = nil }
        return result
    }
}
