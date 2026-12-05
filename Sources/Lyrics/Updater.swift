import AppKit
import CryptoKit
import LyricsCore

/// Keeps Kopi current from its GitHub releases.
///
/// A new version is taken only when the disk image matches the checksum GitHub publishes, the app in
/// it carries Kopi's identifier and that version, and its code signature is intact. Releases are not
/// signed by Apple, so what is trusted is the repository itself.
@MainActor
final class Updater: ObservableObject {
    enum State: Equatable {
        case idle, checking, current
        case available(String)
        case installing(String)
        case failed(String)
    }

    @Published private(set) var state = State.idle
    private var found: Release?
    private var timer: Timer?
    private let model: AppModel
    /// True while the screen is locked, when the app must not restart.
    var isLocked: () -> Bool = { false }

    init(model: AppModel) {
        self.model = model
    }

    var installed: String {
        Bundle.main.object(forInfoDictionaryKey: "CFBundleShortVersionString") as? String ?? "0.0.0"
    }

    private var checksAutomatically: Bool { UserDefaults.standard.object(forKey: "autoCheck") as? Bool ?? true }
    private var installsAutomatically: Bool { UserDefaults.standard.object(forKey: "autoInstall") as? Bool ?? true }

    /// Only a copy that can be replaced in place updates itself, not one run from a disk image or a
    /// build folder.
    private var canReplace: Bool {
        let app = Bundle.main.bundleURL
        return app.pathExtension == "app" && !app.path.hasPrefix("/Volumes/") && !app.path.contains("/build/")
            && FileManager.default.isWritableFile(atPath: app.deletingLastPathComponent().path)
    }

    func start() {
        // Looks every quarter hour for work due: a check once a day, an install once it is quiet.
        let timer = Timer(timeInterval: 900, repeats: true) { [weak self] _ in
            MainActor.assumeIsolated { self?.tick() }
        }
        RunLoop.main.add(timer, forMode: .common)
        self.timer = timer
        Task {
            try? await Task.sleep(for: .seconds(20))
            tick()
        }
    }

    private func tick() {
        guard checksAutomatically else { return }
        let last = UserDefaults.standard.double(forKey: "updateChecked")
        if Date().timeIntervalSince1970 - last > 86_400 {
            Task { await check() }
        } else if found != nil {
            installWhenQuiet()
        }
    }

    /// An update never interrupts music or happens behind the lock screen.
    private func installWhenQuiet() {
        guard installsAutomatically, canReplace, isQuiet, let release = found else { return }
        Task { await install(release, whenQuiet: true) }
    }

    private var isQuiet: Bool { !model.isPlaying && !isLocked() && !model.isBrowsing && !model.isTapping }

    func check() async {
        switch state {
        case .installing, .checking: return
        default: break
        }
        state = .checking
        do {
            let release = try await Release.latest()
            UserDefaults.standard.set(Date().timeIntervalSince1970, forKey: "updateChecked")
            if let release, release.isNewer(than: installed) {
                found = release
                state = .available(release.version)
                SyncLog.write("update: \(release.version) available")
                installWhenQuiet()
            } else {
                found = nil
                state = .current
            }
        } catch {
            state = .failed("Couldn't reach GitHub. Try again later.")
        }
    }

    /// Installs the version found, when the user asks.
    func installNow() {
        guard let release = found else { return }
        guard canReplace else {
            NSWorkspace.shared.open(URL(string: "https://github.com/\(Release.repository)/releases/latest")!)
            return
        }
        Task { await install(release) }
    }

