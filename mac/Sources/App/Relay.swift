// The university sometimes blocks Moodle and the Shnaton for servers abroad, where the GitHub job
// runs. This Mac isn't blocked: when the job has recorded that it can't get through (status/moodle,
// status/shnaton in progress.json), a copy is uploaded to the private gist as relay.json, and the
// job uses it (relay.js, tools/morning.mjs). Nothing is uploaded while the job manages by itself.
import Foundation

enum Relay {
    static let file = "relay.json"
    static let needsLinkKey = "relayNeedsLink" // blocked, and no Moodle link is set here
    static let sentKey = "relaySentAt", errorKey = "relayError"
    private static let checkedKey = "relayCheckedAt"
    private static let moodleEvery: TimeInterval = 100 * 60, shnatonEvery: TimeInterval = 20 * 3600

    struct Failure: LocalizedError {
        let message: String
        var errorDescription: String? { message }
    }

    /// Hourly (5 minutes after a failure). Safe to call often.
    static func runIfDue() async {
        let ud = UserDefaults.standard
        guard let token = Keychain.token else { return }
        let wait: TimeInterval = ud.string(forKey: errorKey) == nil ? 3600 : 300
        if let last = ud.object(forKey: checkedKey) as? Date, Date().timeIntervalSince(last) < wait { return }
        ud.set(Date(), forKey: checkedKey)
        do {
            if try await run(token: token) { ud.set(Date(), forKey: sentKey) }
            ud.removeObject(forKey: errorKey)
        } catch {
            ud.set(error.localizedDescription, forKey: errorKey)
        }
    }

    /// Check again at the next tick (a new link was set).
    static func reset() {
        for k in [checkedKey, errorKey, needsLinkKey] { UserDefaults.standard.removeObject(forKey: k) }
    }

    private static func run(token: String) async throws -> Bool {
        let files = try await GitHub.privateFiles(["progress.json", file], token: token)
        let progress = object(files["progress.json"])
        var relay = object(files[file])
        let needMoodle = isBlocked(progress["status/moodle"]), needShnaton = isBlocked(progress["status/shnaton"])
        let link = Keychain.moodleLink
        UserDefaults.standard.set(needMoodle && link == nil, forKey: needsLinkKey)

        var changed = false
        var failure: Error?
        if needMoodle, let link, isOld(relay["moodle"], moodleEvery) {
            do { relay["moodle"] = ["at": stamp(), "ics": try await moodle(link)]; changed = true } catch { failure = error }
        }
        if needShnaton, isOld(relay["shnaton"], shnatonEvery) {
            do { relay["shnaton"] = try await shnaton(); changed = true } catch { failure = error }
        }
        if changed { try await GitHub.writePrivate(file, relay, token: token) }
        if let failure { throw failure }
        return changed
    }

    // ---------- what the job reported ----------
    /// { d: { at, relay?, error?, errorAt? } } → the job can't reach the site by itself.
    static func isBlocked(_ entry: Any?) -> Bool {
        guard let d = (entry as? [String: Any])?["d"] as? [String: Any] else { return false }
        if d["relay"] as? Bool == true { return true }
        guard d["error"] as? String == "unreachable", let failed = date(d["errorAt"]) else { return false }
        return failed > (date(d["at"]) ?? .distantPast)
    }

    static func isOld(_ entry: Any?, _ every: TimeInterval) -> Bool {
        guard let at = date((entry as? [String: Any])?["at"]) else { return true }
        return Date().timeIntervalSince(at) > every
    }

    // ---------- Moodle ----------
    static func validLink(_ s: String) -> URL? {
        guard let url = URL(string: s.trimmingCharacters(in: .whitespacesAndNewlines)), url.scheme == "https",
              url.host == "moodle.huji.ac.il", url.path.hasSuffix("/calendar/export_execute.php") else { return nil }
        return url
    }

    /// The calendar export's text. Errors never contain the link (it holds a private key).
    static func moodle(_ link: String) async throws -> String {
        guard let url = validLink(link) else { throw Failure(message: "זה לא קישור לייצוא לוח השנה מהמודל") }
        let text = String(decoding: try await get(url, "המודל"), as: UTF8.self)
        guard text.contains("BEGIN:VCALENDAR") else { throw Failure(message: "הקישור לא מחזיר לוח שנה — אולי פג") }
        guard text.contains("BEGIN:VEVENT") else { throw Failure(message: "לוח השנה ריק — בייצוא לבחור את כל הקורסים") }
        return text
    }

