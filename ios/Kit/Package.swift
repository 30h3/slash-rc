// swift-tools-version: 6.2
import PackageDescription

let package = Package(
  name: "SlashRCKit",
  platforms: [.iOS(.v18), .macOS(.v15)],
  products: [.library(name: "SlashRCKit", targets: ["SlashRCKit"])],
  targets: [
    // Web/ holds copies of the web app's own files, and `npm test` compares them: what a card says has one source.
    .target(name: "SlashRCKit", resources: ["plain.js", "words.js", "names.js", "guest.js", "encode.js", "markdown.js", "marked.js", "LICENSE-marked.txt"].map { .copy("Web/\($0)") }),
    .executableTarget(name: "rc-phone", dependencies: ["SlashRCKit"], swiftSettings: [.defaultIsolation(MainActor.self)]),
    .testTarget(name: "SlashRCKitTests", dependencies: ["SlashRCKit"]),
  ]
)
