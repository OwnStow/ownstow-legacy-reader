// The finished page in Chrome or Edge, opened from the disk with the browser's own folder choice: node test_chrome.js [BROWSER]
// It starts a browser of its own with an empty profile, and ends it.
"use strict"
const { spawn } = require("node:child_process"), fs = require("node:fs"), os = require("node:os"), path = require("node:path"), zlib = require("node:zlib"), { pathToFileURL } = require("node:url")
const browser = process.argv[2] ?? "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome", samples = path.join(__dirname, "samples")
const packages = JSON.parse(fs.readFileSync(path.join(__dirname, "vectors.json"))).packages, sample = name => packages.find(x => x.name === name)
const place = fs.mkdtempSync(path.join(os.tmpdir(), "reader-")), child = spawn(browser, ["--headless=new", `--user-data-dir=${place}/profile`, "--remote-debugging-port=0", "--no-first-run", "--disable-background-networking", "about:blank"], { stdio: ["ignore", "ignore", "pipe"] })
const end = (code, text) => { console.log(`offline reader in Chrome: ${text}`); child.once("exit", () => { try { fs.rmSync(place, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }) } catch { /* On Windows a part of the browser can still hold it. */ } process.exit(code) }); child.kill() }
setTimeout(() => end(1, "FAILED: too slow"), 200_000).unref()

/** The package of a folder in a ZIP file with very many others, more than a call can take as its arguments. */
function crowd(root, others) {
    const files = [...fs.readdirSync(root, { recursive: true }).filter(x => fs.statSync(path.join(root, x)).isFile()).map(x => [x.split(path.sep).join("/"), fs.readFileSync(path.join(root, x))]), ...Array.from({ length: others }, (_, n) => [`x/${n.toString(16).padStart(32, "0")}.vlt`, Buffer.alloc(0)])]
    const parts = [], list = []; let at = 0
    for (const [name, data] of files) {
        const title = Buffer.from(name), head = Buffer.alloc(26), tail = Buffer.alloc(14)
        head.writeUInt16LE(20, 0); head.writeUInt16LE(0x800, 2); head.writeUInt32LE(zlib.crc32(data), 10); head.writeUInt32LE(data.length, 14); head.writeUInt32LE(data.length, 18); head.writeUInt16LE(title.length, 22); tail.writeUInt32LE(at, 10)
        list.push(Buffer.from("PK\x01\x02\x14\0", "latin1"), head, tail, title); parts.push(Buffer.from("PK\x03\x04", "latin1"), head, title, data); at += 30 + title.length + data.length
    }
    const table = Buffer.concat(list), end = Buffer.alloc(98)
    end.write("PK\x06\x06", 0, "latin1"); end.writeBigUInt64LE(44n, 4); end.writeUInt16LE(45, 12); end.writeUInt16LE(45, 14); end.writeBigUInt64LE(BigInt(files.length), 24); end.writeBigUInt64LE(BigInt(files.length), 32); end.writeBigUInt64LE(BigInt(table.length), 40); end.writeBigUInt64LE(BigInt(at), 48)
    end.write("PK\x06\x07", 56, "latin1"); end.writeBigUInt64LE(BigInt(at + table.length), 64); end.writeUInt32LE(1, 72)
    end.write("PK\x05\x06", 76, "latin1"); end.fill(0xff, 84, 96)
    return Buffer.concat([...parts, table, end])
}

