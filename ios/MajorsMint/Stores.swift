import Foundation
import Observation
import UIKit

// MARK: - Session (sign-in, plan)

@MainActor @Observable
final class SessionStore {
    enum State { case loading, signedOut, signedIn }

    var state: State = .loading
    var user: PublicUser?
    var plan: Plan?
    /// Shown on the sign-in screen (for example after the 1-hour timeout).
    var notice: String?

    private let api = APIClient.shared

    func boot() async {
        guard api.token != nil else { state = .signedOut; return }
        await refresh()
    }

    /// Loads the account and plan. A failed sign-in check shows the sign-in screen.
    func refresh(passive: Bool = false) async {
        do {
            let me: MeResponse = try await api.get(passive ? "/api/me?passive=1" : "/api/me")
            user = me.user
            plan = me.plan
            state = .signedIn
        } catch APIClient.APIError.unauthorized {
            if state == .signedIn { notice = "You were signed out after 1 hour without activity. Please sign in again." }
            signedOutLocally()
        } catch {
            // Network trouble: keep the current screen; a signed-out user stays on the sign-in screen.
            if state == .loading { state = api.token == nil ? .signedOut : .signedIn }
        }
    }

    struct Credentials: Encodable { var email: String; var password: String; var client = "ios" }

    func signIn(email: String, password: String) async throws {
        let response: LoginResponse = try await api.post("/api/login", Credentials(email: email, password: password))
        api.token = response.token
        user = response.user
        notice = nil
        await refresh()
    }

    func register(email: String, password: String) async throws -> String {
        let response: OkResponse = try await api.post("/api/register", Credentials(email: email, password: password))
        return response.message ?? "Account created. You can sign in once it is approved."
    }

    func signOut() async {
        struct Empty: Encodable {}
        let _: OkResponse? = try? await api.post("/api/logout", Empty())
        signedOutLocally()
    }

    struct PasswordBody: Encodable { var password: String }

    func deleteAccount(password: String) async throws {
        let _: OkResponse = try await api.post("/api/account/delete", PasswordBody(password: password))
        notice = "Your account was deleted."
        signedOutLocally()
    }

    func signedOutLocally() {
        api.token = nil
        user = nil
        plan = nil
        state = .signedOut
    }
}

// MARK: - Settings (currency)

@MainActor @Observable
final class AppSettings {
    static let currencies: [(code: String, name: String)] = [
        ("USD", "US dollar ($)"), ("GBP", "British pound (£)"), ("JPY", "Japanese yen (¥)"),
        ("PHP", "Philippine peso (₱)"), ("MXN", "Mexican peso (MX$)"), ("CAD", "Canadian dollar (CA$)"),
    ]

    var currency: String = UserDefaults.standard.string(forKey: "currency") ?? "USD" {
        didSet { UserDefaults.standard.set(currency, forKey: "currency") }
    }
    /// Price charts stay in US dollars unless this is on.
    var chartsInMyCurrency: Bool = UserDefaults.standard.bool(forKey: "chartsInMyCurrency") {
        didSet { UserDefaults.standard.set(chartsInMyCurrency, forKey: "chartsInMyCurrency") }
    }
}

// MARK: - Prices (live spot, history, exchange rates)

@MainActor @Observable
final class MarketStore {
    var spot: SpotPrices?
    var history: MarketHistory?
    var fx: FxRates?
    var historyMessage: String?

    private let api = APIClient.shared

    func loadSpotAndFx() async {
        if let s: SpotPrices = try? await api.get("/api/spot") { spot = s }
        if let f: FxRates = try? await api.get("/api/fx") { fx = f }
    }

    func loadHistory() async {
        if history != nil { return }
        do {
            history = try await api.get("/api/market")
            historyMessage = nil
        } catch APIClient.APIError.server(let code, _, _) {
            historyMessage = code == "history_not_set_up" ? "Price history is not switched on yet." : "Price history is unavailable right now."
        } catch {
            historyMessage = "Price history is unavailable right now."
        }
    }

    func rate(_ code: String) -> Double? { code == "USD" ? 1 : fx?.rates[code] }

    /// The currency money is actually shown in: the chosen one, or US dollars until rates have loaded.
    func shown(_ code: String) -> String { rate(code) == nil ? "USD" : code }

    /// A US dollar amount, shown in `code`.
    func money(_ usd: Double?, in code: String) -> String {
        guard let usd else { return "—" }
        let c = shown(code)
        return (usd * (rate(c) ?? 1)).formatted(.currency(code: c))
    }

    func convertedNote(for code: String) -> String? {
        let c = shown(code)
        guard c != "USD", let r = rate(c) else { return nil }
        return "Converted from US dollars at the \(fx?.rateDate ?? "latest") rate (1 US dollar = \(r.formatted(.currency(code: c))))."
    }
}

// MARK: - History (this phone only)

struct HistoryEntry: Codable, Identifiable, Hashable {
    var id = UUID()
    var date = Date()
    var analysis: CoinAnalysis
    var thumbFront: Data?
    var thumbBack: Data?
    /// Which details the person typed in themselves ("Enter date or mint mark").
    var enteredYear: Bool? = nil
    var enteredMintMark: Bool? = nil
}

@MainActor @Observable
final class HistoryStore {
    private(set) var entries: [HistoryEntry] = []
    private let maxEntries = 200
    private let url: URL = {
        let dir = FileManager.default.urls(for: .applicationSupportDirectory, in: .userDomainMask)[0]
        try? FileManager.default.createDirectory(at: dir, withIntermediateDirectories: true)
        return dir.appending(path: "history.json")
    }()

    init() {
        if let data = try? Data(contentsOf: url), let list = try? JSONDecoder().decode([HistoryEntry].self, from: data) {
            entries = list
        }
    }

    func add(_ entry: HistoryEntry) {
        entries.insert(entry, at: 0)
        if entries.count > maxEntries { entries.removeLast(entries.count - maxEntries) }
        save()
    }

    func update(_ entry: HistoryEntry) {
        guard let i = entries.firstIndex(where: { $0.id == entry.id }) else { return }
        entries[i] = entry
        save()
    }

    func clear() {
        entries = []
        save()
    }

    private func save() {
        if let data = try? JSONEncoder().encode(entries) {
            try? data.write(to: url, options: [.atomic, .completeFileProtection])
        }
    }
}
