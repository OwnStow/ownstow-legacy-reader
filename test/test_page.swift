// The finished page in WebKit, opened from the disk as heirs do, with the sample packages: swift test_page.swift [FOLDER FOR PICTURES]
import AppKit
import WebKit

let here = URL(filePath: #filePath).deletingLastPathComponent(), samples = here.appending(path: "samples").standardizedFileURL
let vectors = try! JSONSerialization.jsonObject(with: Data(contentsOf: here.appending(path: "vectors.json"))) as! [String: Any]
let packages = vectors["packages"] as! [[String: Any]]
func sample(_ name: String, _ key: String) -> String { packages.first { $0["name"] as? String == name }![key] as! String }

@MainActor final class Test: NSObject, WKNavigationDelegate {
    let web: WKWebView, window: NSWindow
    var loaded: CheckedContinuation<Void, Never>?, checks = 0
    override init() {
        let configuration = WKWebViewConfiguration()
        configuration.websiteDataStore = .nonPersistent()
        web = WKWebView(frame: NSRect(x: 0, y: 0, width: 800, height: 1000), configuration: configuration)
        window = NSWindow(contentRect: web.frame, styleMask: [.borderless], backing: .buffered, defer: false)
        super.init()
        window.contentView = web
        web.navigationDelegate = self
    }
    func webView(_ webView: WKWebView, didFinish navigation: WKNavigation!) { loaded?.resume(); loaded = nil }

    func js(_ body: String, _ arguments: [String: Any] = [:]) async -> Any? {
        do { return try await web.callAsyncJavaScript(body, arguments: arguments, contentWorld: .page) } catch { fail("\(error)\n\(body)") }
    }
    func fail(_ what: String) -> Never { print("offline reader in WebKit: FAILED: \(what)"); exit(1) }
    func check(_ what: String, _ condition: String) async { if await js("return !!(\(condition))") as? Bool != true { fail("\(what): \(await js("return document.body.innerText.slice(0, 1500)") ?? "")") }; checks += 1 }
    func wait(_ what: String, _ condition: String, _ seconds: Int = 20) async {
        for _ in 0..<seconds * 10 { if await js("return !!(\(condition))") as? Bool == true { checks += 1; return }; try? await Task.sleep(for: .milliseconds(100)) }
        fail("\(what): \(await js("return document.body.innerText.slice(0, 1500)") ?? "")")
    }
    func picture(_ name: String) async {
        guard CommandLine.arguments.count > 1, let image = try? await web.takeSnapshot(configuration: nil), let data = image.tiffRepresentation, let map = NSBitmapImageRep(data: data) else { return }
        try? map.representation(using: .png, properties: [:])!.write(to: URL(filePath: CommandLine.arguments[1]).appending(path: "\(name).png"))
    }
    func load() async {
        await withCheckedContinuation { loaded = $0; web.loadFileURL(here.appending(path: "../legacy-reader.html"), allowingReadAccessTo: here.appending(path: "../legacy-reader.html")) }
        _ = await js("""
        window.gone = []; document.addEventListener("securitypolicyviolation", e => gone.push(e.effectiveDirective + " " + e.blockedURI));
        window.given = []; URL.createObjectURL = (old => blob => { const url = old.call(URL, blob); given.push({ blob, url }); return url })(URL.createObjectURL);
        HTMLAnchorElement.prototype.click = function () { given.at(-1).name = this.download };
        """)
    }
    /// As if somebody had chosen this folder.
    func choose(_ name: String, damage: String? = nil) async {
        let root = samples.appending(path: name)
        let files = FileManager.default.enumerator(at: root, includingPropertiesForKeys: nil)!.compactMap { $0 as? URL }.filter { !$0.hasDirectoryPath }.map { url -> [String] in
            var data = try! Data(contentsOf: url)
            if let damage, url.pathExtension == "vlt", url.lastPathComponent == damage { data[500] ^= 1 }
            return [String(url.path.dropFirst(root.path.count + 1)), data.base64EncodedString()]
        }
        _ = await js("""
        const all = new DataTransfer()
        for (const [path, data] of files) { const file = new File([Uint8Array.from(atob(data), c => c.charCodeAt(0))], path.split("/").at(-1)); Object.defineProperty(file, "webkitRelativePath", { value: path }); all.items.add(file) }
        // Files that were copied into an input lose their path, so the input is told which ones it has.
        const input = document.getElementById("folder"), list = [...all.files].map((file, n) => { Object.defineProperty(file, "webkitRelativePath", { value: files[n][0] }); return file })
        Object.defineProperty(input, "files", { value: list, configurable: true }); input.dispatchEvent(new Event("change"))
        """, ["files": files])
    }
    func words(_ text: String) async { _ = await js("const box = document.getElementById('words24'); box.value = text; box.dispatchEvent(new Event('input')); document.getElementById('open-words').requestSubmit()", ["text": text]) }
    let trouble = "!document.getElementById('trouble').hidden", inside = "!document.getElementById('inside').hidden", idle = "document.getElementById('working').hidden"

    func run() async {
        await load()
        await check("decrypting is allowed in a page from the disk", "location.protocol === 'file:' && isSecureContext && crypto.subtle && document.getElementById('trouble').hidden")
        // The strongest setting that the app chooses, compared with Python's Argon2id.
        await check("512 MiB for a passphrase", "await (async () => { await libsodium.ready; const key = await Legacy.sodiumArgon2id(libsodium)(new TextEncoder().encode('passphrase/v1\\0abc'), new Uint8Array(16).fill(7), 524288, 4); return Legacy.hex(key) === '8e2c47b2d5c7893da18e6619279774b7441ef992de0d7e59fd9ec93a6125666b' })()")
        await check("a note of three million letters", "Legacy.parseJSON(new TextEncoder().encode(JSON.stringify({ a: 'x'.repeat(3000000) }))).a.length === 3000000")
        // Nothing gets out, however it is tried.
        for attempt in ["await fetch('https://example.org/')", "await fetch('file:///etc/hosts')", "await new Promise((yes, no) => { const x = new Image(); x.onload = yes; x.onerror = no; x.src = 'https://example.org/x.png' })", "eval('1')", "new WebSocket('wss://example.org/'); throw 1"] {
            await check("blocked: \(attempt)", "await (async () => { try { \(attempt); return false } catch { return true } })()")
        }
        await wait("the browser's rule stopped each", "gone.length >= 4")
        _ = await js("gone.length = 0")
        await picture("reader-start")

        await choose("kit")
        await wait("the package is found", "document.getElementById('found').textContent.includes('version 7')")
        await check("only the words are asked for", "document.getElementById('open-all').hidden && document.getElementById('open-phrase').hidden")
        await words(Array(repeating: "abandon", count: 23).joined(separator: " ") + " art")
        await wait("other words", "\(trouble) && document.getElementById('trouble').textContent.includes('don’t open this package')")
        await words(sample("kit", "words").split(separator: " ").reversed().joined(separator: " "))
        await wait("a typing mistake", "document.getElementById('trouble').textContent.includes('mistyped')")
        await picture("reader-key")
        await words(sample("kit", "words").split(separator: " ").enumerated().map { "\($0 + 1). \($1)" }.joined(separator: ", "))
        await wait("it is open", inside)
        await check("the letter", "document.getElementById('letter-text').textContent.includes('I love you') && !\(trouble)")
        await check("the words are gone from the page", "document.getElementById('words24').value === ''")
        await check("all items", "document.querySelectorAll('#items li').length === 4 && document.getElementById('missing').hidden")
        await picture("reader-inside")
        _ = await js("[...document.querySelectorAll('#items button')].find(x => x.ariaLabel === 'Show Home codes').click()")
        await wait("a note is shown", "document.getElementById('show').open && document.querySelector('#show pre').textContent.includes('alarm code')")
        _ = await js("document.getElementById('show-close').click(); [...document.querySelectorAll('#items button')].find(x => x.ariaLabel === 'Save ../code.pdf').click()")
        await wait("one is saved under a harmless name", "\(idle) && given.at(-1)?.name === '_code.pdf' && given.at(-1).blob.size === 70000")
        _ = await js("window.showDirectoryPicker = undefined; document.getElementById('save-all').click()")
        await wait("everything is saved", "document.getElementById('saved').textContent.startsWith('4 of 4 items saved in one ZIP file')")
        let zip = Data(base64Encoded: await js("const bytes = new Uint8Array(await given.at(-1).blob.arrayBuffer()); let text = ''; for (const b of bytes) text += String.fromCharCode(b); return btoa(text)") as! String)!
        let place = FileManager.default.temporaryDirectory.appending(path: UUID().uuidString)
        try! FileManager.default.createDirectory(at: place, withIntermediateDirectories: true)
        try! zip.write(to: place.appending(path: "a.zip"))
        let unzip = Process()
        (unzip.executableURL, unzip.arguments, unzip.standardOutput) = (URL(filePath: "/usr/bin/ditto"), ["-x", "-k", place.appending(path: "a.zip").path, place.appending(path: "out").path], nil)
        try! unzip.run()
        unzip.waitUntilExit()
        let out = Set(FileManager.default.enumerator(atPath: place.appending(path: "out").path)!.compactMap { $0 as? String }.filter { $0.contains(".") && !$0.hasPrefix(".") }.map { $0.precomposedStringWithCanonicalMapping })
        guard unzip.terminationStatus == 0, out == ["Letter.txt", "Home codes.txt", "Family/Papers/Mum’s passport.jpg", "Family/Papers/Mum’s passport.mov", "file/Family/_code.pdf"],
              (try? Data(contentsOf: place.appending(path: "out/file/Family/_code.pdf"))) == Data(repeating: 0x78, count: 70_000) else { fail("the ZIP file: \(out)") }
        try? FileManager.default.removeItem(at: place)
        checks += 1

        // One damaged file: the others open, and it is named.
        await load()
        let damaged = try! FileManager.default.contentsOfDirectory(atPath: samples.appending(path: "kit/Ownstow Legacy/a751648e/items").path).sorted()[0]
        await choose("kit", damage: damaged)
        await wait("found again", "!document.getElementById('key').hidden && \(idle)")
        await words(sample("kit", "words"))
        await wait("it opens", inside)
        _ = await js("window.showDirectoryPicker = undefined; document.getElementById('save-all').click()")
        await wait("the others are saved", "document.getElementById('saved').textContent.startsWith('3 of 4 items') && document.querySelector('#saved li').textContent.startsWith('This item could not be recovered')")

        await load()
        await choose("passphrase")
        await wait("a passphrase can be typed", "!document.getElementById('open-phrase').hidden && \(idle)")
        for (text, wanted) in [("wrong", "document.getElementById('trouble').textContent.includes('passphrase doesn’t open')"), (sample("passphrase", "passphrase"), inside)] {
            _ = await js("document.getElementById('phrase').value = text; document.getElementById('open-phrase').requestSubmit()", ["text": text])
            await wait("passphrase \(text)", "\(wanted) && \(idle)", 120)
        }
        await check("no letter", "document.getElementById('letter').hidden && document.querySelectorAll('#items li').length === 1")

        await load()
        await choose("cloud")
        await wait("it needs no key", "!document.getElementById('open-all').hidden && \(idle)")
        _ = await js("document.getElementById('open-all').requestSubmit()")
        await wait("it opens", inside)
        await check("nothing else was stopped by the browser's rule", "gone.length === 0")
        print("offline reader in WebKit: \(checks) checks passed")
        exit(0)
    }
}

NSApplication.shared.setActivationPolicy(.prohibited)
let test = MainActor.assumeIsolated { Test() }
Task { @MainActor in await test.run() }
DispatchQueue.main.asyncAfter(deadline: .now() + 400) { print("offline reader in WebKit: FAILED: too slow"); exit(1) }
NSApplication.shared.run()
