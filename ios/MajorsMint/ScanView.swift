import PhotosUI
import SwiftUI
import UIKit

struct ScanView: View {
    @Environment(SessionStore.self) private var session
    @Environment(HistoryStore.self) private var history

    enum Side: String, Identifiable { case front = "Front", back = "Back"; var id: String { rawValue } }

    @State private var front: UIImage?
    @State private var back: UIImage?
    @State private var frontSource: UIImage?
    @State private var backSource: UIImage?
    @State private var cropping: CropRequest?
    @State private var cameraSide: Side?
    @State private var analyzing = false
    @State private var errorText: String?
    @State private var result: HistoryEntry?

    struct CropRequest: Identifiable { let side: Side; let image: UIImage; var id: String { side.rawValue } }

    var body: some View {
        NavigationStack {
            ScrollView {
                VStack(alignment: .leading, spacing: 16) {
                    Text("Add one photo of the front and one of the back.").foregroundStyle(Theme.muted)
                    planLine
                    slot(.front, image: front)
                    slot(.back, image: back)
                    tips
                    Button {
                        Task { await analyze() }
                    } label: { Text("Identify coin") }
                    .buttonStyle(PrimaryButtonStyle())
                    .disabled(front == nil || back == nil || analyzing || session.plan?.left == 0)
                    if let errorText {
                        Label(errorText, systemImage: "exclamationmark.triangle")
                            .font(.subheadline).foregroundStyle(Theme.bad)
                            .padding(14).frame(maxWidth: .infinity, alignment: .leading)
                            .background(Color(hex: 0x1D0D08), in: RoundedRectangle(cornerRadius: 12))
                    }
                }
                .padding(18)
            }
            .background(ScreenBackground())
            .navigationTitle("Scan a coin")
            .navigationDestination(item: $result) { entry in ResultView(entry: entry, justScanned: true) }
            .refreshable { await session.refresh() }
        }
        .overlay { if analyzing { AnalyzingOverlay(front: front, back: back) } }
        .fullScreenCover(item: $cropping) { req in
            CropView(image: req.image) { cropped in
                if let cropped { set(req.side, cropped: cropped, source: req.image) }
                cropping = nil
            }
        }
        .fullScreenCover(item: $cameraSide) { side in
            CameraPicker { image in
                cameraSide = nil
                if let image { DispatchQueue.main.asyncAfter(deadline: .now() + 0.4) { cropping = CropRequest(side: side, image: image) } }
            }
            .ignoresSafeArea()
        }
    }

    // MARK: pieces

    @ViewBuilder private var planLine: some View {
        if let plan = session.plan {
            HStack(alignment: .firstTextBaseline, spacing: 8) {
                Chip(text: "\(plan.name) plan")
                if plan.left > 0 {
                    Text("\(plan.left) of \(plan.limit) scans left in the last 24 hours.").font(.subheadline)
                } else {
                    Text(outOfScansText(plan)).font(.subheadline).foregroundStyle(Theme.warn)
                }
            }
        }
    }

    private func outOfScansText(_ plan: Plan) -> String {
        var text = "You've used all \(plan.limit) scans for the last 24 hours."
        if let next = parseServerDate(plan.nextScanAt) {
            text += " Your next scan opens \(next.formatted(date: .abbreviated, time: .shortened))."
        }
        if plan.tier != "premium" { text += " Premium accounts get 50 scans per 24 hours; ask the site owner." }
        return text
    }

