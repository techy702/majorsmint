import SwiftUI

struct ResultView: View {
    let entry: HistoryEntry
    var justScanned = false

    @Environment(MarketStore.self) private var market
    @Environment(AppSettings.self) private var settings
    @Environment(SessionStore.self) private var session

    private var a: CoinAnalysis { entry.analysis }
    private let troyOunceGrams = 31.1034768

    private var melt: (metal: String?, ounces: Double?, usd: Double?) {
        let metalText = (a.composition.metal ?? "").lowercased()
        let metal = metalText.contains("gold") ? "gold" : metalText.contains("silver") ? "silver" : nil
        guard let metal, let w = a.composition.weightG, let f = a.composition.fineness else { return (metal, nil, nil) }
        let oz = w * f / troyOunceGrams
        let spot = metal == "gold" ? market.spot?.goldUsdOz : market.spot?.silverUsdOz
        return (metal, oz, spot.map { $0 * oz })
    }

    private func money(_ usd: Double?) -> String { market.money(usd, in: settings.currency) }

    var body: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 16) {
                header
                keyFacts
                valueRange
                varieties
                if !a.errorsSpotted.isEmpty {
                    section("Errors spotted") {
                        ForEach(a.errorsSpotted, id: \.self) { row($0, icon: "exclamationmark.triangle", color: Theme.warn) }
                    }
                }
                photoQuality
                Text("Scanned \(entry.date.formatted(date: .abbreviated, time: .shortened))"
                     + (justScanned ? (session.plan.map { " · \($0.left) of \($0.limit) scans left in the last 24 hours" } ?? "") : ""))
                    .font(.footnote).foregroundStyle(Theme.muted)
            }
            .padding(18)
        }
        .background(ScreenBackground())
        .navigationTitle("Result")
        .navigationBarTitleDisplayMode(.inline)
        .toolbar {
            ShareLink(item: shareText) { Image(systemName: "square.and.arrow.up") }
        }
    }

    private var header: some View {
        VStack(alignment: .leading, spacing: 12) {
            HStack(spacing: 10) {
                thumb(entry.thumbFront, "Front")
                thumb(entry.thumbBack, "Back")
                Spacer()
                if justScanned { Chip(text: "Saved to history", color: Theme.good) }
            }
            Text(a.title).font(.title2.bold())
            Text([a.country, a.denomination, a.mintMark == "none" ? "no mint mark" : a.mintMark.map { "mint mark \($0)" }]
                .compactMap { $0 }.joined(separator: " · "))
                .foregroundStyle(Theme.muted)
            HStack(spacing: 10) {
                Text("Confidence").font(.caption).foregroundStyle(Theme.muted)
                ProgressView(value: a.confidence).tint(Theme.accent)
                Text("\(a.confidence >= 0.85 ? "High" : a.confidence >= 0.6 ? "Medium" : "Low"), \(Int((a.confidence * 100).rounded()))%")
                    .font(.subheadline.weight(.semibold))
            }
        }
        .panel()
    }

    private func thumb(_ data: Data?, _ caption: String) -> some View {
        VStack(spacing: 4) {
            Group {
                if let data, let img = UIImage(data: data) { Image(uiImage: img).resizable().scaledToFit() } else { Color.black }
            }
            .frame(width: 84, height: 84).clipShape(RoundedRectangle(cornerRadius: 10))
            Text(caption).font(.caption2).foregroundStyle(Theme.muted)
        }
    }

    private var keyFacts: some View {
        section("Key facts") {
            LazyVGrid(columns: [GridItem(.flexible()), GridItem(.flexible())], spacing: 10) {
                fact("Year", a.year.map(String.init) ?? "Can't read it")
                fact("Mint mark", a.mintMarkText)
                fact("Composition", a.composition.metal ?? "Not sure",
                     sub: a.composition.fineness.map { "\(($0 * 100).formatted(.number.precision(.fractionLength(0...1))))% fine" })
                if let oz = melt.ounces {
                    fact("\(melt.metal == "gold" ? "Gold" : "Silver") weight", "\(oz.formatted(.number.precision(.fractionLength(4)))) oz",
                         sub: "troy, from \(a.composition.weightG ?? 0) g coin")
                } else if let w = a.composition.weightG {
                    fact("Weight", "\(w) g")
                }
                fact("Estimated grade", a.estimatedGrade ?? "Can't judge", sub: "from photos only")
                if melt.metal != nil {
                    fact("Melt value", money(melt.usd), sub: melt.usd == nil ? "Live price not loaded" : "at today's \(melt.metal!) price")
                } else {
                    fact("Melt value", "Face value", sub: "Not a silver or gold coin")
                }
            }
            if let notes = a.composition.notes { Text(notes).font(.footnote).foregroundStyle(Theme.muted) }
            if !a.gradeNotes.isEmpty { Text(a.gradeNotes).font(.footnote).foregroundStyle(Theme.muted) }
        }
    }

    private var valueRange: some View {
        section("Estimated value range") {
            if let low = a.valueRangeUsd.low, let high = a.valueRangeUsd.high {
                Text(low == high ? money(low) : "\(money(low)) – \(money(high))").font(.system(size: 34, weight: .semibold))
                if let note = market.convertedNote(for: settings.currency) {
                    Text("\(note) The estimate was made in US dollars: \(low.formatted(.currency(code: "USD"))) – \(high.formatted(.currency(code: "USD"))).")
                        .font(.footnote).foregroundStyle(Theme.muted)
                }
            } else {
                Text("Not sure").font(.title.weight(.semibold))
            }
            if let usd = melt.usd { Text("Melt floor \(money(usd))").font(.footnote).foregroundStyle(Theme.muted) }
            if !a.valueNotes.isEmpty { Text(a.valueNotes).font(.subheadline).foregroundStyle(Theme.lead) }
            Text("Estimate, not an appraisal and not an offer to buy. Have anything that looks valuable checked by a coin dealer before selling.")
                .font(.footnote).foregroundStyle(Theme.muted)
        }
    }

    private var varieties: some View {
        section("Varieties to check") {
            if a.varietiesToCheck.isEmpty {
                row("No known varieties are listed for this coin.", icon: "checkmark.circle", color: Theme.accent)
            } else {
                Label("A phone photo cannot confirm a doubled die or other die variety. Check these with the coin in hand, ideally with a loupe.",
                      systemImage: "exclamationmark.triangle")
                    .font(.footnote).foregroundStyle(Color(hex: 0xF3DCB4))
                    .padding(12).background(Color(hex: 0x1D1608), in: RoundedRectangle(cornerRadius: 12))
                ForEach(a.varietiesToCheck, id: \.self) { v in
                    VStack(alignment: .leading, spacing: 4) {
                        HStack {
                            Text(v.name).font(.subheadline.weight(.semibold))
                            Chip(text: v.visibleInPhoto == "yes" ? "Seen in photo" : v.visibleInPhoto == "no" ? "Not seen" : "Can't tell",
                                 color: v.visibleInPhoto == "yes" ? Theme.good : v.visibleInPhoto == "no" ? Theme.muted : Theme.warn)
                        }
                        Text(v.whatToLookFor).font(.footnote).foregroundStyle(Theme.lead)
                    }
                    .padding(12).frame(maxWidth: .infinity, alignment: .leading)
                    .background(Theme.panel2, in: RoundedRectangle(cornerRadius: 12))
                }
            }
        }
    }

    private var photoQuality: some View {
        section("Photo quality") {
            if a.photoQualityIssues.isEmpty {
                row("Photos are good enough.", icon: "checkmark.circle", color: Theme.accent)
            }
            ForEach(a.photoQualityIssues, id: \.self) { row($0, icon: "exclamationmark.triangle", color: Theme.warn) }
            if let advice = a.retakeAdvice {
                Label(advice, systemImage: "arrow.counterclockwise").font(.footnote).foregroundStyle(Color(hex: 0xF3DCB4))
                    .padding(12).background(Color(hex: 0x1D1608), in: RoundedRectangle(cornerRadius: 12))
            }
        }
    }

    private func section<Content: View>(_ title: String, @ViewBuilder content: () -> Content) -> some View {
        VStack(alignment: .leading, spacing: 12) {
            Text(title).font(.headline)
            content()
        }
        .panel()
    }

    private func fact(_ label: String, _ value: String, sub: String? = nil) -> some View {
        VStack(alignment: .leading, spacing: 2) {
            Text(label).font(.caption).foregroundStyle(Theme.muted)
            Text(value).font(.headline)
            if let sub { Text(sub).font(.caption2).foregroundStyle(Theme.muted) }
        }
        .padding(12).frame(maxWidth: .infinity, minHeight: 74, alignment: .topLeading)
        .background(Theme.panel2, in: RoundedRectangle(cornerRadius: 12))
        .overlay(RoundedRectangle(cornerRadius: 12).stroke(Theme.line, lineWidth: 1))
    }

    private func row(_ text: String, icon: String, color: Color) -> some View {
        Label { Text(text).font(.subheadline).foregroundStyle(Theme.lead) } icon: { Image(systemName: icon).foregroundStyle(color) }
    }

    private var shareText: String {
        let r = a.valueRangeUsd
        var lines = [a.title, [a.country, a.denomination].compactMap { $0 }.joined(separator: " · "),
                     "Grade (estimate): \(a.estimatedGrade ?? "not sure")",
                     "Value (estimate): \(r.low != nil && r.high != nil ? "\(money(r.low)) – \(money(r.high))" : "not sure")"]
        if !a.varietiesToCheck.isEmpty { lines.append("Varieties to check: \(a.varietiesToCheck.map(\.name).joined(separator: "; "))") }
        lines.append("From Majors Mint. Estimate, not an appraisal.")
        return lines.joined(separator: "\n")
    }
}
