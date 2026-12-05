import Foundation

/// A timed piece of a line as a source delivers it: a word or a syllable.
struct Piece {
    var text: String
    var start: Double
    var end: Double
    var spaceBefore: Bool
}

/// Silence longer than this counts as an instrumental break.
private let breakGap = 6.0

enum WordTimed {
    /// Builds lines from pieces: joins syllables into words and marks breaks.
    static func lines(from groups: [[Piece]]) -> [LyricLine] {
        var result: [LyricLine] = []
        var previousEnd: Double?
        for pieces in groups.sorted(by: { ($0.first?.start ?? 0) < ($1.first?.start ?? 0) }) {
            var words: [Word] = []
            for piece in pieces {
                let text = piece.text.trimmingCharacters(in: .whitespaces)
                guard !text.isEmpty else { continue }
                // Chinese, Japanese and Korean characters keep their own timing.
                if !piece.spaceBefore, var last = words.last, !isWide(last.text), !isWide(text) {
                    last.text += text
                    last.end = max(last.end, piece.end)
                    words[words.count - 1] = last
                } else {
                    words.append(Word(text: text, start: piece.start, end: piece.end,
                                      spaceBefore: piece.spaceBefore))
                }
            }
            guard let first = words.first, let last = words.last else { continue }
            for index in words.indices { words[index].effect = Effect.tag(for: words[index].text) }
            if let previousEnd, first.start - previousEnd > breakGap {
                result.append(LyricLine(start: previousEnd, text: "", words: []))
            }
            let text = words.enumerated()
                .map { ($0.offset > 0 && $0.element.spaceBefore ? " " : "") + $0.element.text }.joined()
            result.append(LyricLine(start: first.start, text: text, words: words))
            previousEnd = last.end
        }
        return result
    }

    private static func isWide(_ text: String) -> Bool {
        text.unicodeScalars.contains { $0.value >= 0x3040 }
    }
}

/// NetEase word timing: `[lineStart,length](wordStart,length,0)word(...)word`, in milliseconds.
public enum YRCParser {
    public static func parse(_ yrc: String) -> [LyricLine] {
        let tag = try! NSRegularExpression(pattern: "\\((\\d+),(\\d+),-?\\d+\\)")
        var groups: [[Piece]] = []
        for raw in yrc.split(whereSeparator: \.isNewline) {
            // Lines in braces hold credits, not lyrics.
            guard raw.hasPrefix("["), let close = raw.firstIndex(of: "]") else { continue }
            let body = String(raw[raw.index(after: close)...]) as NSString
            let tags = tag.matches(in: body as String, range: NSRange(location: 0, length: body.length))
            var pieces: [Piece] = []
            var spaceBefore = true
            for (index, match) in tags.enumerated() {
                let from = match.range.upperBound
                let to = index + 1 < tags.count ? tags[index + 1].range.location : body.length
                let text = body.substring(with: NSRange(location: from, length: to - from))
                let start = (Double(body.substring(with: match.range(at: 1))) ?? 0) / 1000
                let length = (Double(body.substring(with: match.range(at: 2))) ?? 0) / 1000
                if text.hasPrefix(" ") { spaceBefore = true }
                pieces.append(Piece(text: text, start: start, end: start + length, spaceBefore: spaceBefore))
                spaceBefore = text.hasSuffix(" ")
            }
            let joined = pieces.map(\.text).joined()
            // Skip credit lines such as "作词 : name".
            let credit = ["作词", "作曲", "编曲", "制作人"].contains { joined.hasPrefix($0) }
            if !pieces.isEmpty && !credit { groups.append(pieces) }
        }
        return WordTimed.lines(from: groups)
    }
}

/// Word-timed TTML, as used by the AMLL database.
/// Translations, romanizations and backing vocals are left out.
public final class TTMLParser: NSObject, XMLParserDelegate {
    private var groups: [[Piece]] = []
    private var line: [Piece]?
    private var spans: [(start: Double?, end: Double?, text: String)] = []
    private var skipDepth = 0
    private var spaceBefore = true

    public static func parse(_ data: Data) -> [LyricLine] {
        let delegate = TTMLParser()
        let parser = XMLParser(data: data)
        parser.delegate = delegate
        guard parser.parse() else { return [] }
        return WordTimed.lines(from: delegate.groups)
    }

    public func parser(_ parser: XMLParser, didStartElement name: String, namespaceURI: String?,
                       qualifiedName: String?, attributes: [String: String]) {
        if skipDepth > 0 { skipDepth += 1; return }
        if name == "p" {
            line = []
            spaceBefore = true
        } else if name == "span", line != nil {
            if attributes["ttm:role"] != nil { skipDepth = 1; return }
            spans.append((Self.seconds(attributes["begin"]), Self.seconds(attributes["end"]), ""))
        }
    }

    public func parser(_ parser: XMLParser, foundCharacters string: String) {
        guard skipDepth == 0, line != nil else { return }
        if !spans.isEmpty {
            spans[spans.count - 1].text += string
        } else if string.contains(where: \.isWhitespace) {
            // Space between spans separates words.
            spaceBefore = true
        }
    }

    public func parser(_ parser: XMLParser, didEndElement name: String, namespaceURI: String?,
                       qualifiedName: String?) {
        if skipDepth > 0 { skipDepth -= 1; return }
        if name == "span", let span = spans.popLast(), let start = span.start, let end = span.end {
            if span.text.hasPrefix(" ") { spaceBefore = true }
            line?.append(Piece(text: span.text, start: start, end: end, spaceBefore: spaceBefore))
            spaceBefore = span.text.hasSuffix(" ")
        } else if name == "p" {
            if let line, !line.isEmpty { groups.append(line) }
            line = nil
        }
    }

    /// Accepts "12.5", "01:12.500" and "1:01:12.500".
    static func seconds(_ text: String?) -> Double? {
        guard let text else { return nil }
        var total = 0.0
        for part in text.replacingOccurrences(of: "s", with: "").split(separator: ":") {
            guard let value = Double(part), value.isFinite else { return nil }
            total = total * 60 + value
        }
#if KOPI_UNVERIFIED_MAC_FIXES
        guard total.isFinite else { return nil }
#endif
        return total
    }
}
