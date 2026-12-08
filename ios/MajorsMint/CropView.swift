import SwiftUI
import UIKit
import Vision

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
    @State private var finding = CoinFinding()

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
                            .strokeBorder(linedUp ? Theme.good : Theme.link.opacity(0.8), style: StrokeStyle(lineWidth: 2, dash: [6]))
                            .animation(.easeInOut(duration: 0.2), value: linedUp)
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
        .task { finding = await CoinFinder.find(in: image) }
    }

    /// Green guide: the coin is centred in the dotted circle and fills it without spilling over the line, and its
    /// lettering reads upright. When no lettering could be read, position alone decides.
    /// The guide circle is inset 6% from each side of the square (the padding above).
    private var linedUp: Bool {
        guard let c = finding.circle, side > 0 else { return false }
        let a = rot * .pi / 180
        let px = c.x * W - W / 2, py = c.y * H - H / 2
        let sx = tx + s * (W / 2 + px * CGFloat(cos(a)) - py * CGFloat(sin(a)))
        let sy = ty + s * (H / 2 + px * CGFloat(sin(a)) + py * CGFloat(cos(a)))
        let guide = side * 0.44, r = c.r * W * s
        let placed = hypot(sx - side / 2, sy - side / 2) <= guide * 0.06 && r >= guide * 0.85 && r <= guide * 1.04
        guard placed, let turn = finding.uprightTurn else { return placed }
        let quarter = ((Int((rot / 90).rounded()) * 90) % 360 + 360) % 360
        return quarter == turn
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

// MARK: coin finder

/// What the crop screen knows about the coin in the photo: where its rim is (as fractions of the photo's width
/// and height, the radius as a fraction of the width), and the quarter turn, in degrees clockwise, that makes its
/// lettering read upright (nil when no lettering could be read).
struct CoinFinding {
    var circle: (x: CGFloat, y: CGFloat, r: CGFloat)?
    var uprightTurn: Int?
}

enum CoinFinder {
    /// Runs off the main thread: finds the rim on a small grayscale copy, then reads the lettering with Apple's
    /// text recognition (on the phone, no network).
    static func find(in image: UIImage) async -> CoinFinding {
        await Task.detached(priority: .userInitiated) { () -> CoinFinding in
            let size = image.size
            guard size.width > 0, size.height > 0 else { return CoinFinding() }
            let k = min(1, 1600 / max(size.width, size.height))
            let format = UIGraphicsImageRendererFormat()
            format.scale = 1
            let upright = UIGraphicsImageRenderer(size: CGSize(width: (size.width * k).rounded(), height: (size.height * k).rounded()), format: format)
                .image { _ in image.draw(in: CGRect(x: 0, y: 0, width: (size.width * k).rounded(), height: (size.height * k).rounded())) }
            guard let cg = upright.cgImage else { return CoinFinding() }
            return analyze(cg)
        }.value
    }

    static func analyze(_ cg: CGImage) -> CoinFinding {
        let circle = rim(in: cg)
        var lettering = cg
        if let c = circle { // read only the coin, with a little margin
            let w = CGFloat(cg.width), h = CGFloat(cg.height), r = c.r * w * 1.1
            let box = CGRect(x: c.x * w - r, y: c.y * h - r, width: 2 * r, height: 2 * r)
                .intersection(CGRect(x: 0, y: 0, width: w, height: h)).integral
            if let part = cg.cropping(to: box) { lettering = part }
        }
        return CoinFinding(circle: circle, uprightTurn: uprightTurn(lettering))
    }

    /// The quarter turn that makes the lettering read left to right. Vision reads sideways text by itself and
    /// reports each line's corners, so the direction from a line's bottom-left to bottom-right corner says how the
    /// coin is turned. Each line votes by how much it read (a year counts extra); the winner must clearly lead.
    static func uprightTurn(_ cg: CGImage) -> Int? {
        let request = VNRecognizeTextRequest()
        request.recognitionLevel = .accurate
        request.usesLanguageCorrection = false
        try? VNImageRequestHandler(cgImage: cg, orientation: .up).perform([request])
        let year = try? NSRegularExpression(pattern: "(17|18|19|20)\\d\\d")
        var votes: [Int: Float] = [0: 0, 90: 0, 180: 0, 270: 0]
        for observation in request.results ?? [] {
            guard let top = observation.topCandidates(1).first else { continue }
            let text = top.string
            var weight = top.confidence * Float(text.filter { $0.isLetter || $0.isNumber }.count)
            if let year, year.firstMatch(in: text, range: NSRange(text.startIndex..., in: text)) != nil { weight += 10 }
            // Vision's corners have y pointing up, so a line turned clockwise on screen points below the x axis;
            // turning the photo by that angle (mod 360) clockwise puts it back.
            let dx = observation.bottomRight.x - observation.bottomLeft.x, dy = observation.bottomRight.y - observation.bottomLeft.y
            let degrees = atan2(dy, dx) * 180 / .pi
            let turn = ((Int((degrees / 90).rounded()) * 90) % 360 + 360) % 360
            votes[turn, default: 0] += weight
        }
        let ranked = votes.sorted { $0.value > $1.value }
        guard ranked[0].value >= 4, ranked[0].value >= ranked[1].value * 1.5 else { return nil }
        return ranked[0].key
    }

    /// Finds the coin's rim on a grayscale copy at most 240 px across (a circle Hough transform on edge
    /// directions; the website runs the same steps in app.js).
    static func rim(in cg: CGImage) -> (x: CGFloat, y: CGFloat, r: CGFloat)? {
        let k = 240 / CGFloat(max(cg.width, cg.height))
        let w = max(16, Int((CGFloat(cg.width) * k).rounded())), h = max(16, Int((CGFloat(cg.height) * k).rounded()))
        var bytes = [UInt8](repeating: 0, count: w * h)
        let drawn = bytes.withUnsafeMutableBytes { buf -> Bool in
            guard let ctx = CGContext(data: buf.baseAddress, width: w, height: h, bitsPerComponent: 8, bytesPerRow: w,
                                      space: CGColorSpaceCreateDeviceGray(), bitmapInfo: CGImageAlphaInfo.none.rawValue) else { return false }
            ctx.interpolationQuality = .medium
            ctx.draw(cg, in: CGRect(x: 0, y: 0, width: w, height: h))
            return true
        }
        guard drawn else { return nil }
        return circle(in: bytes.map(Float.init), w: w, h: h)
    }

    static func circle(in gray: [Float], w: Int, h: Int) -> (x: CGFloat, y: CGFloat, r: CGFloat)? {
        let n = w * h
        // Light 3x3 blur, then Sobel edges.
        var b = [Float](repeating: 0, count: n)
        for y in 1..<(h - 1) { for x in 1..<(w - 1) {
            var t: Float = 0
            for j in -1...1 { for i in -1...1 { t += gray[(y + j) * w + x + i] } }
            b[y * w + x] = t / 9
        } }
        var gx = [Float](repeating: 0, count: n), gy = gx, mag = gx
        for y in 2..<(h - 2) { for x in 2..<(w - 2) {
            let p = y * w + x
            let sx = b[p - w + 1] + 2 * b[p + 1] + b[p + w + 1] - b[p - w - 1] - 2 * b[p - 1] - b[p + w - 1]
            let sy = b[p + w - 1] + 2 * b[p + w] + b[p + w + 1] - b[p - w - 1] - 2 * b[p - w] - b[p - w + 1]
            gx[p] = sx; gy[p] = sy; mag[p] = (sx * sx + sy * sy).squareRoot()
        } }
        // Keep the strongest 10% of edges.
        let sorted = mag.sorted()
        let thresh = max(sorted[Int(Float(n) * 0.9)], 1e-3)
        let edges = (0..<n).filter { mag[$0] >= thresh }
        guard edges.count >= 20 else { return nil }

        // Each edge point votes for centres along its gradient line, both directions.
        let minSide = min(w, h)
        let rMin = max(4, Int((Float(minSide) * 0.1).rounded())), rMax = Int((Float(minSide) * 0.55).rounded())
        var acc = [Float](repeating: 0, count: n)
        for p in edges {
            let x = Float(p % w), y = Float(p / w), nx = gx[p] / mag[p], ny = gy[p] / mag[p]
            for r in rMin...rMax { for sgn: Float in [1, -1] {
                let cx = Int((x + sgn * nx * Float(r)).rounded()), cy = Int((y + sgn * ny * Float(r)).rounded())
                if cx >= 0, cy >= 0, cx < w, cy < h { acc[cy * w + cx] += 1 }
            } }
        }
        var best: Float = -1, bx = 0, by = 0
        for y in 1..<(h - 1) { for x in 1..<(w - 1) {
            var t: Float = 0
            for j in -1...1 { for i in -1...1 { t += acc[(y + j) * w + x + i] } }
            if t > best { best = t; bx = x; by = y }
        } }

        // Radius: the share of each circle's circumference that has an edge pointing at the centre.
        var hist = [Float](repeating: 0, count: rMax + 2)
        for p in edges {
            let dx = Float(p % w - bx), dy = Float(p / w - by), d = (dx * dx + dy * dy).squareRoot()
            if d < Float(rMin - 1) || d > Float(rMax + 1) { continue }
            if abs((gx[p] * dx + gy[p] * dy) / (mag[p] * d)) < 0.8 { continue }
            hist[min(rMax + 1, Int(d.rounded()))] += 1
        }
        let support = { (r: Int) -> Float in (hist[r - 1] + hist[r] + hist[r + 1]) / (2 * .pi * Float(r)) }
        let top = (rMin...rMax).map(support).max() ?? 0
        guard top >= 0.35 else { return nil }
        // The rim is the outermost strong circle (designs inside the coin can make smaller ones).
        let radius = (rMin...rMax).last { support($0) >= top * 0.8 } ?? rMin
        return ((CGFloat(bx) + 0.5) / CGFloat(w), (CGFloat(by) + 0.5) / CGFloat(h), CGFloat(radius) / CGFloat(w))
    }
}
