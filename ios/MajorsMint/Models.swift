import Foundation

// Decoded with .convertFromSnakeCase, so `value_range_usd` becomes `valueRangeUsd`, and so on.
// These mirror worker/src/schema.ts (CoinAnalysis) and the API responses in the README.

struct CoinAnalysis: Codable, Hashable {
    var identified: Bool
    var country: String?
    var denomination: String?
    var series: String?
    var year: Int?
    var mintMark: String?
    var confidence: Double
    var composition: Composition
    var estimatedGrade: String?
    var gradeNotes: String
    var varietiesToCheck: [Variety]
    var errorsSpotted: [String]
    var valueRangeUsd: ValueRange
    var valueNotes: String
    var photoQualityIssues: [String]
    var retakeAdvice: String?

    struct Composition: Codable, Hashable {
        var metal: String?
        var fineness: Double?
        var weightG: Double?
        var notes: String?
    }

    struct Variety: Codable, Hashable {
        var name: String
        var whatToLookFor: String
        var visibleInPhoto: String // "yes" | "no" | "unclear"
    }

    struct ValueRange: Codable, Hashable {
        var low: Double?
        var high: Double?
    }

    var title: String {
        guard identified else { return "Couldn't identify this coin" }
        var date = year.map(String.init) ?? ""
        if let m = mintMark, m != "none", !date.isEmpty { date += "-\(m)" }
        let name = series ?? denomination ?? ""
        let t = [date, name].filter { !$0.isEmpty }.joined(separator: " ")
        return t.isEmpty ? "Unidentified coin" : t
    }

    var mintMarkText: String {
        guard let m = mintMark else { return "Can't tell" }
        return m == "none" ? "None" : m
    }
}

struct PublicUser: Codable, Hashable {
    var id: Int
    var email: String
    var isAdmin: Bool
    var tier: String
}

struct Plan: Codable, Hashable {
    var tier: String
    var limit: Int
    var used: Int
    var left: Int
    var nextScanAt: String?

    var name: String { tier == "premium" ? "Premium" : "Free" }
}

struct MeResponse: Codable { var user: PublicUser; var plan: Plan? }
struct LoginResponse: Codable { var token: String; var user: PublicUser }
struct OkResponse: Codable { var ok: Bool?; var status: String?; var message: String? }

struct AnalyzeResponse: Codable {
    var analysis: CoinAnalysis?
    var error: String?
    var plan: Plan?
    var dailyScanLimit: Int?
}

struct SpotPrices: Codable, Hashable {
    var goldUsdOz: Double
    var silverUsdOz: Double
    var updatedAt: String
    var source: String
}

struct DailyPrice: Codable, Hashable, Identifiable {
    var day: String
    var price: Double
    var id: String { day }
    var date: Date { ISO8601DateFormatter.dayOnly.date(from: String(day.prefix(10))) ?? .distantPast }
}

struct OHLC: Codable, Hashable {
    var open: Double
    var high: Double
    var low: Double
    var close: Double
    var changePercent: Double
}

struct MetalHistory: Codable, Hashable {
    var daily: [DailyPrice]
    var ohlc30d: OHLC?
}

struct MarketHistory: Codable, Hashable {
    var gold: MetalHistory
    var silver: MetalHistory
    var fetchedAt: String
    var source: String
}

struct FxRates: Codable, Hashable {
    var rates: [String: Double]
    var rateDate: String?
    var source: String
}

struct RefineResponse: Codable {
    var analysis: CoinAnalysis
    var entered: Entered?
    var refinesLeft: Int?
    struct Entered: Codable { var year: Bool; var mintMark: Bool }
}

struct APIErrorBody: Codable {
    var error: String?
    var message: String?
    var plan: Plan?
    var dailyScanLimit: Int?
}

extension ISO8601DateFormatter {
    static let dayOnly: ISO8601DateFormatter = {
        let f = ISO8601DateFormatter()
        f.formatOptions = [.withFullDate]
        return f
    }()
    static let full: ISO8601DateFormatter = {
        let f = ISO8601DateFormatter()
        f.formatOptions = [.withInternetDateTime, .withFractionalSeconds]
        return f
    }()
    static let plain = ISO8601DateFormatter()
}

func parseServerDate(_ s: String?) -> Date? {
    guard let s else { return nil }
    return ISO8601DateFormatter.full.date(from: s) ?? ISO8601DateFormatter.plain.date(from: s)
}