    private func slot(_ side: Side, image: UIImage?) -> some View {
        VStack(alignment: .leading, spacing: 12) {
            HStack {
                Text(side.rawValue).font(.headline)
                Spacer()
                Text(side == .front ? "Obverse, the “heads” side" : "Reverse, the “tails” side")
                    .font(.caption).foregroundStyle(Theme.muted)
            }
            if let image {
                HStack(spacing: 14) {
                    Image(uiImage: image).resizable().scaledToFit()
                        .frame(width: 120, height: 120).clipShape(RoundedRectangle(cornerRadius: 10))
                    VStack(alignment: .leading, spacing: 8) {
                        Label("\(side.rawValue) photo added", systemImage: "checkmark.circle").foregroundStyle(Theme.link)
                        Button("Adjust crop") {
                            if let src = side == .front ? frontSource : backSource { cropping = CropRequest(side: side, image: src) }
                        }
                        Button("Remove", role: .destructive) { set(side, cropped: nil, source: nil) }
                    }
                    .font(.subheadline)
                }
            } else {
                HStack(spacing: 10) {
                    PhotoButton(side: side) { picked in cropping = CropRequest(side: side, image: picked) }
                    Button { cameraSide = side } label: { Label("Use camera", systemImage: "camera") }
                        .buttonStyle(SecondaryButtonStyle())
                        .disabled(!UIImagePickerController.isSourceTypeAvailable(.camera))
                }
            }
        }
        .panel()
    }

    private var tips: some View {
        VStack(alignment: .leading, spacing: 10) {
            tip("square.3.layers.3d.down.right", "Flat surface", "Lay the coin on a plain table or cloth.")
            tip("sun.max", "Good light", "Soft, even light. Avoid glare and shadows. No flash.")
            tip("viewfinder", "Fill the frame", "Get close so the date and mint mark are sharp.")
        }
        .panel()
    }

    private func tip(_ icon: String, _ title: String, _ text: String) -> some View {
        HStack(alignment: .top, spacing: 12) {
            Image(systemName: icon).foregroundStyle(Theme.accent).frame(width: 26)
            VStack(alignment: .leading, spacing: 2) {
                Text(title).font(.subheadline.weight(.semibold))
                Text(text).font(.footnote).foregroundStyle(Theme.muted)
            }
        }
    }

    private func set(_ side: Side, cropped: UIImage?, source: UIImage?) {
        errorText = nil
        if side == .front { front = cropped; frontSource = source } else { back = cropped; backSource = source }
    }

    // MARK: scanning

    struct Photo: Encodable { var mediaType = "image/jpeg"; var data: String }
    struct AnalyzeBody: Encodable { var front: Photo; var back: Photo }

    private func analyze() async {
        guard let front, let back,
              let f = front.jpegData(compressionQuality: 0.9), let b = back.jpegData(compressionQuality: 0.9) else { return }
        errorText = nil
        analyzing = true
        defer { analyzing = false }
        do {
            let response: AnalyzeResponse = try await APIClient.shared.post(
                "/api/analyze",
                AnalyzeBody(front: Photo(data: f.base64EncodedString()), back: Photo(data: b.base64EncodedString())))
            if let plan = response.plan { session.plan = plan }
            guard let analysis = response.analysis else { errorText = "Something went wrong reading the coin. Please try again."; return }
            let entry = HistoryEntry(analysis: analysis, thumbFront: thumbnail(front), thumbBack: thumbnail(back))
            history.add(entry)
            set(.front, cropped: nil, source: nil)
            set(.back, cropped: nil, source: nil)
            result = entry
        } catch APIClient.APIError.unauthorized {
            session.notice = "You were signed out after 1 hour without activity. Please sign in again."
            session.signedOutLocally()
        } catch APIClient.APIError.server(let code, let message, let body) {
            if let plan = body?.plan { session.plan = plan }
            errorText = Self.errorText(code: code, message: message, body: body)
        } catch {
            errorText = error.localizedDescription
        }
    }

    static func errorText(code: String, message: String?, body: APIErrorBody?) -> String {
        switch code {
        case "plan_limit_reached":
            var t = "You've used all \(body?.plan?.limit ?? 0) scans for the last 24 hours."
            if let next = parseServerDate(body?.plan?.nextScanAt) { t += " Your next scan opens \(next.formatted(date: .abbreviated, time: .shortened))." }
            return t
        case "daily_limit_reached": return "Today's limit for the whole site is used up. It resets at 7 pm Eastern (8 pm in summer)."
        case "photo_too_large", "photos_too_large": return "Those photos are too large. Try again."
        case "busy_try_again": return "The coin reader is busy. Please try again in a minute."
        case "declined": return "The coin reader declined to analyze these photos. Try different photos."
        case "incomplete_result": return "The answer came back incomplete. Please try again."
        default: return message ?? "Something went wrong reading the coin. Please try again."
        }
    }

