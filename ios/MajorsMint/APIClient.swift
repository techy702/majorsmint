import Foundation
import Security

/// Talks to https://majorsmint.com. The sign-in token is kept in the Keychain and sent as a Bearer token.
/// The server ends an app session after 1 hour without activity.
final class APIClient {
    static let shared = APIClient()
    static let baseURL = URL(string: "https://majorsmint.com")!

    enum APIError: LocalizedError {
        case unauthorized
        case server(code: String, message: String?, body: APIErrorBody?)
        case network(String)

        var errorDescription: String? {
            switch self {
            case .unauthorized: return "Please sign in again."
            case .server(_, let message, _): return message ?? "Something went wrong. Please try again."
            case .network(let text): return text
            }
        }
    }

    private let session: URLSession = {
        let config = URLSessionConfiguration.default
        config.timeoutIntervalForRequest = 90 // a scan takes about 15 seconds; allow for slow networks
        config.httpCookieStorage = nil         // the app uses the Bearer token, not cookies
        return URLSession(configuration: config)
    }()

    private let decoder: JSONDecoder = {
        let d = JSONDecoder()
        d.keyDecodingStrategy = .convertFromSnakeCase
        return d
    }()

    private let encoder: JSONEncoder = {
        let e = JSONEncoder()
        e.keyEncodingStrategy = .convertToSnakeCase
        return e
    }()

    var token: String? {
        get { Keychain.read() }
        set { if let newValue { Keychain.save(newValue) } else { Keychain.delete() } }
    }

    func get<T: Decodable>(_ path: String) async throws -> T {
        try await send(path, method: "GET", body: Optional<Empty>.none)
    }

    func post<T: Decodable, B: Encodable>(_ path: String, _ body: B) async throws -> T {
        try await send(path, method: "POST", body: body)
    }

    private struct Empty: Encodable {}

    private func send<T: Decodable, B: Encodable>(_ path: String, method: String, body: B?) async throws -> T {
        var request = URLRequest(url: Self.baseURL.appending(path: path))
        request.httpMethod = method
        request.setValue("application/json", forHTTPHeaderField: "accept")
        if let token { request.setValue("Bearer \(token)", forHTTPHeaderField: "authorization") }
        if let body {
            request.setValue("application/json", forHTTPHeaderField: "content-type")
            request.httpBody = try encoder.encode(body)
        }
        let data: Data
        let response: URLResponse
        do {
            (data, response) = try await session.data(for: request)
        } catch {
            throw APIError.network("Can't reach Majors Mint. Check the internet connection and try again.")
        }
        let status = (response as? HTTPURLResponse)?.statusCode ?? 0
        if (200..<300).contains(status) {
            return try decoder.decode(T.self, from: data)
        }
        let errorBody = try? decoder.decode(APIErrorBody.self, from: data)
        if status == 401 && (errorBody?.error == nil || errorBody?.error == "unauthorized") {
            throw APIError.unauthorized
        }
        throw APIError.server(code: errorBody?.error ?? "http_\(status)", message: errorBody?.message, body: errorBody)
    }
}

/// The sign-in token in the Keychain (this device only, available after the first unlock).
enum Keychain {
    private static let service = "com.revtechdynamics.majorsmint.session"

    private static var query: [String: Any] {
        [kSecClass as String: kSecClassGenericPassword, kSecAttrService as String: service, kSecAttrAccount as String: "token"]
    }

    static func save(_ value: String) {
        delete()
        var item = query
        item[kSecValueData as String] = Data(value.utf8)
        item[kSecAttrAccessible as String] = kSecAttrAccessibleAfterFirstUnlockThisDeviceOnly
        SecItemAdd(item as CFDictionary, nil)
    }

    static func read() -> String? {
        var q = query
        q[kSecReturnData as String] = true
        q[kSecMatchLimit as String] = kSecMatchLimitOne
        var result: AnyObject?
        guard SecItemCopyMatching(q as CFDictionary, &result) == errSecSuccess, let data = result as? Data else { return nil }
        return String(data: data, encoding: .utf8)
    }

    static func delete() {
        SecItemDelete(query as CFDictionary)
    }
}
