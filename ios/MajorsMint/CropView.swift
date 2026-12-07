import SwiftUI
import UIKit

/// Frame the coin: drag to move, pinch or use the slider to zoom, turn in 90-degree steps and straighten.
/// The photo sits under a fixed square; what the square shows is what gets scanned (up to 1500 px).
struct CropView: View {
    let image: UIImage
    var onDone: (UIImage?) -> Void

    // The photo's placement in the square, in points: top-left offset, scale, and rotation in degrees.
    @State private var tx: CGFloat = 0
    @State private var ty: CGFloat = 0
    @State private var s: CGFloat = 1
    @State private var rot: Double = 0
    @State private var side: CGFloat = 0
    @State private var dragStart: CGPoint?
    @State private var pinchStart: CGFloat?

    private static let maxOutput: CGFloat = 1500

    private var W: CGFloat { image.size.width }
    private var H: CGFloat { image.size.height }

    var body: some View {
        NavigationStack {
            VStack(spacing: 14) {
                Text("Drag and pinch until the coin fills the circle. Turn it so the date reads upright.")
                    .font(.footnote).foregroundStyle(Theme.muted).frame(maxWidth: .infinity, alignment: .leading)

                GeometryReader { geo in
                    let v = geo.size.width
                    ZStack(alignment: .topLeading) {
                        Color.black
                        Image(uiImage: image)
                            .resizable()
                            .frame(width: W, height: H)
                            .rotationEffect(.degrees(rot))
                            .scaleEffect(s, anchor: .topLeading)
                            .offset(x: tx, y: ty)
                        Circle()
                            .strokeBorder(Theme.link.opacity(0.8), style: StrokeStyle(lineWidth: 2, dash: [6]))
                            .padding(v * 0.06)
                            .allowsHitTesting(false)
                    }
                    .frame(width: v, height: v)
                    .clipShape(RoundedRectangle(cornerRadius: 12))
                    .contentShape(Rectangle())
                    .gesture(dragGesture.simultaneously(with: pinchGesture))
                    .onAppear { side = v; reset() }
                    .onChange(of: geo.size.width) { _, newValue in rescale(to: newValue) }
                }
                .aspectRatio(1, contentMode: .fit)

                HStack {
                    Text("Zoom").font(.subheadline).foregroundStyle(Theme.muted).frame(width: 82, alignment: .leading)
                    Slider(value: Binding(get: { Double(s / cover) }, set: { zoom(to: cover * CGFloat($0)) }), in: 1...8)
                }
                HStack {
                    Text("Straighten").font(.subheadline).foregroundStyle(Theme.muted).frame(width: 82, alignment: .leading)
                    Slider(value: Binding(get: { rot - (rot / 90).rounded() * 90 },
                                          set: { setRotation((rot / 90).rounded() * 90 + $0) }), in: -45...45)
                }
                HStack(spacing: 12) {
                    Button { setRotation(rot - 90) } label: { Label("Turn left", systemImage: "rotate.left") }
                        .buttonStyle(SecondaryButtonStyle())
                    Button { setRotation(rot + 90) } label: { Label("Turn right", systemImage: "rotate.right") }
                        .buttonStyle(SecondaryButtonStyle())
                }
                Spacer(minLength: 0)
                Button("Use photo") { onDone(export()) }.buttonStyle(PrimaryButtonStyle())
            }
            .padding(18)
            .background(ScreenBackground())
            .navigationTitle("Frame the coin")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar { ToolbarItem(placement: .cancellationAction) { Button("Cancel") { onDone(nil) } } }
        }
    }

    // MARK: geometry

    private var turn: (c: CGFloat, sn: CGFloat) {
        let r = rot * .pi / 180
        return (abs(CGFloat(cos(r))), abs(CGFloat(sin(r))))
    }

    /// Smallest scale at which the turned photo still covers the square.
    private var cover: CGFloat {
        guard side > 0, W > 0, H > 0 else { return 1 }
        return side * (turn.c + turn.sn) / min(W, H)
    }

    private func reset() {
        s = cover
        tx = side / 2 - W / 2 * s
        ty = side / 2 - H / 2 * s
    }

    /// Keep the scale in range and the turned photo over the whole square.
    private func clamp() {
        s = max(cover, min(cover * 8, s))
        let bw = (W * turn.c + H * turn.sn) / 2 * s
        let bh = (W * turn.sn + H * turn.c) / 2 * s
        let cx = tx + W / 2 * s, cy = ty + H / 2 * s
        let ncx = min(bw, max(side - bw, cx)), ncy = min(bh, max(side - bh, cy))
        tx += ncx - cx
        ty += ncy - cy
    }

    private func zoom(to newS: CGFloat, around p: CGPoint? = nil) {
        let point = p ?? CGPoint(x: side / 2, y: side / 2)
        let qx = (point.x - tx) / s, qy = (point.y - ty) / s
        s = newS
        tx = point.x - qx * s
        ty = point.y - qy * s
        clamp()
    }

    private func setRotation(_ degrees: Double) {
        let midX = (side / 2 - tx) / s, midY = (side / 2 - ty) / s
        rot = degrees
        s = max(s, cover)
        tx = side / 2 - midX * s
        ty = side / 2 - midY * s
        clamp()
    }

    private func rescale(to newSide: CGFloat) {
        guard side > 0, newSide > 0 else { side = newSide; return }
        let k = newSide / side
        side = newSide
        s *= k; tx *= k; ty *= k
        clamp()
    }

    private var dragGesture: some Gesture {
        DragGesture(minimumDistance: 0)
            .onChanged { value in
                let start = dragStart ?? CGPoint(x: tx, y: ty)
                if dragStart == nil { dragStart = start }
                tx = start.x + value.translation.width
                ty = start.y + value.translation.height
                clamp()
            }
            .onEnded { _ in dragStart = nil }
    }

    private var pinchGesture: some Gesture {
        MagnifyGesture()
            .onChanged { value in
                let start = pinchStart ?? s
                if pinchStart == nil { pinchStart = start }
                zoom(to: start * value.magnification)
            }
            .onEnded { _ in pinchStart = nil }
    }

    // MARK: export

    /// Draws exactly what the square shows, using the full-resolution photo.
    private func export() -> UIImage? {
        guard side > 0 else { return nil }
        let pixelsPerPoint = image.scale
        let out = max(200, min(Self.maxOutput, (side / s * pixelsPerPoint).rounded()))
        let format = UIGraphicsImageRendererFormat()
        format.scale = 1
        format.opaque = true
        let renderer = UIGraphicsImageRenderer(size: CGSize(width: out, height: out), format: format)
        return renderer.image { ctx in
            let g = ctx.cgContext
            UIColor.black.setFill()
            g.fill(CGRect(x: 0, y: 0, width: out, height: out))
            g.interpolationQuality = .high
            g.scaleBy(x: out / side, y: out / side)
            g.translateBy(x: tx, y: ty)
            g.scaleBy(x: s, y: s)
            g.translateBy(x: W / 2, y: H / 2)
            g.rotate(by: CGFloat(rot * .pi / 180))
            g.translateBy(x: -W / 2, y: -H / 2)
            image.draw(in: CGRect(x: 0, y: 0, width: W, height: H))
        }
    }
}
