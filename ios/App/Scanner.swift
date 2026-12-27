import AVFoundation
import SlashRCKit
import SwiftUI

/// The camera, until it sees a pairing code.
struct ScanScreen: View {
  let onCode: (String) -> Void
  let onClose: () -> Void
  @State private var access: Access?
  @State private var isOther = false // it sees a code, but none of ours

  private enum Access { case given, refused, missing }

  var body: some View {
    VStack(spacing: 0) {
      HStack {
        Text("Scan the code").style(Theme.name, bold: true).foregroundStyle(Theme.ink).accessibilityAddTraits(.isHeader)
        Spacer()
        SignButton("xmark", "Close", action: onClose)
      }
      .padding(.leading, Theme.side)
      .padding(.trailing, 4)
      .bar()
      ZStack {
        Theme.computer
        switch access {
        case .given:
          Camera { text in if Phone.isCode(text) { onCode(text) } else { isOther = true } }
            .accessibilityElement()
            .accessibilityLabel("Camera")
        case .refused:
          VStack(spacing: 16) {
            Text("slash-rc may not use the camera. Allow it in Settings, or paste the pairing link instead.").multilineTextAlignment(.center)
            Button("Open Settings", action: openSettings).buttonStyle(.panel(.main)).environment(\.colorScheme, .dark)
          }
          .padding(24)
        case .missing: Text("There is no camera here. Paste the pairing link instead.").multilineTextAlignment(.center).padding(24)
        case nil: EmptyView()
        }
      }
      .style(Theme.body)
      .foregroundStyle(Theme.onComputer)
      Text(isOther ? "That is a code of something else. Point the camera at the one from slash-rc." : "Point the camera at the QR code on your computer.")
        .style(Theme.body)
        .foregroundStyle(Theme.ink)
        .frame(maxWidth: .infinity, alignment: .leading)
        .padding(Theme.side)
    }
    .background(Theme.paper)
    .task {
      if AVCaptureDevice.default(for: .video) == nil { access = .missing } else { access = await AVCaptureDevice.requestAccess(for: .video) ? .given : .refused }
    }
  }
}

private struct Camera: UIViewRepresentable {
  let onText: (String) -> Void

  func makeUIView(context: Context) -> Eye { Eye(onText) }
  func updateUIView(_ eye: Eye, context: Context) {}
  static func dismantleUIView(_ eye: Eye, coordinator: ()) { eye.close() }

  final class Eye: UIView, AVCaptureMetadataOutputObjectsDelegate {
    private let onText: (String) -> Void
    private nonisolated(unsafe) let session = AVCaptureSession() // it is told to start and to stop on a thread that may wait for it
    private let work = DispatchQueue(label: "ai.slash-rc.camera")
    private var level: AVCaptureDevice.RotationCoordinator?

    override class var layerClass: AnyClass { AVCaptureVideoPreviewLayer.self }
    private var preview: AVCaptureVideoPreviewLayer { layer as! AVCaptureVideoPreviewLayer }

    init(_ onText: @escaping (String) -> Void) {
      self.onText = onText
      super.init(frame: .zero)
      guard let device = AVCaptureDevice.default(for: .video), let input = try? AVCaptureDeviceInput(device: device), session.canAddInput(input) else { return }
      let output = AVCaptureMetadataOutput()
      session.addInput(input)
      session.addOutput(output)
      output.setMetadataObjectsDelegate(self, queue: .main)
      output.metadataObjectTypes = [.qr]
      preview.session = session
      preview.videoGravity = .resizeAspectFill
      level = AVCaptureDevice.RotationCoordinator(device: device, previewLayer: preview)
      work.async { self.session.startRunning() }
    }

    required init?(coder: NSCoder) { nil }

    func close() { work.async { self.session.stopRunning() } }

    override func layoutSubviews() {
      super.layoutSubviews()
      if let angle = level?.videoRotationAngleForHorizonLevelPreview, preview.connection?.isVideoRotationAngleSupported(angle) == true { preview.connection?.videoRotationAngle = angle }
    }

    nonisolated func metadataOutput(_ output: AVCaptureMetadataOutput, didOutput objects: [AVMetadataObject], from connection: AVCaptureConnection) {
      let text = (objects.first as? AVMetadataMachineReadableCodeObject)?.stringValue
      MainActor.assumeIsolated { if let text { onText(text) } }
    }
  }
}
