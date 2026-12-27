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
  public struct Failure: Error { public let status: OSStatus }

  private let service: String
  public init(service: String) { self.service = service }

  private var all: [CFString: Any] {
    [kSecClass: kSecClassGenericPassword, kSecAttrService: service, kSecAttrSynchronizable: false]
  }

  private func check(_ status: OSStatus) throws {
    guard status == errSecSuccess || status == errSecItemNotFound else { throw Failure(status: status) }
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
    try remove(name)
    try check(SecItemAdd(all.merging([kSecAttrAccount: name, kSecValueData: data, kSecAttrAccessible: kSecAttrAccessibleWhenUnlockedThisDeviceOnly]) { $1 } as CFDictionary, nil))
  }

  public func remove(_ name: String) throws {
    try check(SecItemDelete(all.merging([kSecAttrAccount: name]) { $1 } as CFDictionary))
  }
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
