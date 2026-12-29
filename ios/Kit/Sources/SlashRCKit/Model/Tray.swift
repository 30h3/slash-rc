import Foundation
import UniformTypeIdentifiers

/// Where files lie that somebody has opened from a conversation, so that the system's own screens can show them and pass them on. They stay until the
/// conversation is closed, because one can take minutes to come through Cloud, and then go.
public final class Tray: Sendable {
  static let most = 110 << 20 // bytes of one
  private static let all = FileManager.default.temporaryDirectory.appending(path: "slash-rc-shown", directoryHint: .isDirectory)
  private let folder = all.appending(path: UUID().uuidString, directoryHint: .isDirectory)

  public init() {}
  deinit { try? FileManager.default.removeItem(at: folder) }

  /// What is left of an app that was ended in the middle of it.
  public static func empty() { try? FileManager.default.removeItem(at: all) }

  /// A new file of that name, in a folder of its own, and its end to write at. Nobody can read it while the phone is locked, but for whoever has it open
  /// by then.
  func open(_ name: String, type: String) throws -> (file: URL, end: FileHandle) {
    let one = folder.appending(path: UUID().uuidString, directoryHint: .isDirectory), file = one.appending(path: Self.name(name, type)), path = file.path(percentEncoded: false)
    guard (try? FileManager.default.createDirectory(at: one, withIntermediateDirectories: true)) != nil,
      FileManager.default.createFile(atPath: path, contents: nil, attributes: [.protectionKey: FileProtectionType.completeUnlessOpen]), let end = FileHandle(forWritingAtPath: path)
    else { throw Self.full }
    return (file, end)
  }

  func keep(_ data: Data, as name: String, type: String) throws -> URL {
    let (file, end) = try open(name, type: type)
    defer { try? end.close() }
    try write(data, at: end)
    return file
  }

  func write(_ data: Data, at end: FileHandle) throws { do { try end.write(contentsOf: data) } catch { throw Self.full } }

  func clear(_ file: URL) { try? FileManager.default.removeItem(at: file.deletingLastPathComponent()) }

  private static let full = LinkError(message: "There is no room for it on this phone.")

  /// The system goes by the ending, so a file has one that fits what is in it. A name can't lead anywhere else.
  static func name(_ name: String, _ type: String) -> String {
    let plain = name.brief.map { "/\\:".contains($0) ? "-" : $0 }.drop { $0 == "." }, name = plain.isEmpty ? "File" : String(plain)
    let ending = UTType(filenameExtension: (name as NSString).pathExtension)
    guard let kind = UTType(mimeType: type), kind != .data, ending?.conforms(to: kind) != true, let right = kind.preferredFilenameExtension else { return name }
    return "\(name).\(right)"
  }
}