    // ---------- Shnaton ----------
    private static func shnaton() async throws -> [String: Any] {
        // which courses: the web app's current semester
        let index = object(try await get(URL(string: Config.appURL + "semesters/index.json")!, "האתר"))
        let current = (index["semesters"] as? [[String: Any]] ?? []).first { $0["id"] as? String == index["default"] as? String }
        guard let name = current?["file"] as? String, let semURL = URL(string: Config.appURL + "semesters/" + name) else {
            throw Failure(message: "רשימת הקורסים לא נטענה")
        }
        let sem = object(try await get(semURL, "האתר"))
        let codes = (sem["courses"] as? [[String: Any]] ?? []).compactMap { $0["code"] as? String }
        guard let year = sem["shnatonYear"] as? Int, !codes.isEmpty else { throw Failure(message: "רשימת הקורסים לא נטענה") }

        let api = "https://shnaton.huji.ac.il/api/courses"
        var ids: [(code: String, id: Int)] = []
        for code in codes {
            let data = try await get(URL(string: "\(api)/code/\(code)?year=\(year)")!, "השנתון")
            let list = (try? JSONSerialization.jsonObject(with: data)) as? [[String: Any]]
            if let id = list?.first?["id"] as? Int { ids.append((code, id)) }
        }
        guard !ids.isEmpty else { throw Failure(message: "השנתון לא החזיר נתונים") }
        let list = ids.map { String($0.id) }.joined(separator: ",")
        let all = object(try await get(URL(string: "\(api)/groups-with-sessions?year=\(year)&courseIds=\(list)")!, "השנתון"))
        var groups: [String: Any] = [:]
        for (code, id) in ids { if let g = all[String(id)] { groups[code] = trim(g) } }
        guard !groups.isEmpty else { throw Failure(message: "השנתון לא החזיר נתונים") }
        return ["at": stamp(), "year": year, "groups": groups]
    }

    /// Only the fields the job reads (shnaton.js courseSnapshot). Staff emails are never kept.
    private static let kept: Set<String> = ["code", "studySessionTypeCode", "studySessionTypeName", "studySessions", "teachers",
                                            "room", "dayOfWeek", "startTime", "endTime", "studySessionSchedules", "date", "name", "he"]
    static func trim(_ x: Any) -> Any {
        if let d = x as? [String: Any] { return d.filter { kept.contains($0.key) }.mapValues(trim) }
        if let a = x as? [Any] { return a.map(trim) }
        return x
    }

    // ---------- helpers ----------
    private static func get(_ url: URL, _ site: String) async throws -> Data {
        var req = URLRequest(url: url, cachePolicy: .reloadIgnoringLocalCacheData)
        req.timeoutInterval = 30
        req.setValue("he", forHTTPHeaderField: "Accept-Language") // Moodle translates names; the job gets Hebrew
        let data: Data, res: URLResponse
        do { (data, res) = try await URLSession.shared.data(for: req) } catch { throw Failure(message: "אין חיבור: \(site)") }
        guard let code = (res as? HTTPURLResponse)?.statusCode, code == 200 else {
            throw Failure(message: "\(site): שגיאה \((res as? HTTPURLResponse)?.statusCode ?? 0)")
        }
        return data
    }

    private static func object(_ data: Data) -> [String: Any] { (try? JSONSerialization.jsonObject(with: data)) as? [String: Any] ?? [:] }
    private static func object(_ text: String?) -> [String: Any] { text.map { object(Data($0.utf8)) } ?? [:] }

    private static func iso(_ fraction: Bool) -> ISO8601DateFormatter {
        let f = ISO8601DateFormatter()
        f.formatOptions = fraction ? [.withInternetDateTime, .withFractionalSeconds] : [.withInternetDateTime]
        return f
    }
    static func stamp() -> String { iso(true).string(from: Date()) }
    private static func date(_ x: Any?) -> Date? {
        guard let s = x as? String else { return nil }
        return iso(true).date(from: s) ?? iso(false).date(from: s)
    }
}