    private func install(_ release: Release, whenQuiet: Bool = false) async {
        if case .installing = state { return }
        state = .installing(release.version)
        let app = Bundle.main.bundleURL
        do {
            let (download, response) = try await URLSession.shared.download(from: release.diskImage)
            guard (response as? HTTPURLResponse)?.statusCode == 200 else { throw Problem("The download failed.") }
            // Music may have started during the download. An update on its own waits for the next pause.
            if whenQuiet, !isQuiet {
                try? FileManager.default.removeItem(at: download)
                state = .available(release.version)
                return
            }
#if KOPI_UNVERIFIED_MAC_FIXES
            let signature = try await signatureData(for: release)
            try await Task.detached(priority: .utility) {
                try Self.replace(app, from: download, release: release, signature: signature)
            }.value
#else
            try await Task.detached(priority: .utility) {
                try Self.replace(app, from: download, release: release)
            }.value
#endif
            SyncLog.write("update: installed \(release.version), restarting")
            // Opens the new copy once this one has gone.
            let relaunch = Process()
            relaunch.executableURL = URL(fileURLWithPath: "/bin/sh")
            relaunch.arguments = ["-c", "sleep 1; /usr/bin/open \"$0\"", app.path]
            try relaunch.run()
            AppDelegate.quit(model)
        } catch {
            let reason = (error as? Problem)?.message ?? "The update could not be installed."
            SyncLog.write("update: failed, \(reason)")
            state = .failed(reason)
            // Not tried again until the next day's check.
            found = nil
        }
    }

    private struct Problem: Error {
        var message: String
        init(_ message: String) { self.message = message }
    }

#if KOPI_UNVERIFIED_MAC_FIXES
    /// The release's signature, fetched only when the app has a key to check it against.
    private func signatureData(for release: Release) async throws -> Data? {
        guard !Release.publicKeyHex.isEmpty, let url = release.signature else { return nil }
        return try await URLSession.shared.data(from: url).0
    }

    private nonisolated static func replace(_ app: URL, from download: URL, release: Release,
                                            signature: Data?) throws {
#else
    private nonisolated static func replace(_ app: URL, from download: URL, release: Release) throws {
#endif
        let files = FileManager.default
        let work = files.temporaryDirectory.appendingPathComponent("kopi-update-\(UUID().uuidString)")
        let volume = work.appendingPathComponent("volume")
        try files.createDirectory(at: volume, withIntermediateDirectories: true)
        let image = work.appendingPathComponent("Kopi.dmg")
        try files.moveItem(at: download, to: image)
        defer {
            try? run("/usr/bin/hdiutil", "detach", "-quiet", volume.path)
            try? files.removeItem(at: work)
        }

#if KOPI_UNVERIFIED_MAC_FIXES
        let bytes = try Data(contentsOf: image)
        let digest = SHA256.hash(data: bytes).map { String(format: "%02x", $0) }.joined()
        guard digest == release.checksum else { throw Problem("The download does not match its checksum.") }
        do {
            try Release.verify(bytes, signature: signature)
        } catch let refused as Release.SignatureProblem {
            throw Problem(refused.message)
        }
#else
        let digest = SHA256.hash(data: try Data(contentsOf: image)).map { String(format: "%02x", $0) }.joined()
        guard digest == release.checksum else { throw Problem("The download does not match its checksum.") }
#endif
        try run("/usr/bin/hdiutil", "attach", "-quiet", "-nobrowse", "-readonly", "-mountpoint", volume.path,
                image.path)
        let fresh = volume.appendingPathComponent("Kopi.app")
        let info = NSDictionary(contentsOf: fresh.appendingPathComponent("Contents/Info.plist"))
        guard info?["CFBundleIdentifier"] as? String == Bundle.main.bundleIdentifier,
              info?["CFBundleShortVersionString"] as? String == release.version else {
            throw Problem("The download is not the expected version of kopi.")
        }
        try run("/usr/bin/codesign", "--verify", "--strict", fresh.path)

        // Copied beside the old one first, so a failure leaves the working app in place.
        let staged = app.deletingLastPathComponent().appendingPathComponent(".Kopi-update.app")
        try? files.removeItem(at: staged)
        // Gone already after a successful swap; removed here after a failed one.
        defer { try? files.removeItem(at: staged) }
        try run("/usr/bin/ditto", fresh.path, staged.path)
        try run("/usr/bin/codesign", "--verify", "--strict", staged.path)
        _ = try files.replaceItemAt(app, withItemAt: staged)
    }

    private nonisolated static func run(_ tool: String, _ arguments: String...) throws {
        let process = Process()
        process.executableURL = URL(fileURLWithPath: tool)
        process.arguments = arguments
        try process.run()
        process.waitUntilExit()
        guard process.terminationStatus == 0 else { throw Problem("The update could not be unpacked.") }
    }
}
