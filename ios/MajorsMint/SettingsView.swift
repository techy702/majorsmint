import SwiftUI

struct SettingsView: View {
    @Environment(SessionStore.self) private var session
    @Environment(AppSettings.self) private var settings
    @Environment(HistoryStore.self) private var history
    @State private var confirmClear = false
    @State private var showDelete = false

    var body: some View {
        @Bindable var settings = settings
        NavigationStack {
            Form {
                Section("Your plan") {
                    if let plan = session.plan {
                        LabeledContent("Plan", value: plan.name)
                        LabeledContent("Scans in the last 24 hours", value: "\(plan.used) of \(plan.limit)")
                        if plan.tier != "premium" {
                            Text("Premium gets 50 scans per 24 hours; the site owner switches it on.").font(.footnote).foregroundStyle(Theme.muted)
                        }
                    }
                }
                Section {
                    Picker("Currency", selection: $settings.currency) {
                        ForEach(AppSettings.currencies, id: \.code) { Text($0.name).tag($0.code) }
                    }
                    Toggle("Charts in my currency", isOn: $settings.chartsInMyCurrency)
                } header: { Text("Money") } footer: {
                    Text("Prices, melt values and value estimates are converted from US dollars at the European Central Bank rate. Charts stay in US dollars unless the switch is on.")
                }
                Section("History") {
                    Button("Clear history", role: .destructive) { confirmClear = true }
                        .disabled(history.entries.isEmpty)
                }
                Section("About") {
                    NavigationLink("About Majors Mint") { AboutView() }
                    Link("Privacy", destination: URL(string: "https://majorsmint.com/privacy")!)
                    Link("Majors Mint on the web", destination: URL(string: "https://majorsmint.com")!)
                }
                Section {
                    LabeledContent("Signed in as", value: session.user?.email ?? "")
                    Button("Sign out") { Task { await session.signOut() } }
                    if session.user?.isAdmin == true {
                        Text("Account deletion isn't available for the admin account.").font(.footnote).foregroundStyle(Theme.muted)
                    } else {
                        Button("Delete account", role: .destructive) { showDelete = true }
                    }
                } header: { Text("Account") } footer: {
                    Text("You're signed out after 1 hour without activity.")
                }
            }
            .scrollContentBackground(.hidden)
            .background(ScreenBackground())
            .navigationTitle("Settings")
            .confirmationDialog("Remove every saved scan from this phone? This cannot be undone.", isPresented: $confirmClear, titleVisibility: .visible) {
                Button("Clear history", role: .destructive) { history.clear() }
            }
            .sheet(isPresented: $showDelete) { DeleteAccountSheet() }
        }
    }
}

struct DeleteAccountSheet: View {
    @Environment(SessionStore.self) private var session
    @Environment(HistoryStore.self) private var history
    @Environment(\.dismiss) private var dismiss
    @State private var password = ""
    @State private var error: String?
    @State private var busy = false

    var body: some View {
        NavigationStack {
            Form {
                Section {
                    Text("This permanently removes your account and its scan records, and clears the history on this phone. This cannot be undone.")
                    SecureField("Your password", text: $password).textContentType(.password)
                    if let error { Text(error).foregroundStyle(Theme.bad).font(.footnote) }
                }
                Section {
                    Button(role: .destructive) {
                        Task {
                            busy = true
                            defer { busy = false }
                            do {
                                try await session.deleteAccount(password: password)
                                history.clear()
                                dismiss()
                            } catch {
                                self.error = error.localizedDescription
                            }
                        }
                    } label: { if busy { ProgressView() } else { Text("Delete for good") } }
                    .disabled(password.isEmpty || busy)
                }
            }
            .navigationTitle("Delete account")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar { ToolbarItem(placement: .cancellationAction) { Button("Cancel") { dismiss() } } }
        }
    }
}

struct AboutView: View {
    var body: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 14) {
                HStack(spacing: 14) {
                    Image("Logo").resizable().scaledToFit().frame(width: 64, height: 64)
                    VStack(alignment: .leading) {
                        Text("Majors Mint").font(.title3.bold())
                        Text("by Majors Coin Labs, a product of RevTech Dynamics LLC").font(.caption).foregroundStyle(Theme.muted)
                    }
                }
                Text("Photograph the front and back of a coin to see its year, mint mark, metal content, melt value, known varieties to check, a rough grade and an estimated value range.")
                Text("Coins are read by Claude, an AI model made by Anthropic. Values are estimates, not appraisals. Doubled-die and other die varieties cannot be confirmed from a phone photo, so the app lists ones to check with the coin in hand. Have anything that looks valuable checked by a coin dealer before selling.")
                Text("Photos are used only to read the coin and are not stored. Your scan history stays on this phone. Live gold and silver prices come from gold-api.com. No ads, analytics or trackers.")
                Text("Prices can be shown in US dollars, British pounds, Japanese yen, Philippine pesos, Mexican pesos or Canadian dollars (Settings).")
                VStack(alignment: .leading, spacing: 4) {
                    Text("© 2026 RevTech Dynamics LLC").font(.footnote).foregroundStyle(Theme.muted)
                    Text("Currency options idea: credit to my wonderful niece, Faythe. Thanks, Faythe!").font(.caption2).foregroundStyle(Theme.muted)
                }
            }
            .foregroundStyle(Theme.lead)
            .panel()
            .padding(18)
        }
        .background(ScreenBackground())
        .navigationTitle("About")
        .navigationBarTitleDisplayMode(.inline)
    }
}
