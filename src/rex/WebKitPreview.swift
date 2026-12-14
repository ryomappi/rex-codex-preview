import AppKit
import WebKit

struct Pane: Decodable {
  let label, session: String
  let rect, offsets: [CGFloat]
  let columns, rows, inset, cellWidth, cellHeight: CGFloat
}

final class InteractiveView: WKWebView {
  override func acceptsFirstMouse(for event: NSEvent?) -> Bool { true }

  override func performKeyEquivalent(with event: NSEvent) -> Bool {
    if event.modifierFlags.intersection(.deviceIndependentFlagsMask) == .command {
      switch event.charactersIgnoringModifiers {
      case "c":
        return tryToPerform(#selector(NSText.copy(_:)), with: self)
      case "a":
        selectAll(nil)
        return true
      default: break
      }
    }
    return super.performKeyEquivalent(with: event)
  }
}

final class PreviewPanel: NSPanel {
  override var canBecomeKey: Bool { true }
}

@MainActor
final class Overlay: NSObject, WKScriptMessageHandler, WKNavigationDelegate {
  private let panel = PreviewPanel(
    contentRect: .zero, styleMask: [.borderless, .nonactivatingPanel], backing: .buffered,
    defer: false)
  private let output = FileHandle(fileDescriptor: 3, closeOnDealloc: false)
  private var pane: Pane?
  private var target: Int?
  private var ready = false
  private var timer: Timer?
  private var zoom: CGFloat = 1
  private var needsOrder = true
  private var orderBelow: Int?

  override init() {
    super.init()
    panel.isFloatingPanel = false
    panel.level = .normal
    panel.hasShadow = false
    panel.hidesOnDeactivate = false
    panel.isReleasedWhenClosed = false
    panel.isMovable = false
    panel.collectionBehavior = [.fullScreenAuxiliary, .ignoresCycle]
    panel.animationBehavior = .none
  }

  func emit(_ value: Any) {
    guard var data = try? JSONSerialization.data(withJSONObject: value) else { return }
    data.append(10)
    try? output.write(contentsOf: data)
  }

  func userContentController(
    _ controller: WKUserContentController, didReceive message: WKScriptMessage
  ) {
    if ready && message.frameInfo.isMainFrame && message.body is [String: Any] {
      emit(message.body)
    }
  }

  func webView(
    _ webView: WKWebView, decidePolicyFor action: WKNavigationAction,
    decisionHandler: @escaping (WKNavigationActionPolicy) -> Void
  ) {
    decisionHandler(action.request.url?.scheme == "about" ? .allow : .cancel)
  }

