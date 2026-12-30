// The shared vectors and the sample packages, through the same script that is in the page: node test.js
"use strict"
const assert = require("node:assert/strict"), fs = require("node:fs"), path = require("node:path"), vm = require("node:vm"), zlib = require("node:zlib")
const root = __dirname, read = name => fs.readFileSync(path.join(root, name))
// Exactly the bytes of the finished page, not the files beside it.
const page = fs.readFileSync(process.argv[2] ?? path.join(__dirname, "../legacy-reader.html"), "utf8"), part = id => page.split(`<script id="${id}">`)[1].split("</script>")[0]
const L = vm.runInThisContext(part("format") + ";Legacy"), list = JSON.parse(page.split('<script id="words" type="application/json">')[1].split("</script>")[0])
const sodium = require("../libsodium-sumo.js")

const plain = x => Array.isArray(x) ? x.map(plain) : x && typeof x === "object" ? "hex" in x && Object.keys(x).length === 1 ? L.unhex(x.hex) : Object.fromEntries(Object.entries(x).map(([k, y]) => [k, plain(y)])) : x
const bytes = async pieces => new Uint8Array(await new Blob(pieces).arrayBuffer())
const sha = async data => L.hex(new Uint8Array(await crypto.subtle.digest("SHA-384", data)))
const flip = (data, at) => { const out = Uint8Array.from(data); out[at] ^= 1; return out }
let checks = 0
const ok = (value, what) => { assert.ok(value, what); checks++ }
const equal = (a, b, what) => { assert.deepEqual(a, b, what); checks++ }
async function refused(reason, work, what) {
    try { await work() } catch (e) { assert.ok(e instanceof L.Refused, `${what}: ${e.stack}`); assert.equal(e.reason, reason, what); checks++; return }
    assert.fail(`${what}: not refused, ${reason}`)
}

/** A ZIP file as others make it. */
function zip(files, { deflate = true, large = false, comment = "", lie = 0 } = {}) {
    const le = (n, count) => { const b = Buffer.alloc(count); count === 8 ? b.writeBigUInt64LE(BigInt(n)) : count === 4 ? b.writeUInt32LE(n >>> 0) : b.writeUInt16LE(n); return b }
    let at = 0
    const all = [], directory = []
    for (const [name, data] of files) {
        const packed = deflate ? zlib.deflateRawSync(data) : Buffer.from(data), title = Buffer.from(name), size = data.length - lie
        const extra = large ? Buffer.concat([le(1, 2), le(24, 2), le(size, 8), le(packed.length, 8), le(at, 8)]) : Buffer.alloc(0), m = le(deflate ? 8 : 0, 2)
        const four = n => large ? le(0xffffffff, 4) : le(n, 4), header = Buffer.concat([le(0x04034b50, 4), le(20, 2), le(0, 2), m, le(0, 8), le(packed.length, 4), le(size, 4), le(title.length, 2), le(0, 2), title])
        directory.push(Buffer.concat([le(0x02014b50, 4), le(20, 2), le(20, 2), le(0, 2), m, le(0, 8), four(packed.length), four(size), le(title.length, 2), le(extra.length, 2), le(0, 8), le(0, 2), four(at), title, extra]))
        all.push(header, packed)
        at += header.length + packed.length
    }
    const list = Buffer.concat(directory), note = Buffer.from(comment), count = files.length
    const more = large ? [le(0x06064b50, 4), le(44, 8), le(45, 2), le(45, 2), le(0, 8), le(count, 8), le(count, 8), le(list.length, 8), le(at, 8), le(0x07064b50, 4), le(0, 4), le(at + list.length, 8), le(1, 4)] : []
    const end = [le(0x06054b50, 4), le(0, 4), le(large ? 0xffff : count, 2), le(large ? 0xffff : count, 2), large ? le(0xffffffff, 4) : le(list.length, 4), large ? le(0xffffffff, 4) : le(at, 4), le(note.length, 2), note]
    return new Blob([...all, list, ...more, ...end])
}

