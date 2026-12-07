import SwiftUI

struct ResultView: View {
    @State private var entry: HistoryEntry
    var justScanned = false

    init(entry: HistoryEntry, justScanned: Bool = false) {
        _entry = State(initialValue: entry)
        self.justScanned = justScanned
    }

    @Environment(HistoryStore.self) private var history
    @State private var showRefine = false
    private var needsDetails: Bool { a.identified && (a.year == nil || a.mintMark == nil) }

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
                if needsDetails || entry.enteredYear == true || entry.enteredMintMark == true {
                    Button { showRefine = true } label: { Label("Enter date or mint mark", systemImage: "pencil") }
                        .buttonStyle(needsDetails ? AnyButtonStyle(PrimaryButtonStyle()) : AnyButtonStyle(SecondaryButtonStyle()))
                }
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
        .sheet(isPresented: $showRefine) {
            RefineSheet(analysis: entry.analysis) { response in
                entry.analysis = response.analysis
                if response.entered?.year == true { entry.enteredYear = true }
                if response.entered?.mintMark == true { entry.enteredMintMark = true }
                history.update(entry)
            }
            .presentationDetents([.medium, .large])
        }
        // Right after a scan, offer to fill in what the photos didn't show.
        .task { if justScanned && needsDetails { showRefine = true } }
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
                fact("Year", a.year.map(String.init) ?? "Can't read it", sub: entry.enteredYear == true ? "entered by you" : nil)
                fact("Mint mark", a.mintMarkText, sub: entry.enteredMintMark == true ? "entered by you" : nil)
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

/// Lets one button switch between the two button styles.
struct AnyButtonStyle: ButtonStyle {
    private let make: (Configuration) -> AnyView
    init<S: ButtonStyle>(_ style: S) { make = { AnyView(style.makeBody(configuration: $0)) } }
    func makeBody(configuration: Configuration) -> some View { make(configuration) }
}

/// "Can you read it on the coin?": type the year and pick the mint mark; Claude re-works the result from text.
struct RefineSheet: View {
    let analysis: CoinAnalysis
    var onUpdated: (RefineResponse) -> Void

    @Environment(\.dismiss) private var dismiss
    @Environment(SessionStore.self) private var session
    @State private var yearText = ""
    @State private var mint = ""
    @State private var otherMint = ""
    @State private var error: String?
    @State private var busy = false

    private static let marks: [(value: String, label: String)] = [
        ("", "I can't tell"), ("none", "No mint mark"), ("P", "P (Philadelphia)"), ("D", "D (Denver)"),
        ("S", "S (San Francisco)"), ("W", "W (West Point)"), ("O", "O (New Orleans)"), ("CC", "CC (Carson City)"), ("other", "Other…"),
    ]

    var body: some View {
        NavigationStack {
            Form {
                Section {
                    Text(introText).font(.subheadline).foregroundStyle(Theme.lead)
                    TextField("Year, for example 1964", text: $yearText).keyboardType(.numberPad)
                    Picker("Mint mark", selection: $mint) {
                        ForEach(Self.marks, id: \.value) { Text($0.label).tag($0.value) }
                    }
                    if mint == "other" {
                        TextField("Other mint mark (letters only)", text: $otherMint)
                            .textInputAutocapitalization(.characters).autocorrectionDisabled()
                    }
                    if let error { Text(error).font(.footnote).foregroundStyle(Theme.bad) }
                } footer: {
                    Text("This re-works the result for the date and mint mark you enter. It doesn't use one of your scans.")
                }
                Section {
                    Button { Task { await submit() } } label: {
                        if busy { ProgressView() } else { Text("Update result") }
                    }
                    .disabled(busy)
                }
            }
            .navigationTitle("Can you read it?")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar { ToolbarItem(placement: .cancellationAction) { Button("Not now") { dismiss() } } }
            .onAppear {
                if let y = analysis.year { yearText = String(y) }
                if let m = analysis.mintMark {
                    if Self.marks.contains(where: { $0.value == m }) { mint = m } else { mint = "other"; otherMint = m }
                }
            }
        }
    }

    private var introText: String {
        let missing = [analysis.year == nil ? "the date" : nil, analysis.mintMark == nil ? "the mint mark" : nil].compactMap { $0 }
        return missing.isEmpty
            ? "Change the date or mint mark if they are wrong, and the result will be updated for that exact coin."
            : "The photos didn't show \(missing.joined(separator: " or ")) clearly. If you can read it on the coin, enter it here and the result will be updated for that exact coin."
    }

    struct RefineBody: Encodable { var analysis: CoinAnalysis; var year: Int?; var mintMark: String? }

    private func submit() async {
        let trimmed = yearText.trimmingCharacters(in: .whitespaces)
        let year = trimmed.isEmpty ? nil : Int(trimmed)
        let maxYear = Calendar.current.component(.year, from: Date()) + 1
        if !trimmed.isEmpty, year == nil || year! < 1700 || year! > maxYear { error = "Enter a 4-digit year, like 1964."; return }
        let mark: String? = mint.isEmpty ? nil : mint == "other" ? (otherMint.isEmpty ? nil : otherMint.uppercased()) : mint
        if year == nil && mark == nil { error = "Enter a year or pick a mint mark."; return }
        busy = true
        defer { busy = false }
        do {
            let response: RefineResponse = try await APIClient.shared.post("/api/refine", RefineBody(analysis: analysis, year: year, mintMark: mark))
            onUpdated(response)
            dismiss()
        } catch APIClient.APIError.unauthorized {
            dismiss()
            session.notice = "You were signed out after 1 hour without activity. Please sign in again."
            session.signedOutLocally()
        } catch {
            self.error = error.localizedDescription
        }
    }
}
