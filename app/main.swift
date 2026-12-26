// PaperCheckのMacアプリ。同梱のサーバーを起動し、その画面をウィンドウに表示する。
import AppKit
import WebKit

// 画面で言語を切り替えると、ここも変わる（static/lang.js）
var japanese = Locale.preferredLanguages.first?.hasPrefix("ja") ?? false
func tr(_ ja: String, _ en: String) -> String { japanese ? ja : en }

final class AppDelegate: NSObject, NSApplicationDelegate, WKNavigationDelegate, WKUIDelegate, WKDownloadDelegate, WKScriptMessageHandler {
    private let server = Process()
    private let serverInput = Pipe() // アプリが落ちると閉じ、サーバーも終了する
    private var window: NSWindow!
    private var webView: WKWebView!
    private var themeObservation: NSKeyValueObservation?
    private var downloads: [ObjectIdentifier: (temporary: URL, destination: URL)] = [:]

    func applicationDidFinishLaunching(_ notification: Notification) {
        let configuration = WKWebViewConfiguration()
        configuration.userContentController.add(self, name: "language")
        webView = WKWebView(frame: .zero, configuration: configuration)
        webView.navigationDelegate = self
        webView.uiDelegate = self
        window = NSWindow(
            contentRect: NSRect(x: 0, y: 0, width: 1320, height: 880),
            styleMask: [.titled, .closable, .miniaturizable, .resizable],
            backing: .buffered, defer: false)
        window.title = "PaperCheck"
        window.titlebarAppearsTransparent = true
        // タイトルバーを、画面の配色（黒／白）に合わせる
        themeObservation = webView.observe(\.themeColor, options: [.initial, .new]) { [weak self] webView, _ in
            let color = webView.themeColor?.usingColorSpace(.sRGB) ?? NSColor(srgbRed: 0.067, green: 0.067, blue: 0.075, alpha: 1)
            self?.window.backgroundColor = color
            self?.window.appearance = NSAppearance(named: color.brightnessComponent < 0.5 ? .darkAqua : .aqua)
        }
        window.isReleasedWhenClosed = false
        window.contentMinSize = NSSize(width: 860, height: 500)
        window.contentView = webView
        window.center()
        window.setFrameAutosaveName("main")
        window.makeKeyAndOrderFront(nil)
        NSApp.activate(ignoringOtherApps: true)
        startServer()
    }

    func userContentController(_ controller: WKUserContentController, didReceive message: WKScriptMessage) {
        japanese = message.body as? String == "ja"
        NSApp.mainMenu = buildMenu()
    }

    private func startServer() {
        let candidates = ["/opt/homebrew/bin/python3", "/usr/local/bin/python3", "/Library/Developer/CommandLineTools/usr/bin/python3", "/Applications/Xcode.app/Contents/Developer/usr/bin/python3"]
        guard let python = candidates.first(where: FileManager.default.isExecutableFile(atPath:)) else {
            return fail(tr("Python 3が見つかりません", "Python 3 was not found"), tr("ターミナルで xcode-select --install を実行してから、開き直してください。", "Run xcode-select --install in Terminal, then open PaperCheck again."))
        }
        let script = Bundle.main.resourceURL!.appendingPathComponent("papercheck.py").path
        let output = Pipe()
        server.executableURL = URL(fileURLWithPath: python)
        // -B: 署名済みのアプリの中にキャッシュを書き込ませない
        server.arguments = ["-B", script, "--port", "0", "--child"]
        server.environment = ProcessInfo.processInfo.environment.merging(["PYTHONIOENCODING": "utf-8"]) { $1 }
        server.standardInput = serverInput
        server.standardOutput = output
        do { try server.run() } catch {
            return fail(tr("起動できませんでした", "PaperCheck could not start"), error.localizedDescription)
        }
        DispatchQueue.global().async {
            let text = String(decoding: output.fileHandleForReading.availableData, as: UTF8.self)
            let address = text.range(of: #"http://127\.0\.0\.1:\d+/"#, options: .regularExpression).map { String(text[$0]) }
            DispatchQueue.main.async {
                guard let address, let url = URL(string: address) else {
                    return self.fail(tr("起動できませんでした", "PaperCheck could not start"), tr("サーバーが応答しません。", "The server is not responding."))
                }
                self.webView.load(URLRequest(url: url))
            }
        }
    }

    private func fail(_ message: String, _ detail: String) {
        let alert = NSAlert()
        alert.messageText = message
        alert.informativeText = detail
        alert.runModal()
        exit(1)
    }

    // 終了前に、書きかけのコメントを保存する
    func applicationShouldTerminate(_ sender: NSApplication) -> NSApplication.TerminateReply {
        webView.callAsyncJavaScript(
            "return window.flushReview ? await window.flushReview() : true", in: nil, in: .page
        ) { result in
            var saved = true
            if case .success(let value) = result { saved = value as? Bool ?? true }
            if !saved {
                let alert = NSAlert()
                alert.messageText = tr("保存できていない変更があります", "Some changes have not been saved")
                alert.addButton(withTitle: tr("戻る", "Go Back"))
                alert.addButton(withTitle: tr("破棄して終了", "Discard and Quit"))
                saved = alert.runModal() == .alertSecondButtonReturn
                if !saved { self.window.makeKeyAndOrderFront(nil) }
            }
            sender.reply(toApplicationShouldTerminate: saved)
        }
        return .terminateLater
    }

    func applicationWillTerminate(_ notification: Notification) {
        if server.isRunning { server.terminate() }
    }

    func applicationShouldTerminateAfterLastWindowClosed(_ sender: NSApplication) -> Bool { true }

    // PDFの選択画面
    func webView(_ webView: WKWebView, runOpenPanelWith parameters: WKOpenPanelParameters, initiatedByFrame frame: WKFrameInfo, completionHandler: @escaping ([URL]?) -> Void) {
        let panel = NSOpenPanel()
        panel.allowedContentTypes = [.pdf]
        panel.beginSheetModal(for: window) { completionHandler($0 == .OK ? panel.urls : nil) }
    }

    // コメント付きPDFの保存。一時ファイルに受け取ってから、選ばれた場所へ置く
    func webView(_ webView: WKWebView, decidePolicyFor action: WKNavigationAction, decisionHandler: @escaping (WKNavigationActionPolicy) -> Void) {
        decisionHandler(action.shouldPerformDownload ? .download : .allow)
    }

    func webView(_ webView: WKWebView, navigationAction: WKNavigationAction, didBecome download: WKDownload) {
        download.delegate = self
    }

    func download(_ download: WKDownload, decideDestinationUsing response: URLResponse, suggestedFilename: String, completionHandler: @escaping (URL?) -> Void) {
        let panel = NSSavePanel()
        panel.allowedContentTypes = [.pdf]
        panel.nameFieldStringValue = suggestedFilename
        panel.beginSheetModal(for: window) { result in
            guard result == .OK, let destination = panel.url else { return completionHandler(nil) }
            let temporary = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString + ".pdf")
            self.downloads[ObjectIdentifier(download)] = (temporary, destination)
            completionHandler(temporary)
        }
    }