async function main() {
    const address = await new Promise((yes, no) => { let text = ""; child.on("error", no); child.stderr.on("data", data => { text += data; const found = /DevTools listening on (\S+)/.exec(text); if (found) yes(found[1]) }) })
    const socket = new WebSocket(address), waiting = new Map(), asked = []
    await new Promise(yes => { socket.onopen = yes })
    let count = 0, checks = 0, session
    socket.onmessage = ({ data }) => {
        const message = JSON.parse(data)
        if (message.method === "Network.requestWillBeSent") asked.push(message.params.request.url)
        waiting.get(message.id)?.(message)
    }
    const send = (method, params = {}) => new Promise((yes, no) => { const id = ++count; waiting.set(id, x => x.error ? no(new Error(`${method}: ${x.error.message}`)) : yes(x.result)); socket.send(JSON.stringify({ id, method, params, sessionId: session })) })
    const js = async expression => { const { result, exceptionDetails: e } = await send("Runtime.evaluate", { expression: `(async () => (${expression}))()`, awaitPromise: true, returnByValue: true }); if (e) throw new Error(e.exception?.description ?? e.text); return result.value }
    const wait = async (what, expression) => {
        for (let n = 0; n < 600; n++) { if (await js(`!!(${expression})`).catch(() => false)) { checks++; return }; await new Promise(yes => setTimeout(yes, 100)) }
        throw new Error(`${what}: ${await js("document.body.innerText.slice(0, 1500)")}`)
    }
    const { targetId } = await send("Target.createTarget", { url: "about:blank" })
    session = (await send("Target.attachToTarget", { targetId, flatten: true })).sessionId
    for (const part of ["Page", "Network", "DOM", "Runtime"]) await send(`${part}.enable`)
    const open = async (id, files) => {
        await send("Page.navigate", { url: pathToFileURL(path.join(__dirname, "../legacy-reader.html")).href })
        await wait("the page is there", "location.protocol === 'file:' && document.readyState === 'complete' && isSecureContext && document.getElementById('trouble').hidden")
        await js("(window.gone = [], document.addEventListener('securitypolicyviolation', e => gone.push(e.effectiveDirective)), 1)")
        const { root } = await send("DOM.getDocument"), { nodeId } = await send("DOM.querySelector", { nodeId: root.nodeId, selector: `#${id}` })
        await send("DOM.setFileInputFiles", { nodeId, files })
        await wait("the package is found", "!document.getElementById('key').hidden && document.getElementById('working').hidden")
    }
    const inside = "!document.getElementById('inside').hidden && document.getElementById('working').hidden"

    await open("folder", [path.join(samples, "kit")])
    await js(`(document.getElementById('words24').value = ${JSON.stringify(sample("kit").words)}, document.getElementById('open-words').requestSubmit(), 1)`)
    await wait("the words open it", `${inside} && document.querySelectorAll('#items li').length === 4 && document.getElementById('missing').hidden && document.getElementById('letter-text').textContent.includes('I love you')`)
    // Into a stand-in for a folder on the disk, which has one of the name already.
    const folder = `(() => {
        const problem = name => { throw new DOMException("", name) }
        const make = () => { const all = new Map(); return { all,
            async getDirectoryHandle(name, { create } = {}) { if (!all.has(name)) create ? all.set(name, make()) : problem("NotFoundError"); return all.get(name).all ? all.get(name) : problem("TypeMismatchError") },
            async getFileHandle(name) { if (all.has(name)) problem("there already"); all.set(name, null); return { createWritable: async () => { let data; return { write: async x => { data = x }, close: async () => { all.set(name, data) }, abort: async () => {} } } } } } }
        window.top1 = make(); top1.all.set("Ownstow Legacy", new Blob()); window.showDirectoryPicker = async () => top1; return 1 })()`
    await js(folder)
    await js("(document.getElementById('save-all').click(), 1)")
    await wait("everything is saved into a new folder", "document.getElementById('saved').textContent.startsWith('4 of 4 items saved in the new folder “Ownstow Legacy 2”')")
    const all = await js("(() => { const list = (x, path) => [...x.all].flatMap(([name, one]) => one.all ? list(one, path + name + '/') : [path + name + ' ' + one.size]); return list(top1.all.get('Ownstow Legacy 2'), '').sort().join('|') })()")
    if (!/^Family\/Papers\/Mum’s passport\.jpg 10\|Family\/Papers\/Mum’s passport\.mov 5\|Home codes\.txt \d+\|Letter\.txt \d+\|file\/Family\/_code\.pdf 70000$/.test(all.normalize("NFC"))) throw new Error(`saved: ${all}`)
    checks++
    // One that can't be written keeps nothing else back.
    await js("(window.hurt = make => async (...x) => { const one = await make(...x); if (one.getFileHandle) { const old = one.getFileHandle; one.getFileHandle = async (name, y) => /passport.*jpg$/.test(name) ? (() => { throw new TypeError('name') })() : old(name, y); const dir = one.getDirectoryHandle; one.getDirectoryHandle = hurt(dir) } return one }, top1.getDirectoryHandle = hurt(top1.getDirectoryHandle.bind(top1)), document.getElementById('save-all').click(), 1)")
    await wait("one is refused, the others are saved", "document.getElementById('saved').textContent.startsWith('3 of 4 items saved in the new folder “Ownstow Legacy 3”') && document.querySelectorAll('#saved li').length === 1")
    await js("(window.showDirectoryPicker = async () => { const full = async () => { throw new DOMException('', 'QuotaExceededError') }, one = { getDirectoryHandle: async (name, x) => x ? one : (() => { throw new DOMException('', 'NotFoundError') })(), getFileHandle: full }; return one }, document.getElementById('save-all').click(), 1)")
    await wait("a full disk ends it, and is said", "document.getElementById('saved').textContent.startsWith('There is not enough room there. 0 of 4 items saved')")
    // Two packages of two vaults, and something that can't be read.
    const broken = path.join(place, "part 2.zip")
    fs.writeFileSync(broken, "cut")
    const both = path.join(place, "both")
    for (const name of ["kit", "passphrase"]) fs.cpSync(path.join(samples, name), path.join(both, name), { recursive: true })
    fs.copyFileSync(broken, path.join(both, "part 2.zip"))
    await open("folder", [both])
    await wait("both are named, and what is broken too", "!document.getElementById('several').hidden && document.getElementById('version').options.length === 2 && document.getElementById('version').options[1].text.startsWith('Package 2') && document.getElementById('unread').textContent.includes('part 2.zip')")
    await js("(document.getElementById('version').value = [...document.getElementById('version').options].findIndex((_, n) => { document.getElementById('version').value = n; document.getElementById('version').dispatchEvent(new Event('change')); return !document.getElementById('open-phrase').hidden }), 1)")
    await js(`(document.getElementById('words24').value = ${JSON.stringify(sample("kit").words)}, document.getElementById('open-words').requestSubmit(), 1)`)
    await wait("the words open the one that they belong to", `${inside} && document.querySelectorAll('#items li').length === 4`)
    const many = path.join(place, "many.zip")
    fs.writeFileSync(many, crowd(path.join(samples, "passphrase"), 150_000))
    await open("zips", [many])
    await wait("very many files in one ZIP file", "document.getElementById('unread').hidden")
    await open("folder", [path.join(samples, "passphrase")])
    await js(`(document.getElementById('phrase').value = ${JSON.stringify(sample("passphrase").passphrase)}, document.getElementById('open-phrase').requestSubmit(), 1)`)
    await wait("the passphrase opens it", `${inside} && document.querySelectorAll('#items li').length === 1`)
    await wait("nothing was stopped by the browser's rule", "gone.length === 0")
    await wait("the network is out of reach", "await fetch('https://example.org/').then(() => false, () => true) && gone.includes('connect-src')")
    const foreign = asked.filter(url => !/^(?:file|blob|data):|^https:\/\/example\.org\/$/.test(url))
    if (foreign.length > 0) throw new Error(`asked for ${foreign}`)
    end(0, `${checks} checks passed`)
}
main().catch(e => end(1, `FAILED: ${e.message}`))