(async () => {
    await sodium.ready
    const argon = L.sodiumArgon2id(sodium), v = plain(JSON.parse(read("vectors.json")))
    ok(v.packages.length === 3 && v.refused.length > 40 && v.keys.length > 20 && v.fine.length > 3, "vectors are there")
    const files = {}
    for (const one of v.packages) {
        const folder = "samples/" + one.folder, all = []
        for (const name of fs.readdirSync(path.join(root, folder), { recursive: true })) if (fs.statSync(path.join(root, folder, name)).isFile()) all.push([one.folder.slice(one.name.length + 1) + name, read(folder + name)])
        files[one.name] = all
        const chosen = all.map(([name, data]) => ({ path: name, file: new Blob([data]) }))
        equal(await L.wordsToKey(one.words, list), one.lk, "words")
        const { found, items, problem } = await L.look(chosen)
        ok(found.length === 1 && problem === null && String(found[0].counter) === one.counter && L.hex(found[0].package) === L.hex(one.package), "found")
        equal([found[0].hasPassphrase, found[0].isOpenToAll], [one.option == L.PASSPHRASE, one.option == L.CLOUD])
        if (one.option != L.KIT) equal(await L.openKey(found[0].keys[0].data, found[0].package, one.passphrase, argon), one.lk, "key file")
        const key = await L.secret(one.lk), opened = await L.openPackage(await found[0].read(), key)
        equal(JSON.stringify(opened.manifest), new TextDecoder().decode(one.manifest), "manifest")
        equal(JSON.stringify(opened.letter), new TextDecoder().decode(one.letter), "letter")
        equal(opened.manifest.items.length, one.contents.length)
        await refused("tag", async () => L.openPackage(await found[0].read(), await L.secret(flip(one.lk, 0))), "another key")
        for (const [n, entry] of opened.manifest.items.entries()) {
            const stored = await (await items.get(entry.file.name)[0].open()).arrayBuffer(), data = new Uint8Array(stored), open = (e, d) => L.openItem(e, new Blob([d]), key, one.package)
            equal(await sha(await bytes(await L.openFrom(entry, items, key, one.package))), L.hex(one.contents[n]), entry.name)
            await refused("size", () => open(entry, data.subarray(0, data.length - 1)), "cut")
            await refused("checksum", () => open(entry, flip(data, 100)), "changed")
            await refused("tag", () => open({ ...entry, file: { ...entry.file, fid: "0".repeat(32) } }, data), "another fid")
            await refused("length", () => open({ ...entry, size: entry.size + 1 }, data), "another length")
            // Behind a checksum that fits, the file itself is checked.
            const changed = async (at, reason) => { const d = flip(data, at); await refused(reason, async () => open({ ...entry, file: { ...entry.file, sha384: Buffer.from(await sha(d), "hex").toString("base64") } }, d), `byte ${at}`) }
            for (const [at, reason] of [[0, "magic"], [5, "version"], [7, "algorithm"], [8, "fileID"], [24, "header"], [30, "header"], [32, "mac"], [36, "header"], [40, "mac"], [87, "mac"], [88, "chunk"], [data.length - 1, "chunk"]]) await changed(at, reason)
        }
    }
    for (const [n, one] of v.refused.entries()) await refused(one.reason, async () => L.openPackage(one.file, await L.secret(one.lk)), `refused ${n}`)
    for (const one of v.fine) { await L.openPackage(one.file, await L.secret(one.lk)); checks++ }
    for (const [n, one] of v.keys.entries()) {
        const work = () => L.openKey(one.key, one.package, one.passphrase, argon)
        if (one.reason) await refused(one.reason, work, `key ${n}`)
        else { const key = L.hex(await work()); ok(v.key_values.some(x => L.hex(x) === key), `key ${n}`) }
    }

    // Packages and items that are wrong in one way only, sealed with the right key.
    const raw = new Uint8Array(32).fill(9), id = new Uint8Array(16).fill(5), subtle = crypto.subtle, text = x => new TextEncoder().encode(x), b64 = x => Buffer.from(x).toString("base64")
    const derived = async (key, salt, label, use, usages) => subtle.deriveKey({ name: "HKDF", hash: "SHA-512", salt, info: text(label + "\0") }, await subtle.importKey("raw", key, "HKDF", false, ["deriveKey"]), use, false, usages)
    const encrypt = async (key, nonce, data, about) => Buffer.from(await subtle.encrypt({ name: "AES-GCM", iv: nonce, additionalData: about }, key, data)), aes = { name: "AES-GCM", length: 256 }
    const long = (n, count = 8) => { const b = Buffer.alloc(count); count === 8 ? b.writeBigUInt64BE(BigInt(n)) : b.writeUInt32BE(n); return b }
    const seal = async (label, data, about) => { const nonce = Buffer.alloc(12, 3); return Buffer.concat([nonce, await encrypt(await derived(raw, id, label, aes, ["encrypt"]), nonce, data, about)]) }
    async function made(change = {}, counter = "3") {
        const start = Buffer.concat([text("VLG1"), Buffer.of(0, 1, 1, 0), id, long(counter), Buffer.alloc(28)]), parts = []
        for (const [part, value] of [["manifest", { package: L.hex(id), counter, written: 1, items: [], ...change }], ["letter", { text: "" }]]) {
            const sealed = await seal("vault/v1/legacy-manifest", text(JSON.stringify(value)), Buffer.concat([text("VLG1"), id, long(counter), text(part)]))
            parts.push(long(sealed.length, 4), sealed)
        }
        return Buffer.concat([start, ...parts])
    }
    async function item(padding = 0) {
        const fid = Buffer.alloc(16, 4), fk = Buffer.alloc(32, 6), head = Buffer.concat([text("VLT1"), Buffer.of(0, 1, 0, 1), fid, Buffer.alloc(4), long(65536), Buffer.alloc(4)])
        const header = Buffer.concat([head, Buffer.from(await subtle.sign("HMAC", await derived(fk, fid, "vault/v1/stream-header", { name: "HMAC", hash: "SHA-384", length: 256 }, ["sign"]), head))])
        const plain = Buffer.concat([long(5), text("hello"), Buffer.alloc(65536 - 13, padding)]), last = Buffer.concat([long(0), Buffer.of(1)])
        const file = Buffer.concat([header, await encrypt(await derived(fk, fid, "vault/v1/stream-content", aes, ["encrypt"]), Buffer.concat([Buffer.alloc(3), last]), plain, Buffer.concat([Buffer.from(await sha(header), "hex"), last]))])
        const entry = { id: "1".repeat(32), name: "a", kind: "b", size: 5, path: "", file: { name: "2".repeat(32), size: file.length, sha384: b64(Buffer.from(await sha(file), "hex")), fid: L.hex(fid), fk: b64(await seal("vault/v1/legacy-content", fk, Buffer.concat([id, fid, text("legacy-fk")]))) } }
        return { entry, file }
    }
    const own = await L.secret(raw), good1 = await item(), { entry } = good1, openMade = async (...x) => L.openPackage(await made(...x), own)
    equal(Buffer.from(await bytes(await L.openItem(entry, new Blob([good1.file]), own, id))).toString(), "hello", "an item made here")
    const padded = await item(1)
    await refused("padding", () => L.openItem(padded.entry, new Blob([padded.file]), own, id), "padding")
    equal((await openMade({ items: [{ ...entry, created: "-5" }] })).manifest.items.length, 1)
    const withFile = x => ({ items: [{ ...entry, file: { ...entry.file, ...x } }] })
    for (const [what, change] of Object.entries({
        "a name of zeros": withFile({ name: "0".repeat(32) }), "a size that no file has": withFile({ size: entry.file.size + 1 }), "a date that is too large": { items: [{ ...entry, created: "9007199254740992" }] },
        "a date with a zero": { items: [{ ...entry, created: "05" }] }, "a counter that is too large": { counter: String(1n << 64n) }, "base64 with a space": withFile({ sha384: entry.file.sha384.slice(0, 8) + " " + entry.file.sha384.slice(8) }),
        "too many items": { items: Array.from({ length: 50_001 }, (_, n) => ({ ...entry, id: long(n, 4).toString("hex").padStart(32, "0"), file: { ...entry.file, name: long(n + 1, 4).toString("hex").padStart(32, "0") } })) },
    })) await refused("json", () => openMade(change), what)
    const huge = Buffer.concat([(await made()).subarray(0, 60), long((64 << 20) + 29, 4), Buffer.alloc((64 << 20) + 29), long(28, 4), Buffer.alloc(28)])
    await refused("size", async () => L.readPackage(huge), "a manifest that is too large")

    // As Apple and Google hand it over: packed or not, in several parts, beside other things, with everything twice.
    const kit = files.kit, first = v.packages[0], key = await L.secret(first.lk), takeout = kit.map(([name, data]) => ["Takeout/Drive/" + name, data])
    const whole = async chosen => {
        const { found, items } = await L.look(chosen), { manifest } = await L.openPackage(await found[0].read(), key)
        for (const [n, entry] of manifest.items.entries()) assert.equal(await sha(await bytes(await L.openFrom(entry, items, key, found[0].package))), L.hex(first.contents[n]))
        checks++
        return found.length
    }
    for (const options of [{}, { deflate: false }, { large: true }, { comment: "PK\x05\x06 made by nobody" }]) equal(await whole([{ path: "takeout.ZIP", file: zip([["Takeout/notes.txt", Buffer.from("x")], ...takeout], options) }]), 1)
    equal(await whole([{ path: "a.zip", file: zip(takeout.slice(0, 2)) }, { path: "b.zip", file: zip(takeout.slice(2)) }, { path: "c.zip", file: zip(takeout) }, { path: "d.zip", file: new Blob(["nothing"]) }]), 1)
    // One of two copies is damaged: the other one opens.
    const hurt = kit.map(([name, data]) => name.endsWith(".vlt") ? ["other/" + name, flip(data, 500)] : [name, data])
    await whole([...hurt, ...kit].map(([name, data]) => ({ path: name, file: new Blob([data]) })))
    const only = await L.look(hurt.map(([name, data]) => ({ path: name, file: new Blob([data]) }))), inside = (await L.openPackage(await only.found[0].read(), key)).manifest.items
    await refused("checksum", () => L.openFrom(inside[0], only.items, key, first.package), "damaged")
    await refused("missing", () => L.openFrom(inside[0], new Map(), key, first.package), "missing")
    // Two packages: the newest first.
    const both = await L.look([...files.cloud, ...kit].map(([name, data]) => ({ path: name, file: new Blob([data]) })))
    equal(both.found.map(x => x.hasPassphrase || x.isOpenToAll), [true, false])
    for (const [chosen, problem] of [[[], null], [[{ path: "a.zip", file: new Blob(["x"]) }], "zip"], [[{ path: "a/package.vlegacy", file: new Blob(["VLG1"]) }], "damaged"], [[{ path: "a/package.vlegacy", file: new Blob([flip(kit.find(x => x[0].endsWith("package.vlegacy"))[1], 5)]) }], "newer"]]) {
        const { found, problem: said } = await L.look(chosen)
        equal([found.length, said], [0, problem])
    }
    // What could not be read is named, although another package was found.
    const some = [...kit.map(([name, data]) => ({ path: name, file: new Blob([data]) })), { path: "part 2.zip", file: new Blob(["cut"]) }, { path: "x/package.vlegacy", file: new Blob(["VLG1"]) }]
    const beside = await L.look(some)
    equal([beside.found.length, beside.unread], [1, [{ path: "part 2.zip", reason: "zip" }, { path: "x/package.vlegacy", reason: "damaged" }]])
    equal((await L.look(some.slice(0, kit.length))).unread, [])
    // A packed one that is too large for a browser is that, and not damaged.
    const [giant] = await L.readZip(zip([["a.vlt", Buffer.alloc(1000)]], { lie: 1000 - 2 ** 31 }))
    await refused("large", () => giant.open(), "a packed item that is too large")
    // More, or less, comes out than was announced.
    for (const lie of [1, -1]) {
        const [entry] = await L.readZip(zip([["a.vlt", Buffer.alloc(100_000)]], { lie }))
        await refused("zip", () => entry.open(), "a ZIP file that lies")
    }
    const good = new Uint8Array(await zip(takeout).arrayBuffer())
    // Whatever is changed in the directory, it is an error of ours or a list, never anything else.
    for (let n = 0; n < 1500; n++) {
        const at = good.length - 1 - n
        try { for (const one of await L.readZip(new Blob([flip(good, at)]))) await one.open() } catch (e) { assert.ok(e instanceof L.Refused, e.stack) }
    }
    checks++

    // Words and passphrases as people type them.
    equal(await L.wordsToKey("  " + first.words.toUpperCase().replaceAll(" ", " \n\u00a0") + "\n", list), first.lk)
    const words = first.words.split(" ")
    for (const [text, reason] of [["", "input"], [words.slice(1).join(" "), "input"], [first.words + " zoo", "input"], [["zzz", ...words.slice(1)].join(" "), "input"]]) await refused(reason, () => L.wordsToKey(text, list), text)
    const wrong = [words[1], words[0], ...words.slice(2)].join(" ")
    await refused("checksum", () => L.wordsToKey(wrong, list), "swapped")

    // JSON as the format wants it.
    const json = text => L.parseJSON(new TextEncoder().encode(text))
    equal(JSON.stringify(json(' {"a": [1, 0, true, null, "\\u00e9\\n"], "__proto__": {"x": 1}} ')), '{"a":[1,0,true,null,"\u00e9\\n"],"__proto__":{"x":1}}')
    equal(json('{"a":9007199254740991}').a, 9007199254740991)
    for (const text of ["", "[]", "1", '{"a":1.0}', '{"a":-1}', '{"a":01}', '{"a":1e3}', '{"a":9007199254740992}', '{"a":NaN}', "{'a':1}", '{"a":1,}', '{"a":1}x', '{"\u00e9":1}', '{"a":"\t"}', '{"a":"\\ud800"}', '\ufeff{"a":1}', '{"a":[1}', '{"a" 1}', '{"a":tru}', `{"a":${"[".repeat(32)}${"]".repeat(32)}}`]) await refused("json", () => json(text), text)
    json(`{"a":${"[".repeat(31)}${"]".repeat(31)}}`)
    await refused("duplicate", () => json('{"a":1,"\\u0061":2}'), "twice")
    equal(json(`{"a":"${"x\\n".repeat(1_500_000)}"}`).a.length, 3_000_000)
    for (const text of ['{"a":"', '{"a":"\\', '{"a":"\\"', '{"a":"\\\n"}']) await refused("json", () => json(text), text)
    await refused("json", () => L.parseJSON(Uint8Array.of(0x22, 0xff, 0x22)), "no UTF-8")

    // Names on a disk.
    for (const [name, wanted] of [["../code.pdf", "_code.pdf"], ["a/b\\c:d.jpg", "a_b_c_d.jpg"], ["...", "file"], ["", "file"], ["con.txt", "_con.txt"], ["LPT9", "_LPT9"], ["photo\u202egpj.exe", "photo_gpj.exe"], ["  x. ", "x"], ["a\0b", "a_b"], ["\ud83d\ude00.png", "\ud83d\ude00.png"]]) equal(L.safeName(name, new Set()), wanted)
    const taken = new Set()
    equal(["a.jpg", "A.JPG", "a.jpg", "Stra\u00dfe", "STRASSE", "STRA\u1e9eE"].map(x => L.safeName(x, taken)), ["a.jpg", "A 2.JPG", "a 3.jpg", "Stra\u00dfe", "STRASSE 2", "STRA\u1e9eE 3"])
    // Thousands of one name, in no time.
    const many = new Set(), from = Date.now(), made2 = Array.from({ length: 20_000 }, () => L.safeName("IMG.jpg", many))
    ok(new Set(made2).size === 20_000 && made2.at(-1) === "IMG 20000.jpg" && Date.now() - from < 5000, "thousands of one name")
    // Names that another program can open.
    for (const [entry, wanted] of [
        [{ name: "IMG_1.HEIC", kind: "video/quicktime", motionOf: "1" }, "IMG_1.mov"], [{ name: "IMG_1", kind: "video/x-unknown", motionOf: "1" }, "IMG_1.mov"], [{ name: "IMG_1.HEIC", kind: "image/heic" }, "IMG_1.HEIC"],
        [{ name: "Lease", kind: "application/pdf" }, "Lease.pdf"], [{ name: "Dr. Miller", kind: "application/pdf" }, "Dr. Miller.pdf"], [{ name: "Passport 12.05.2026", kind: "application/pdf" }, "Passport 12.05.2026.pdf"], [{ name: "Dr.Miller", kind: "application/pdf" }, "Dr.Miller.pdf"], [{ name: "a.jpeg", kind: "image/jpeg" }, "a.jpeg"], [{ name: "x", kind: "constructor" }, "x"], [{ name: "x", kind: "application/x-other" }, "x"],
    ]) equal(L.fileName(entry), wanted)
    const lengthy = L.safeName("\u00e9".repeat(300) + ".jpeg", new Set())
    ok(Buffer.byteLength(lengthy) <= 200 && lengthy.endsWith(".jpeg"), "long names")
    equal(L.shown("photo\u202egpj.exe"), "photo\ufffdgpj.exe")

    equal(L.noteText(new TextEncoder().encode(JSON.stringify({ blocks: [{ t: "h", s: [{ x: "Codes" }] }, { t: "ol", s: [{ x: "A" }] }, { t: "ol", s: [{ x: "B" }, { x: "C", b: true }] }, { t: "check", done: true, s: [{ x: "D" }] }, { t: "item", item: "1" }, { t: "item", item: "2" }, { t: "constructor" }] })), id => id === "1" ? "a.jpg" : undefined),
        "Codes\n1. A\n2. BC\n[x] D\n[Attached: a.jpg]\n[An attached item that is not here]\n[Made with a newer Ownstow]")
    console.log(`offline reader: ${checks} checks passed`)
})().catch(e => { console.error(e); process.exit(1) })
