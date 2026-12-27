// swift-tools-version: 6.2
import PackageDescription

let package = Package(
  name: "SlashRCKit",
  platforms: [.iOS(.v18), .macOS(.v15)],
  products: [.library(name: "SlashRCKit", targets: ["SlashRCKit"])],
  targets: [
    // Web/ holds links to the web app's own files: what a card says has one source.
    .target(name: "SlashRCKit", resources: [.copy("Web/plain.js"), .copy("Web/words.js")]),
    .executableTarget(name: "rc-phone", dependencies: ["SlashRCKit"], swiftSettings: [.defaultIsolation(MainActor.self)]),
    .testTarget(name: "SlashRCKitTests", dependencies: ["SlashRCKit"]),
  ]
)
