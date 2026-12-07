import SwiftUI

struct HistoryView: View {
    @Environment(HistoryStore.self) private var history
    @Environment(MarketStore.self) private var market
    @Environment(AppSettings.self) private var settings
    @State private var search = ""

    private var filtered: [HistoryEntry] {
        let q = search.trimmingCharacters(in: .whitespaces).lowercased()
        guard !q.isEmpty else { return history.entries }
        return history.entries.filter {
            [$0.analysis.title, $0.analysis.country ?? "", $0.analysis.denomination ?? "", $0.analysis.mintMark ?? ""]
                .joined(separator: " ").lowercased().contains(q)
        }
    }

    var body: some View {
        NavigationStack {
            Group {
                if history.entries.isEmpty {
                    ContentUnavailableView("No scans yet", systemImage: "clock.arrow.circlepath",
                                           description: Text("Scan a coin and it will show up here. History is saved on this phone only."))
                } else {
                    List(filtered) { entry in
                        NavigationLink(value: entry) { row(entry) }
                            .listRowBackground(Theme.panel)
                    }
                    .scrollContentBackground(.hidden)
                    .searchable(text: $search, prompt: "Search by year, coin, or mint")
                }
            }
            .background(ScreenBackground())
            .navigationTitle("History")
            .navigationDestination(for: HistoryEntry.self) { ResultView(entry: $0) }
        }
    }

    private func row(_ entry: HistoryEntry) -> some View {
        let r = entry.analysis.valueRangeUsd
        return HStack(spacing: 12) {
            Group {
                if let data = entry.thumbFront, let img = UIImage(data: data) { Image(uiImage: img).resizable().scaledToFit() } else { Color.black }
            }
            .frame(width: 56, height: 56).clipShape(RoundedRectangle(cornerRadius: 10))
            VStack(alignment: .leading, spacing: 3) {
                Text(entry.analysis.title).font(.headline)
                Text([entry.analysis.country, entry.date.formatted(date: .abbreviated, time: .omitted)].compactMap { $0 }.joined(separator: " · "))
                    .font(.caption).foregroundStyle(Theme.muted)
                Text(r.low != nil && r.high != nil
                     ? "Est. \(market.money(r.low, in: settings.currency)) – \(market.money(r.high, in: settings.currency))"
                     : "Value not sure")
                    .font(.subheadline.weight(.semibold))
            }
        }
        .padding(.vertical, 4)
    }
}