  // RexWeb (https://github.com/acoyfellow/rexweb) informed the pane geometry below.
  // This notice applies only to RexWeb.
  // MIT License
  //
  // Copyright (c) 2026 Jordan Coeyman
  //
  // Permission is hereby granted, free of charge, to any person obtaining a copy
  // of this software and associated documentation files (the "Software"), to deal
  // in the Software without restriction, including without limitation the rights
  // to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
  // copies of the Software, and to permit persons to whom the Software is
  // furnished to do so, subject to the following conditions:
  //
  // The above copyright notice and this permission notice shall be included in all
  // copies or substantial portions of the Software.
  //
  // THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
  // IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
  // FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
  // AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
  // LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
  // OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
  // SOFTWARE.
  private func geometry(_ pane: Pane) -> (Int, NSRect, CGFloat)? {
    guard
      let windows = CGWindowListCopyWindowInfo(
        [.optionOnScreenOnly, .excludeDesktopElements], kCGNullWindowID) as? [[String: Any]],
      let primary = NSScreen.screens.first, pane.rect.count == 4, pane.offsets.count == 4
    else { return nil }
    let rex = windows.filter { w in
      w["kCGWindowOwnerName"] as? String == "Rex" && w["kCGWindowLayer"] as? Int == 0
    }
    let matches = rex.filter { w in
      guard let name = w["kCGWindowName"] as? String else { return false }
      return name == pane.label || name.hasSuffix(" - " + pane.label)
    }
    func preference(_ key: String) -> Any? {
      CFPreferencesCopyAppValue("Workspace.\(key)" as CFString, "com.superlogical.rex" as CFString)
    }
    let window: [String: Any]
    if matches.count == 1 {
      window = matches[0]
    } else if rex.count == 1,
      let data = preference("lastFocusedSession") as? Data,
      let focus = try? JSONSerialization.jsonObject(with: data) as? [String: Any],
      focus["sessionID"] as? String == pane.session
    {
      window = rex[0]
    } else {
      return nil
    }
    guard let id = window["kCGWindowNumber"] as? Int,
      let bounds = window["kCGWindowBounds"] as? NSDictionary,
      let cg = CGRect(dictionaryRepresentation: bounds)
    else { return nil }
    func index(_ number: Int) -> Int? {
      windows.firstIndex { $0["kCGWindowNumber"] as? Int == number }
    }
    guard let parent = index(id) else { return nil }
    let mine = index(panel.windowNumber)
    needsOrder = mine.map { $0 > parent } ?? true
    orderBelow = nil
    if let mine, mine < parent {
      // Reordering above Rex alone can leave the panel above a newly inserted dialog.
      orderBelow =
        windows[(mine + 1)..<parent].last {
          ($0["kCGWindowLayer"] as? Int) == 0
            && !(($0["kCGWindowOwnerName"] as? String)?.hasPrefix("WebKitPreview-") ?? false)
        }?["kCGWindowNumber"] as? Int
    }
    let frame = NSRect(
      x: cg.minX, y: primary.frame.maxY - cg.maxY, width: cg.width, height: cg.height)
    guard
      let screen = NSScreen.screens.first(where: {
        $0.frame.contains(NSPoint(x: frame.midX, y: frame.midY))
      })
    else { return nil }
    let compact = preference("paneDensity") as? String == "compact"
    let margin: CGFloat = compact ? 0 : 8
    let gap: CGFloat = compact ? 2 : 8
    let toolbar = preference("toolbarBehavior") as? String ?? "alwaysShow"
    let vertical = preference("tabStyle") as? String == "vertical"
    let top: CGFloat = vertical || toolbar != "alwaysShow" ? margin : (compact ? 41 : 46)
    let header: CGFloat =
      (preference("paneHeaderVisibility") as? String ?? "always") == "always"
      ? (compact ? 35 : 36) : 0
    var left = margin
    var right = margin
    if vertical && preference("sidebarCollapsed") as? Bool != true {
      guard let width = preference("sidebarWidth") as? CGFloat else { return nil }
      if preference("sidebarPosition") as? String == "right" { right = width } else { left = width }
    }
    let area = frame.width - left - right
    let height = frame.height - top - margin
    let r = pane.rect
    let d = pane.offsets
    let x1 = frame.minX + left + area * r[0] + gap * d[0]
    let x2 = frame.minX + left + area * (r[0] + r[2]) + gap * d[2]
    let y1 = frame.maxY - top - height * r[1] - header - gap * d[1]
    let y2 = frame.maxY - top - height * (r[1] + r[3]) - gap * d[3]
    let scale = screen.backingScaleFactor
    let cw = pane.cellWidth / scale
    let ch = pane.cellHeight / scale
    let width = cw * pane.columns
    let rowsHeight = ch * pane.rows
    let spareX = x2 - x1 - width
    let spareY = y1 - y2 - rowsHeight
    guard spareX >= 0, spareX < 28 + cw, spareY >= 2, spareY < 16 + ch,
      width > 40, rowsHeight > 4 * ch
    else { return nil }
    // Rex starts the grid two points below the header and pads the bottom.
    // Leave the pane border and both terminal control rows unobstructed.
    let leftEdge = ceil(x1 + 0.5)
    let inset = pane.inset * ch
    let body = NSRect(
      x: leftEdge, y: floor(y1 - 2 - rowsHeight + inset),
      width: floor(x2 - 0.5) - leftEdge, height: rowsHeight - 2 * inset)
    return (id, body, cw / 8)
  }

  func attach(_ pane: Pane?, view: WKWebView) -> Bool {
    hide(view)
    guard let pane, let (id, frame, scale) = geometry(pane) else { return false }
    self.pane = pane
    target = id
    zoom = scale
    panel.setFrame(frame, display: false)
    panel.contentView = view
    view.pageZoom = scale
    timer = Timer.scheduledTimer(withTimeInterval: 0.04, repeats: true) { [weak self] _ in
      MainActor.assumeIsolated { self?.update() }
    }
    return true
  }

  func show() {
    ready = true
    update()
  }

