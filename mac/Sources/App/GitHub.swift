// "✓" from the menu bar: writes the same progress entry the web app writes
// (progress[key] = { s: "done", t: ms }) into the private sync gist (found by its description —
// its address is never handed out), and updates widget.json in the published gist (the one the
// calendar link points to) so the widget drops the item at once. Needs the gist token (the
// same one pasted in the web app), kept in the macOS Keychain.
import Foundation
import Security

enum GitHub {
    struct Failure: LocalizedError {
        let message: String
        var errorDescription: String? { message }
    }

    static let privateDescription = "semester-tracker-progress"

    static func markDone(_ keys: [String], token: String) async throws {
        let privateID = try await privateGistID(token: token)
        let gist = try await request("GET", "/gists/\(privateID)", token: token) as? [String: Any] ?? [:]
        guard let files = gist["files"] as? [String: Any],
              let progressFile = files["progress.json"] as? [String: Any] else {
            throw Failure(message: "progress.json לא נמצא בגיסט")
        }
        var progressText = progressFile["content"] as? String ?? "{}"
        if progressFile["truncated"] as? Bool == true, let raw = progressFile["raw_url"] as? String, let url = URL(string: raw) {
            var req = URLRequest(url: url)
            req.setValue("Bearer \(token)", forHTTPHeaderField: "Authorization")
            let (data, res) = try await URLSession.shared.data(for: req)
            guard (res as? HTTPURLResponse)?.statusCode == 200 else { throw Failure(message: "progress.json לא נטען — לא נשמר כלום") }
            progressText = String(decoding: data, as: UTF8.self)
        }
        // never write back a copy that didn't parse — that would wipe all progress
        guard var progress = (try? JSONSerialization.jsonObject(with: Data(progressText.utf8))) as? [String: Any] else {
            throw Failure(message: "progress.json לא נקרא — לא נשמר כלום")
        }
        let t = Int(Date().timeIntervalSince1970 * 1000)
        for key in keys { progress[key] = ["s": "done", "t": t] }

        _ = try await request("PATCH", "/gists/\(privateID)", token: token,
                              body: ["files": ["progress.json": ["content": try json(progress)]]])

        // the widget summary, in the published gist
        let published = try await request("GET", "/gists/\(Config.gistID)", token: token) as? [String: Any] ?? [:]
        if let widgetFile = (published["files"] as? [String: Any])?["widget.json"] as? [String: Any],
           let text = widgetFile["content"] as? String,
           var widget = (try? JSONSerialization.jsonObject(with: Data(text.utf8))) as? [String: Any] {
            let set = Set(keys)
            for list in ["catchUp", "tasks"] {
                widget[list] = (widget[list] as? [[String: Any]] ?? []).filter { !set.contains($0["key"] as? String ?? "") }
            }
            for list in ["sessions", "prayers"] {
                widget[list] = (widget[list] as? [[String: Any]] ?? []).map { item in
                    var item = item
                    if set.contains(item["key"] as? String ?? "") { item["done"] = true }
                    return item
                }
            }
            _ = try await request("PATCH", "/gists/\(Config.gistID)", token: token,
                                  body: ["files": ["widget.json": ["content": try json(widget)]]])
        }
    }

    /// Text of the named files in the private gist (missing ones left out).
    static func privateFiles(_ names: [String], token: String) async throws -> [String: String] {
        let id = try await privateGistID(token: token)
        let gist = try await request("GET", "/gists/\(id)", token: token) as? [String: Any] ?? [:]
        let files = gist["files"] as? [String: Any] ?? [:]
        var out: [String: String] = [:]
        for name in names {
            guard let f = files[name] as? [String: Any] else { continue }
            if f["truncated"] as? Bool == true {
                guard let raw = f["raw_url"] as? String, let url = URL(string: raw) else { throw Failure(message: "\(name) לא נטען") }
                var req = URLRequest(url: url)
                req.setValue("Bearer \(token)", forHTTPHeaderField: "Authorization")
                let (data, res) = try await URLSession.shared.data(for: req)
                guard (res as? HTTPURLResponse)?.statusCode == 200 else { throw Failure(message: "\(name) לא נטען") }
                out[name] = String(decoding: data, as: UTF8.self)
            } else {
                out[name] = f["content"] as? String
            }
        }
        return out
    }

    /// Writes one file in the private gist; the others aren't touched.
    static func writePrivate(_ name: String, _ obj: [String: Any], token: String) async throws {
        let id = try await privateGistID(token: token)
        _ = try await request("PATCH", "/gists/\(id)", token: token, body: ["files": [name: ["content": try json(obj)]]])
    }

