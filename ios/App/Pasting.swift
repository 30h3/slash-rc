import SlashRCKit
import SwiftUI
import UniformTypeIdentifiers

extension View {
  /// A picture can be pasted where somebody writes, like words: after a long press, or from the keyboard, which offers one that was just copied.
  func pastesPictures(into conversation: Conversation) -> some View { modifier(Pasting(conversation: conversation)) }
}

/// SwiftUI's field takes only words. The view behind it is one of UIKit's: that says when somebody begins to write in it, and can take more. Should an iOS
/// have something else there, "+" still pastes.
private struct Pasting: ViewModifier {
  let conversation: Conversation
  @State private var taker = Taker()

  func body(content: Content) -> some View {
    content.onReceive(NotificationCenter.default.publisher(for: UITextView.textDidBeginEditingNotification)) { begun in
      taker.onPicture = { conversation.add([$0]) }
      guard let field = begun.object as? UITextView, field.pasteDelegate == nil else { return }
      let takes = UIPasteConfiguration(forAccepting: NSString.self)
      takes.addTypeIdentifiers(forAccepting: UIImage.self)
      (field.pasteConfiguration, field.pasteDelegate) = (takes, taker)
      Taker.teach(type(of: field))
    }
  }
}

private final class Taker: NSObject, UITextPasteDelegate {
  var onPicture: (@escaping @Sendable () async throws -> Data) -> Void = { _ in }

  func textPasteConfigurationSupporting(_ field: any UITextPasteConfigurationSupporting, transform item: any UITextPasteItem) {
    let copied = item.itemProvider
    // It may be words with a picture of them, as from a spreadsheet: then the words are meant.
    guard !copied.canLoadObject(ofClass: NSString.self), let type = copied.registeredContentTypes(conformingTo: .image).first else { return item.setDefaultResult() }
    item.setNoResult()
    let file = AsyncThrowingStream<Data, any Error> { got in
      _ = copied.loadDataRepresentation(for: type) { data, error in
        if let data { got.yield(data) }
        got.finish(throwing: error)
      }
    }
    onPicture {
      for try await data in file { return data }
      return Data()
    }
  }

  private static var isTaught = false

  /// Such a field says that it can't paste while only a picture is copied, whatever else it is told. Its menu leaves Paste out then, and what the keyboard
  /// offers does nothing. This makes it say yes. It asks only whether there is one: what was copied is read when somebody pastes it.
  static func teach(_ field: AnyClass) {
    let asked = #selector(UITextView.canPerformAction(_:withSender:)), paste = #selector(UITextView.paste(_:))
    guard !isTaught, let own = class_getInstanceMethod(field, asked) else { return }
    isTaught = true
    let its = unsafeBitCast(method_getImplementation(own), to: (@convention(c) (UITextView, Selector, Selector, Any?) -> Bool).self)
    let answer: @convention(block) (UITextView, Selector, Any?) -> Bool = { me, action, sender in its(me, asked, action, sender) || (action == paste && UIPasteboard.general.hasImages) }
    class_replaceMethod(field, asked, imp_implementationWithBlock(answer), method_getTypeEncoding(own))
  }
}
