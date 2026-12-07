import SwiftUI

@main
struct MajorsMintApp: App {
    @State private var session = SessionStore()
    @State private var settings = AppSettings()
    @State private var market = MarketStore()
    @State private var history = HistoryStore()

    var body: some Scene {
        WindowGroup {
            RootView()
                .environment(session)
                .environment(settings)
                .environment(market)
                .environment(history)
                .preferredColorScheme(.dark)
                .tint(Theme.accent)
        }
    }
}

struct RootView: View {
    @Environment(SessionStore.self) private var session
    @Environment(MarketStore.self) private var market
    @Environment(\.scenePhase) private var scenePhase

    var body: some View {
        ZStack {
            ScreenBackground()
            switch session.state {
            case .loading:
                ProgressView().tint(Theme.accent)
            case .signedOut:
                AuthView()
            case .signedIn:
                MainTabs()
                    .task { await market.loadSpotAndFx() }
            }
        }
        .task { await session.boot() }
        // Coming back to the app: check (without counting as activity) whether the 1-hour session is still on.
        .onChange(of: scenePhase) { _, phase in
            if phase == .active, session.state == .signedIn {
                Task { await session.refresh(passive: true) }
            }
        }
    }
}

struct MainTabs: View {
    var body: some View {
        TabView {
            ScanView()
                .tabItem { Label("Scan", systemImage: "viewfinder") }
            HistoryView()
                .tabItem { Label("History", systemImage: "clock.arrow.circlepath") }
            PricesView()
                .tabItem { Label("Prices", systemImage: "chart.xyaxis.line") }
            SettingsView()
                .tabItem { Label("Settings", systemImage: "slider.horizontal.3") }
        }
    }
}
