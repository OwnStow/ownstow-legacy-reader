// The finished page in Firefox, opened from the disk: node test_firefox.js [GECKODRIVER]
// geckodriver is Mozilla's own remote control: https://github.com/mozilla/geckodriver. It starts a Firefox with an empty profile, and ends it.
"use strict"
const { spawn } = require("node:child_process"), fs = require("node:fs"), os = require("node:os"), path = require("node:path"), zlib = require("node:zlib"), { pathToFileURL } = require("node:url")
const samples = path.join(__dirname, "samples"), packages = JSON.parse(fs.readFileSync(path.join(__dirname, "vectors.json"))).packages, sample = name => packages.find(x => x.name === name)
const place = fs.mkdtempSync(path.join(os.tmpdir(), "reader-")), port = 20_000 + process.pid % 20_000, driver = spawn(process.argv[2] ?? "geckodriver", ["--port", String(port)], { stdio: "ignore" })
let session, checks = 0
const ask = async (method, to, body) => { const { value } = await (await fetch(`http://127.0.0.1:${port}${to}`, { method, headers: { "content-type": "application/json" }, body: body && JSON.stringify(body) })).json(); if (value?.error) throw new Error(`${value.error}: ${value.message}`); return value }
const end = async (code, text) => { console.log(`offline reader in Firefox: ${text}`); if (session) await ask("DELETE", session).catch(() => {}); driver.kill(); try { fs.rmSync(place, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }) } catch { /* Windows can still hold it. */ } process.exit(code) }
driver.on("error", e => end(1, `FAILED: ${e.message}`))
setTimeout(() => end(1, "FAILED: too slow"), 200_000).unref()
const js = (script, ...args) => ask("POST", `${session}/execute/sync`, { script, args })
const wait = async (what, condition) => {
    for (let n = 0; n < 600; n++) { if (await js(`return !!(${condition})`).catch(() => false)) { checks++; return }; await new Promise(yes => setTimeout(yes, 100)) }
    throw new Error(`${what}: ${await js("return document.body.innerText.slice(0, 1500)")}`)
}
/** A ZIP file as Apple and Google make them, one part deflated and one stored. */
function zip(root) {
    const files = fs.readdirSync(root, { recursive: true }).filter(x => fs.statSync(path.join(root, x)).isFile()), parts = [], list = []; let at = 0
    files.forEach((name, n) => {
        const data = fs.readFileSync(path.join(root, name)), kind = n % 2 ? 0 : 8, body = kind ? zlib.deflateRawSync(data) : data, title = Buffer.from(name.split(path.sep).join("/")), head = Buffer.alloc(26)
        head.writeUInt16LE(20, 0); head.writeUInt16LE(0x800, 2); head.writeUInt16LE(kind, 4); head.writeUInt32LE(zlib.crc32(data), 10); head.writeUInt32LE(body.length, 14); head.writeUInt32LE(data.length, 18); head.writeUInt16LE(title.length, 22)
        const tail = Buffer.alloc(14); tail.writeUInt32LE(at, 10)
        list.push(Buffer.from("PK\x01\x02\x14\0", "latin1"), head, tail, title); parts.push(Buffer.from("PK\x03\x04", "latin1"), head, title, body); at += 30 + title.length + body.length
    })
    const table = Buffer.concat(list), last = Buffer.alloc(22); last.write("PK\x05\x06", "latin1"); last.writeUInt16LE(files.length, 8); last.writeUInt16LE(files.length, 10); last.writeUInt32LE(table.length, 12); last.writeUInt32LE(at, 16)
    return Buffer.concat([...parts, table, last])
}
async function main() {
    for (let n = 0; ; n++) { try { await ask("GET", "/status"); break } catch (e) { if (n > 100) throw e; await new Promise(yes => setTimeout(yes, 100)) } }
    const made = await ask("POST", "/session", { capabilities: { alwaysMatch: { browserName: "firefox", "moz:firefoxOptions": { args: ["-headless"] } } } })
    session = `/session/${made.sessionId}`
    const open = async () => {
        await ask("POST", `${session}/url`, { url: pathToFileURL(path.join(__dirname, "../legacy-reader.html")).href })
        await wait("the page is there", "location.protocol === 'file:' && document.readyState === 'complete' && isSecureContext && document.getElementById('trouble').hidden")
        await js("window.gone = []; document.addEventListener('securitypolicyviolation', e => gone.push(e.effectiveDirective))")
    }
    const found = () => wait("the package is found", "!document.getElementById('key').hidden && document.getElementById('working').hidden")
    const choose = async (...names) => {
        const files = names.map(name => { const file = path.join(place, `${name}.zip`); fs.writeFileSync(file, zip(path.join(samples, name))); return file })
        const element = Object.values(await ask("POST", `${session}/element`, { using: "css selector", value: "#zips" }))[0]
        await ask("POST", `${session}/element/${element}/value`, { text: files.join("\n") })
        await found()
    }
    const inside = "!document.getElementById('inside').hidden && document.getElementById('working').hidden"
    const words = text => js("document.getElementById('words24').value = arguments[0]; document.getElementById('open-words').requestSubmit()", text)

    await open()
    await choose("kit")
    await words(sample("kit").words.split(" ").reverse().join(" "))
    await wait("a typing mistake", "document.getElementById('trouble').textContent.includes('mistyped')")
    await words(sample("kit").words)
    await wait("the words open it", `${inside} && document.querySelectorAll('#items li').length === 4 && document.getElementById('missing').hidden && document.getElementById('letter-text').textContent.includes('I love you')`)
    await wait("the words are gone from the page", "document.getElementById('words24').value === ''")
    // Firefox can't write into a folder, so everything comes in one ZIP file.
    await js("window.given = []; const old = URL.createObjectURL; URL.createObjectURL = blob => { given.push(blob); return old.call(URL, blob) }; HTMLAnchorElement.prototype.click = function () {}; document.getElementById('save-all').click()")
    await wait("everything is saved", "document.getElementById('saved').textContent.startsWith('4 of 4 items saved in one ZIP file') && given.at(-1).size > 70000")

    // The folder, as if somebody had chosen it: the remote control can't choose folders.
    await open()
    const root = path.join(samples, "passphrase"), files = fs.readdirSync(root, { recursive: true }).filter(x => fs.statSync(path.join(root, x)).isFile()).map(x => [x.split(path.sep).join("/"), fs.readFileSync(path.join(root, x)).toString("base64")])
    await js(`const input = document.getElementById('folder'), list = arguments[0].map(([name, data]) => { const file = new File([Uint8Array.from(atob(data), c => c.charCodeAt(0))], name.split('/').at(-1)); Object.defineProperty(file, 'webkitRelativePath', { value: name }); return file })
        Object.defineProperty(input, 'files', { value: list, configurable: true }); input.dispatchEvent(new Event('change'))`, files)
    await found()
    await js("document.getElementById('phrase').value = arguments[0]; document.getElementById('open-phrase').requestSubmit()", sample("passphrase").passphrase)
    await wait("the passphrase opens it", `${inside} && document.querySelectorAll('#items li').length === 1`)

    await open()
    await choose("kit", "passphrase")
    await wait("two packages are named", "!document.getElementById('several').hidden && document.getElementById('version').options.length === 2")
    await wait("nothing was stopped by the browser's rule", "gone.length === 0")
    // A picture from outside is asked for by the page itself, and the browser's rule stops it.
    await js("const x = new Image(); x.onload = () => { window.leaked = true }; x.src = 'https://example.org/x.png'")
    await wait("the network is out of reach", "gone.includes('img-src') && !window.leaked")
    await end(0, `${checks} checks passed, version ${made.capabilities.browserVersion}, ${made.capabilities.platformName}`)
}
main().catch(e => end(1, `FAILED: ${e.message}`))