  private func update() {
    guard ready, let pane else { return }
    guard let (id, frame, scale) = geometry(pane), id == target, scale == zoom else {
      panel.orderOut(nil)
      ready = false
      emit(["type": "lost"])
      return
    }
    if panel.frame != frame { panel.setFrame(frame, display: true) }
    if let orderBelow {
      panel.order(.below, relativeTo: orderBelow)
    } else if needsOrder || !panel.isVisible {
      panel.order(.above, relativeTo: id)
    }
  }

  func hide(_ view: WKWebView) {
    ready = false
    timer?.invalidate()
    timer = nil
    target = nil
    pane = nil
    panel.orderOut(nil)
    panel.contentView = nil
    view.pageZoom = 1
  }

  var attached: Bool { pane != nil }
}

struct Request: Decodable {
  let attach, show: Bool?
  let pane: Pane?
  let html, library, script: String?
  let width, height, scale, x, y: CGFloat?
}

@MainActor
final class Preview {
  let view: WKWebView
  let overlay = Overlay()

  init() {
    let config = WKWebViewConfiguration()
    config.websiteDataStore = .nonPersistent()
    config.userContentController.add(overlay, name: "rex")
    view = InteractiveView(frame: .zero, configuration: config)
    view.navigationDelegate = overlay
  }

  private var snapshotScale: CGFloat?

  func handle(_ request: Request) async throws -> String {
    if request.attach == true {
      let ok = overlay.attach(request.pane, view: view)
      return "{\"result\":\(ok)}"
    }
    if request.show == true, let x = request.x, let y = request.y {
      _ = try await view.evaluateJavaScript("window.rexMove(\(x),\(y))")
      overlay.show()
      return "{}"
    }
    if let html = request.html {
      view.loadHTMLString(html, baseURL: nil)
      while view.isLoading { try await Task.sleep(nanoseconds: 2_000_000) }
      return "{}"
    }
    if let library = request.library {
      _ = try await view.evaluateJavaScript(library + "\n;void 0")
      return "{}"
    }
    guard let width = request.width, let height = request.height else {
      throw CocoaError(.coderInvalidValue)
    }
    if !overlay.attached { view.setFrameSize(NSSize(width: width, height: height)) }
    if let script = request.script {
      let value = try await view.callAsyncJavaScript(
        "return JSON.stringify({result: await (" + script + ")})",
        contentWorld: .page
      )
      guard let reply = value as? String else { throw CocoaError(.coderInvalidValue) }
      return reply
    }
    guard let x = request.x, let y = request.y, let scale = request.scale else {
      throw CocoaError(.coderInvalidValue)
    }
    _ = try await view.evaluateJavaScript(
      "document.querySelector('main').style.transform='translate(\(-x)px,\(-y)px)'")
    let options = WKSnapshotConfiguration()
    let backing =
      snapshotScale ?? view.convertToBacking(NSRect(x: 0, y: 0, width: 1, height: 1)).width
    options.snapshotWidth = NSNumber(value: Double(width * scale / backing))
    func snapshot() async throws -> NSBitmapImageRep {
      let image = try await view.takeSnapshot(configuration: options)
      guard let tiff = image.tiffRepresentation,
        let bitmap = NSBitmapImageRep(data: tiff)
      else { throw CocoaError(.fileWriteUnknown) }
      return bitmap
    }
    var bitmap = try await snapshot()
    // An offscreen view can have a different backing scale from WebKit's snapshot.
    let pixels = bitmap.pixelsWide
    if pixels > 0,
      abs(CGFloat(pixels) - width * scale) > 1
    {
      let actual = backing * CGFloat(pixels) / (width * scale)
      snapshotScale = actual
      options.snapshotWidth = NSNumber(value: Double(width * scale / actual))
      bitmap = try await snapshot()
    }
    return try autoreleasepool {
      guard let png = bitmap.representation(using: .png, properties: [:])
      else { throw CocoaError(.fileWriteUnknown) }
      return "{\"result\":\"" + png.base64EncodedString() + "\"}"
    }
  }
}

let app = NSApplication.shared
app.setActivationPolicy(.accessory)
Task { @MainActor in
  let preview = Preview()
  while let line = await Task.detached(operation: { readLine() }).value {
    do {
      let request = try JSONDecoder().decode(Request.self, from: Data(line.utf8))
      print(try await preview.handle(request))
    } catch {
      guard let data = try? JSONEncoder().encode(["error": error.localizedDescription]) else {
        exit(1)
      }
      print(String(decoding: data, as: UTF8.self))
    }
    fflush(stdout)
  }
  exit(0)
}
app.run()
