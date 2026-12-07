import Charts
import SwiftUI

struct PricesView: View {
    @Environment(MarketStore.self) private var market
    @Environment(AppSettings.self) private var settings
    @State private var days = 365

    /// Charts stay in US dollars unless "Charts in my currency" is on in Settings.
    private var chartCurrency: String { settings.chartsInMyCurrency ? market.shown(settings.currency) : "USD" }
    private var chartRate: Double { market.rate(chartCurrency) ?? 1 }

    var body: some View {
        NavigationStack {
            ScrollView {
                VStack(alignment: .leading, spacing: 16) {
                    quotes
                    if let note = market.convertedNote(for: settings.currency) {
                        Text(note).font(.footnote).foregroundStyle(Theme.muted)
                    }
                    Picker("Range", selection: $days) {
                        Text("1 month").tag(30)
                        Text("6 months").tag(182)
                        Text("1 year").tag(365)
                    }
                    .pickerStyle(.segmented)
                    if let h = market.history {
                        chart("Gold", h.gold)
                        chart("Silver", h.silver)
                        Text("Daily average spot price in \(chartCurrency == "USD" ? "US dollars" : chartCurrency) per troy ounce, from \(h.source). Change the chart currency in Settings.")
                            .font(.footnote).foregroundStyle(Theme.muted)
                    } else if let msg = market.historyMessage {
                        Text(msg).foregroundStyle(Theme.muted).panel()
                    } else {
                        ProgressView().tint(Theme.accent).frame(maxWidth: .infinity).padding(30)
                    }
                }
                .padding(18)
            }
            .background(ScreenBackground())
            .navigationTitle("Gold and silver")
            .task { await market.loadHistory() }
            .refreshable { await market.loadSpotAndFx() }
        }
    }

    private var quotes: some View {
        HStack(spacing: 12) {
            quote("Gold", market.spot?.goldUsdOz)
            quote("Silver", market.spot?.silverUsdOz)
        }
    }

    private func quote(_ name: String, _ usd: Double?) -> some View {
        VStack(alignment: .leading, spacing: 4) {
            Text("\(name), per troy ounce").font(.caption).foregroundStyle(Theme.muted)
            Text(market.money(usd, in: settings.currency)).font(.title2.weight(.semibold)).minimumScaleFactor(0.6).lineLimit(1)
        }
        .panel()
    }

    private func chart(_ name: String, _ metal: MetalHistory) -> some View {
        let cutoff = Date().addingTimeInterval(-Double(days) * 86_400)
        let points = metal.daily.filter { $0.date >= cutoff }.sorted { $0.date < $1.date }
        return VStack(alignment: .leading, spacing: 10) {
            if points.count < 2 {
                Text(name).font(.headline)
                Text("Not enough data for this range.").font(.footnote).foregroundStyle(Theme.muted)
            } else {
                let first = points.first!.price, last = points.last!.price
                let change = (last - first) / first * 100
                HStack(alignment: .firstTextBaseline) {
                    Text(name).font(.headline)
                    Spacer()
                    Text("\(fmt(last)) · \(change >= 0 ? "▲" : "▼") \(abs(change).formatted(.number.precision(.fractionLength(1))))%")
                        .font(.subheadline).foregroundStyle(change >= 0 ? Theme.good : Theme.bad)
                }
                let values = points.map { $0.price * chartRate }
                let lo = values.min()!, hi = values.max()!, pad = max((hi - lo) * 0.08, hi * 0.005)
                Chart(points) { p in
                    AreaMark(x: .value("Day", p.date), yStart: .value("Low", lo - pad), yEnd: .value("Price", p.price * chartRate))
                        .foregroundStyle(LinearGradient(colors: [Color(hex: 0x338CED).opacity(0.28), .clear], startPoint: .top, endPoint: .bottom))
                    LineMark(x: .value("Day", p.date), y: .value("Price", p.price * chartRate))
                        .foregroundStyle(Color(hex: 0x338CED))
                        .lineStyle(StrokeStyle(lineWidth: 2))
                }
                .chartYScale(domain: (lo - pad)...(hi + pad))
                .chartYAxis {
                    AxisMarks(position: .leading, values: .automatic(desiredCount: 4)) { v in
                        AxisGridLine().foregroundStyle(Theme.line)
                        AxisValueLabel { if let d = v.as(Double.self) { Text(d.formatted(.currency(code: chartCurrency).precision(.fractionLength(0)))) } }
                    }
                }
                .frame(height: 200)
                if let o = metal.ohlc30d {
                    Text("Last 30 days").font(.caption).foregroundStyle(Theme.muted)
                    LazyVGrid(columns: Array(repeating: GridItem(.flexible()), count: 3), alignment: .leading, spacing: 8) {
                        mini("Open", fmt(o.open)); mini("High", fmt(o.high)); mini("Low", fmt(o.low))
                        mini("Close", fmt(o.close))
                        mini("Change", "\(o.changePercent >= 0 ? "+" : "")\(o.changePercent.formatted(.number.precision(.fractionLength(2))))%")
                    }
                }
            }
        }
        .panel()
    }

    private func fmt(_ usd: Double) -> String { (usd * chartRate).formatted(.currency(code: chartCurrency)) }

    private func mini(_ label: String, _ value: String) -> some View {
        VStack(alignment: .leading, spacing: 2) {
            Text(label).font(.caption2).foregroundStyle(Theme.muted)
            Text(value).font(.footnote.weight(.semibold)).lineLimit(1).minimumScaleFactor(0.7)
        }
    }
}
