import SwiftUI

/// Colors from the Majors Mint design (dark navy, blue accent, amber for cautions).
enum Theme {
    static let bg = Color(hex: 0x070B14)
    static let panel = Color(hex: 0x0F1828)
    static let panel2 = Color(hex: 0x0A1220)
    static let line = Color(hex: 0x22334D)
    static let text = Color(hex: 0xEEF2F8)
    static let lead = Color(hex: 0xC9D3E0)
    static let muted = Color(hex: 0x9AA8BD)
    static let accent = Color(hex: 0x2C98EE)
    static let link = Color(hex: 0x8CC4FF)
    static let warn = Color(hex: 0xFFB347)
    static let good = Color(hex: 0x8FD6A2)
    static let bad = Color(hex: 0xFF9B8A)
    static let blueGradient = LinearGradient(colors: [Color(hex: 0x2AA3F5), Color(hex: 0x007FDA), Color(hex: 0x1A8DE6)],
                                             startPoint: .topLeading, endPoint: .bottomTrailing)
    static let panelGradient = LinearGradient(colors: [Color(hex: 0x101C2F), Color(hex: 0x0A1220)],
                                              startPoint: .topLeading, endPoint: .bottomTrailing)
}

extension Color {
    init(hex: UInt32) {
        self.init(red: Double((hex >> 16) & 0xFF) / 255, green: Double((hex >> 8) & 0xFF) / 255, blue: Double(hex & 0xFF) / 255)
    }
}

struct PanelModifier: ViewModifier {
    func body(content: Content) -> some View {
        content
            .padding(18)
            .frame(maxWidth: .infinity, alignment: .leading)
            .background(Theme.panelGradient, in: RoundedRectangle(cornerRadius: 14))
            .overlay(RoundedRectangle(cornerRadius: 14).stroke(Theme.line, lineWidth: 1))
    }
}

extension View {
    func panel() -> some View { modifier(PanelModifier()) }
}

struct PrimaryButtonStyle: ButtonStyle {
    @Environment(\.isEnabled) private var isEnabled
    func makeBody(configuration: Configuration) -> some View {
        configuration.label
            .font(.headline)
            .foregroundStyle(.white)
            .frame(maxWidth: .infinity, minHeight: 54)
            .background(isEnabled ? AnyShapeStyle(Theme.blueGradient) : AnyShapeStyle(Theme.panel2), in: RoundedRectangle(cornerRadius: 12))
            .overlay(RoundedRectangle(cornerRadius: 12).stroke(isEnabled ? .clear : Theme.line, style: StrokeStyle(lineWidth: 1, dash: [4])))
            .opacity(configuration.isPressed ? 0.85 : (isEnabled ? 1 : 0.6))
    }
}

struct SecondaryButtonStyle: ButtonStyle {
    var danger = false
    func makeBody(configuration: Configuration) -> some View {
        configuration.label
            .font(.headline)
            .foregroundStyle(danger ? Theme.warn : Theme.text)
            .frame(maxWidth: .infinity, minHeight: 50)
            .background(danger ? Color(hex: 0x1D1608) : Theme.panel2, in: RoundedRectangle(cornerRadius: 12))
            .overlay(RoundedRectangle(cornerRadius: 12).stroke(danger ? Color(hex: 0x8A6A2A) : Theme.line, lineWidth: 1))
            .opacity(configuration.isPressed ? 0.8 : 1)
    }
}

struct Chip: View {
    var text: String
    var color: Color = Theme.link
    var body: some View {
        Text(text)
            .font(.caption.weight(.semibold))
            .foregroundStyle(color)
            .padding(.horizontal, 10).padding(.vertical, 4)
            .background(color.opacity(0.12), in: Capsule())
            .overlay(Capsule().stroke(color.opacity(0.35), lineWidth: 1))
    }
}

/// Screen background used by every tab.
struct ScreenBackground: View {
    var body: some View {
        ZStack {
            Theme.bg
            RadialGradient(colors: [Color(hex: 0x12305A).opacity(0.35), .clear], center: .topTrailing, startRadius: 0, endRadius: 500)
        }
        .ignoresSafeArea()
    }
}
