import Foundation

/// The AI tool that a session runs in.
public struct Tool: Sendable, Equatable {
  public var id = "claude"
  public var app = "Claude Code" // its name
  public var who = "Claude" // what it is called in a sentence
  public var command = "/slash-rc" // what a person types there

  init() {}

  init(_ json: JSON) {
    id = json["id"].text ?? id
    app = json["app"].text ?? app
    who = json["who"].text ?? who
    command = json["command"].text ?? command
  }
}

/// One session that a computer shares, as its list shows it.
public struct Session: Identifiable, Sendable, Equatable {
  /// `computer`: it asks something that only counts at the computer. `offline`: the session can't be reached.
  public enum State: String, Sendable { case working, waiting, computer, idle, offline }

  public let id: String
  public let title: String
  public let folder: String
  public let tool: Tool
  public let state: State
  /// Whether it can take a message from a phone at all.
  public let listens: Bool
  public let lastActivity: Date
  let busy: Bool // whether there is something to stop

  init?(_ json: JSON) {
    guard let id = json["sid"].text else { return nil }
    self.id = id
    title = json["title"].text ?? id
    folder = json["cwd"].text ?? ""
    tool = Tool(json["harness"])
    listens = json["inbox"].bool != false
    lastActivity = Date(timeIntervalSince1970: (json["lastActivity"].number ?? 0) / 1000)
    let said = json["state"].text ?? ""
    busy = said != "idle"
    // Without a way in for messages there is no telling whether it is still there.
    let reachable = json["online"].bool == true || !listens || said == "waiting" || said == "computer"
    state = reachable ? State(rawValue: said) ?? .working : .offline
  }

  public var reachable: Bool { state != .offline }
}