    private func thumbnail(_ image: UIImage) -> Data? {
        let size = CGSize(width: 200, height: 200)
        let format = UIGraphicsImageRendererFormat()
        format.scale = 1
        return UIGraphicsImageRenderer(size: size, format: format).image { _ in
            image.draw(in: CGRect(origin: .zero, size: size))
        }.jpegData(compressionQuality: 0.7)
    }
}

/// "Choose photo" from the photo library (no permission prompt needed).
struct PhotoButton: View {
    let side: ScanView.Side
    var onPicked: (UIImage) -> Void
    @State private var item: PhotosPickerItem?

    var body: some View {
        PhotosPicker(selection: $item, matching: .images) {
            Label("Choose photo", systemImage: "photo")
        }
        .buttonStyle(PrimaryButtonStyle())
        .onChange(of: item) { _, newItem in
            guard let newItem else { return }
            Task {
                if let data = try? await newItem.loadTransferable(type: Data.self), let image = UIImage(data: data) {
                    onPicked(image.normalizedUp())
                }
                item = nil
            }
        }
    }
}

/// The camera, through UIKit's image picker.
struct CameraPicker: UIViewControllerRepresentable {
    var onDone: (UIImage?) -> Void

    func makeUIViewController(context: Context) -> UIImagePickerController {
        let picker = UIImagePickerController()
        picker.sourceType = .camera
        picker.delegate = context.coordinator
        return picker
    }

    func updateUIViewController(_ controller: UIImagePickerController, context: Context) {}
    func makeCoordinator() -> Coordinator { Coordinator(onDone: onDone) }

    final class Coordinator: NSObject, UIImagePickerControllerDelegate, UINavigationControllerDelegate {
        let onDone: (UIImage?) -> Void
        init(onDone: @escaping (UIImage?) -> Void) { self.onDone = onDone }
        func imagePickerController(_ picker: UIImagePickerController, didFinishPickingMediaWithInfo info: [UIImagePickerController.InfoKey: Any]) {
            onDone((info[.originalImage] as? UIImage)?.normalizedUp())
        }
        func imagePickerControllerDidCancel(_ picker: UIImagePickerController) { onDone(nil) }
    }
}

struct AnalyzingOverlay: View {
    var front: UIImage?
    var back: UIImage?
    var body: some View {
        ZStack {
            Color.black.opacity(0.75).ignoresSafeArea()
            VStack(spacing: 18) {
                Text("Reading your coin").font(.title2.bold())
                HStack(spacing: 14) {
                    ForEach([front, back].compactMap { $0 }, id: \.self) { img in
                        Image(uiImage: img).resizable().scaledToFit().frame(width: 96, height: 96)
                            .clipShape(RoundedRectangle(cornerRadius: 10))
                    }
                }
                ProgressView().tint(Theme.accent).scaleEffect(1.4)
                Text("This usually takes about 15 seconds.").foregroundStyle(Theme.muted)
                Text("Photos are sent only to read the coin. They are not stored.").font(.footnote).foregroundStyle(Theme.muted)
            }
            .padding(24).panel().padding(24)
        }
    }
}

extension UIImage {
    /// Redraws the photo so "up" is up, and caps it at 4096 px on the long edge to keep memory in check.
    func normalizedUp(maxEdge: CGFloat = 4096) -> UIImage {
        let pixelW = size.width * scale, pixelH = size.height * scale
        let k = min(1, maxEdge / max(pixelW, pixelH))
        if imageOrientation == .up && k == 1 { return self }
        let target = CGSize(width: (pixelW * k).rounded(), height: (pixelH * k).rounded())
        let format = UIGraphicsImageRendererFormat()
        format.scale = 1
        return UIGraphicsImageRenderer(size: target, format: format).image { _ in draw(in: CGRect(origin: .zero, size: target)) }
    }
}
