import SwiftUI

struct AuthView: View {
    @Environment(SessionStore.self) private var session

    enum Mode: String, CaseIterable { case signIn = "Sign in", create = "Create account" }

    @State private var mode: Mode = .signIn
    @State private var email = ""
    @State private var password = ""
    @State private var password2 = ""
    @State private var message: String?
    @State private var messageIsError = false
    @State private var busy = false

    var body: some View {
        ScrollView {
            VStack(spacing: 22) {
                VStack(spacing: 8) {
                    Image("Logo").resizable().scaledToFit().frame(width: 104, height: 104)
                        .shadow(color: Theme.accent.opacity(0.35), radius: 16)
                    Text("Majors Mint").font(.largeTitle.bold())
                    Text("by Majors Coin Labs").font(.subheadline).foregroundStyle(Theme.muted)
                }
                .padding(.top, 36)

                VStack(alignment: .leading, spacing: 14) {
                    // Tapping a tab clears the message; switching tabs from code (after creating an account) keeps it.
                    Picker("", selection: Binding(get: { mode }, set: { mode = $0; message = nil })) {
                        ForEach(Mode.allCases, id: \.self) { Text($0.rawValue) }
                    }
                    .pickerStyle(.segmented)

                    field("Email") {
                        TextField("", text: $email)
                            .textContentType(.username).keyboardType(.emailAddress)
                            .textInputAutocapitalization(.never).autocorrectionDisabled()
                    }
                    field(mode == .signIn ? "Password" : "Password, at least 10 characters") {
                        SecureField("", text: $password).textContentType(mode == .signIn ? .password : .newPassword)
                    }
                    if mode == .create {
                        field("Type the password again") {
                            SecureField("", text: $password2).textContentType(.newPassword)
                        }
                    }

                    Button {
                        Task { await submit() }
                    } label: {
                        if busy { ProgressView().tint(.white) } else { Text(mode == .signIn ? "Sign in" : "Create account") }
                    }
                    .buttonStyle(PrimaryButtonStyle())
                    .disabled(busy || email.isEmpty || password.isEmpty)

                    Text(mode == .signIn ? "Forgot your password? Ask the site owner to reset it."
                                         : "New accounts are approved by hand before they can scan.")
                        .font(.footnote).foregroundStyle(Theme.muted)

                    if let text = message ?? session.notice {
                        Text(text).font(.footnote)
                            .foregroundStyle(message == nil || messageIsError ? Theme.bad : Theme.good)
                    }
                }
                .panel()

                Text("Majors Mint by Majors Coin Labs, a product of RevTech Dynamics LLC · © 2026 RevTech Dynamics LLC")
                    .font(.caption2).foregroundStyle(Theme.muted).multilineTextAlignment(.center)
            }
            .padding(20)
        }
        .scrollDismissesKeyboard(.interactively)
    }

    private func field<Content: View>(_ label: String, @ViewBuilder content: () -> Content) -> some View {
        VStack(alignment: .leading, spacing: 6) {
            Text(label).font(.subheadline.weight(.medium)).foregroundStyle(Theme.lead)
            content()
                .padding(.horizontal, 14).frame(minHeight: 50)
                .background(Theme.panel2, in: RoundedRectangle(cornerRadius: 12))
                .overlay(RoundedRectangle(cornerRadius: 12).stroke(Theme.line, lineWidth: 1))
        }
    }

    private func submit() async {
        busy = true
        defer { busy = false }
        let mail = email.trimmingCharacters(in: .whitespaces)
        do {
            switch mode {
            case .signIn:
                try await session.signIn(email: mail, password: password)
                password = ""
            case .create:
                guard password == password2 else {
                    password2 = ""
                    messageIsError = true
                    message = "The two passwords don't match. Type the password again."
                    return
                }
                let text = try await session.register(email: mail, password: password)
                password = ""; password2 = ""
                mode = .signIn
                messageIsError = false
                message = text
            }
        } catch {
            messageIsError = true
            message = error.localizedDescription
        }
    }
}