    func downloadDidFinish(_ download: WKDownload) {
        guard let (temporary, destination) = downloads.removeValue(forKey: ObjectIdentifier(download)) else { return }
        do {
            try Data(contentsOf: temporary).write(to: destination, options: .atomic)
        } catch { saveFailed(error) }
        try? FileManager.default.removeItem(at: temporary)
    }

    func download(_ download: WKDownload, didFailWithError error: Error, resumeData: Data?) {
        // 保存先の選択をやめたときは、何も知らせない
        guard let (temporary, _) = downloads.removeValue(forKey: ObjectIdentifier(download)) else { return }
        try? FileManager.default.removeItem(at: temporary)
        saveFailed(error)
    }

    private func saveFailed(_ error: Error) {
        let alert = NSAlert()
        alert.messageText = tr("PDFを保存できませんでした", "The PDF could not be saved")
        alert.informativeText = error.localizedDescription
        alert.beginSheetModal(for: window)
    }

    // 論文中の外部リンクは、普段のブラウザで開く
    func webView(_ webView: WKWebView, createWebViewWith configuration: WKWebViewConfiguration, for action: WKNavigationAction, windowFeatures: WKWindowFeatures) -> WKWebView? {
        if let url = action.request.url, ["http", "https", "mailto"].contains(url.scheme) { NSWorkspace.shared.open(url) }
        return nil
    }
}

func buildMenu() -> NSMenu {
    let menu = NSMenu()
    func add(_ title: String, _ items: [(String, Selector, String)]) {
        let submenu = NSMenu(title: title)
        for (name, action, key) in items { submenu.addItem(withTitle: name, action: action, keyEquivalent: key) }
        menu.addItem(withTitle: title, action: nil, keyEquivalent: "").submenu = submenu
    }
    add("PaperCheck", [
        (tr("PaperCheckを隠す", "Hide PaperCheck"), #selector(NSApplication.hide(_:)), "h"),
        (tr("PaperCheckを終了", "Quit PaperCheck"), #selector(NSApplication.terminate(_:)), "q"),
    ])
    add(tr("編集", "Edit"), [
        (tr("取り消す", "Undo"), Selector(("undo:")), "z"), (tr("やり直す", "Redo"), Selector(("redo:")), "Z"),
        (tr("カット", "Cut"), #selector(NSText.cut(_:)), "x"), (tr("コピー", "Copy"), #selector(NSText.copy(_:)), "c"),
        (tr("ペースト", "Paste"), #selector(NSText.paste(_:)), "v"), (tr("すべてを選択", "Select All"), #selector(NSText.selectAll(_:)), "a"),
    ])
    add(tr("ウインドウ", "Window"), [
        (tr("しまう", "Minimize"), #selector(NSWindow.performMiniaturize(_:)), "m"), (tr("閉じる", "Close"), #selector(NSWindow.performClose(_:)), "w"),
    ])
    return menu
}

let app = NSApplication.shared
let delegate = AppDelegate()
app.delegate = delegate
app.setActivationPolicy(.regular)
app.mainMenu = buildMenu()
app.run()
