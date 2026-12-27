import CryptoKit
import Foundation
import Security

/// Where this phone keeps its keys: one entry for each computer it is paired with.
public protocol KeyStore: Sendable {
  func entries() throws -> [String: Data]
  func save(_ data: Data, as name: String) throws
  func remove(_ name: String) throws
}

/// The Keychain: on this device only, readable only while it is unlocked, never synchronised and in no backup that another
/// device could read.
public struct Keychain: KeyStore {
  public enum Failure: Error { case status(OSStatus) }

  private let service: String
  public init(service: String) { self.service = service }

  private var all: [CFString: Any] {
    [kSecClass: kSecClassGenericPassword, kSecAttrService: service, kSecAttrSynchronizable: false]
  }

  private func check(_ status: OSStatus) throws {
    guard status == errSecSuccess || status == errSecItemNotFound else { throw Failure.status(status) }
  }

  public func entries() throws -> [String: Data] {
    // A Mac's older keychains give the data of one entry at a time only, so the names come first.
    var found: CFTypeRef?
    try check(SecItemCopyMatching(all.merging([kSecMatchLimit: kSecMatchLimitAll, kSecReturnAttributes: true]) { $1 } as CFDictionary, &found))
    var out: [String: Data] = [:]
    for name in (found as? [[CFString: Any]] ?? []).compactMap({ $0[kSecAttrAccount] as? String }) {
      var data: CFTypeRef?
      try check(SecItemCopyMatching(all.merging([kSecAttrAccount: name, kSecReturnData: true]) { $1 } as CFDictionary, &data))
      out[name] = data as? Data
    }
    return out
  }

  public func save(_ data: Data, as name: String) throws {
    let entry = all.merging([kSecAttrAccount: name]) { $1 }, status = SecItemUpdate(entry as CFDictionary, [kSecValueData: data] as CFDictionary)
    guard status == errSecItemNotFound else { return try check(status) }
    try check(SecItemAdd(entry.merging([kSecValueData: data, kSecAttrAccessible: kSecAttrAccessibleWhenUnlockedThisDeviceOnly]) { $1 } as CFDictionary, nil))
  }

  public func remove(_ name: String) throws {
    try check(SecItemDelete(all.merging([kSecAttrAccount: name]) { $1 } as CFDictionary))
  }
}

/// iOS leaves an app's entries in the Keychain when somebody deletes the app, who means those too. So they are sealed with a key in a
/// file that goes with the app. Without that file, whatever is there is from an earlier installation: nobody can read it, and it is removed.
public struct Sealed: KeyStore {
  private let store: any KeyStore
  private let file: URL
  public init(_ store: any KeyStore, with file: URL) { (self.store, self.file) = (store, file) }

  private func key() throws -> SymmetricKey {
    // While the phone is locked it is there, but can't be read.
    if FileManager.default.fileExists(atPath: file.path(percentEncoded: false)) { return SymmetricKey(data: try Data(contentsOf: file)) }
    for name in try store.entries().keys { try store.remove(name) }
    let key = SymmetricKey(size: .bits256)
    try key.withUnsafeBytes { Data($0) }.write(to: file, options: [.atomic, .completeFileProtection])
    return key
  }

  public func entries() throws -> [String: Data] {
    let key = try key()
    return try store.entries().compactMapValues { try? ChaChaPoly.open(ChaChaPoly.SealedBox(combined: $0), using: key) }
  }
  public func save(_ data: Data, as name: String) throws { try store.save(ChaChaPoly.seal(data, using: key()).combined, as: name) }
  public func remove(_ name: String) throws { try store.remove(name) }
}

/// For tests, and for a preview of the app: gone when it ends.
public final class MemoryKeys: KeyStore, @unchecked Sendable {
  private let lock = NSLock()
  private var kept: [String: Data]
  public init(_ kept: [String: Data] = [:]) { self.kept = kept }
  public func entries() -> [String: Data] { lock.withLock { kept } }
  public func save(_ data: Data, as name: String) { lock.withLock { kept[name] = data } }
  public func remove(_ name: String) { lock.withLock { kept[name] = nil } }
}