    /// When the token expires, as GitHub reports it ("2027-01-15 08:00:00 UTC"); nil = never.
    /// /rate_limit doesn't count against the rate limit.
    static func tokenExpiry(token: String) async throws -> Date? {
        var req = URLRequest(url: URL(string: "https://api.github.com/rate_limit")!)
        req.setValue("Bearer \(token)", forHTTPHeaderField: "Authorization")
        let (_, res) = try await URLSession.shared.data(for: req)
        guard let http = res as? HTTPURLResponse, http.statusCode == 200 else { throw Failure(message: "הטוקן לא מתאים") }
        guard let s = http.value(forHTTPHeaderField: "github-authentication-token-expiration") else { return nil }
        let f = DateFormatter()
        f.locale = Locale(identifier: "en_US_POSIX")
        f.dateFormat = "yyyy-MM-dd HH:mm:ss zzz"
        return f.date(from: s)
    }

    /// The private gist's id: cached, checked against its description, else looked up.
    private static func privateGistID(token: String) async throws -> String {
        if let cached = UserDefaults.standard.string(forKey: "privateGistID"),
           let g = try? await request("GET", "/gists/\(cached)", token: token) as? [String: Any],
           g["description"] as? String == privateDescription {
            return cached
        }
        var all: [[String: Any]] = []
        for page in 1...9 {
            let list = try await request("GET", "/gists?per_page=100&page=\(page)", token: token) as? [[String: Any]] ?? []
            all += list.filter { $0["description"] as? String == privateDescription }
            if list.count < 100 { break }
        }
        // the oldest one, like the web app (which folds in duplicates from a race)
        let oldest = all.min { ($0["created_at"] as? String ?? "") < ($1["created_at"] as? String ?? "") }
        guard let id = oldest?["id"] as? String else {
            throw Failure(message: "הגיסט הפרטי לא נמצא — פתח את האפליקציה פעם אחת")
        }
        UserDefaults.standard.set(id, forKey: "privateGistID")
        return id
    }

    private static func json(_ obj: Any) throws -> String {
        String(decoding: try JSONSerialization.data(withJSONObject: obj), as: UTF8.self)
    }

    private static func request(_ method: String, _ path: String, token: String, body: [String: Any]? = nil) async throws -> Any {
        var req = URLRequest(url: URL(string: "https://api.github.com" + path)!)
        req.httpMethod = method
        req.setValue("Bearer \(token)", forHTTPHeaderField: "Authorization")
        req.setValue("application/vnd.github+json", forHTTPHeaderField: "Accept")
        if let body {
            req.httpBody = try JSONSerialization.data(withJSONObject: body)
            req.setValue("application/json", forHTTPHeaderField: "Content-Type")
        }
        let (data, res) = try await URLSession.shared.data(for: req)
        let code = (res as? HTTPURLResponse)?.statusCode ?? 0
        guard code == 200 else {
            throw Failure(message: code == 401 || code == 403 || code == 404 ? "הטוקן לא מתאים (GitHub \(code))" : "GitHub \(code)")
        }
        return try JSONSerialization.jsonObject(with: data)
    }
}

enum Keychain {
    private static let service = "io.github.akivamprager.semestron"

    static var token: String? { read("gist-token") }
    static func save(_ token: String?) { write(token, "gist-token") }
    /// Moodle's calendar export address (holds a private key), for Relay.swift.
    static var moodleLink: String? { read("moodle-ics") }
    static func saveMoodleLink(_ link: String?) { write(link, "moodle-ics") }

    private static func read(_ account: String) -> String? {
        let q: [String: Any] = [kSecClass as String: kSecClassGenericPassword, kSecAttrService as String: service,
                                kSecAttrAccount as String: account, kSecReturnData as String: true]
        var out: AnyObject?
        guard SecItemCopyMatching(q as CFDictionary, &out) == errSecSuccess, let data = out as? Data else { return nil }
        return String(decoding: data, as: UTF8.self)
    }

    private static func write(_ value: String?, _ account: String) {
        let base: [String: Any] = [kSecClass as String: kSecClassGenericPassword, kSecAttrService as String: service,
                                   kSecAttrAccount as String: account]
        SecItemDelete(base as CFDictionary)
        guard let value, !value.isEmpty else { return }
        var add = base
        add[kSecValueData as String] = Data(value.utf8)
        SecItemAdd(add as CFDictionary, nil)
    }
}
