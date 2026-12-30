// Reads an Ownstow Legacy package. Written from the description of the format, not from the code of the app.
// All cryptography is the browser's own Web Crypto. Only Argon2id, for passphrases, is libsodium's official WebAssembly build.
"use strict"
const Legacy = (() => {
    const KIT = 1, PASSPHRASE = 2, CLOUD = 3
    const MANIFEST_MOST = 64 << 20, LETTER_MOST = 1 << 20, ENTRIES_MOST = 50_000, NOTE_MOST = 4 << 20
    const HEADER = 60, CHUNK = 1 << 20, UNIT = 1 << 16, STREAM_HEADER = 88
    /** Web Crypto takes the hash of a whole file at once only. A larger one needs the app. */
    const FILE_MOST = 1 << 30
    const NOTE = "application/x-encave-note+json"

    /** The input breaks the format. The reason is one of those in the shared test vectors. */
    class Refused extends Error { constructor(reason) { super(reason); this.reason = reason } }
    const need = (condition, reason) => { if (!condition) throw new Refused(reason) }

    // --- Bytes ---

    const ascii = text => Uint8Array.from(text, c => c.charCodeAt(0))
    const utf8 = text => new TextEncoder().encode(text)
    const hex = bytes => Array.from(bytes, b => b.toString(16).padStart(2, "0")).join("")
    const unhex = text => Uint8Array.from(text.match(/../g) ?? [], pair => parseInt(pair, 16))
    function join(...parts) {
        const all = new Uint8Array(parts.reduce((n, part) => n + part.length, 0))
        let at = 0
        for (const part of parts) { all.set(part, at); at += part.length }
        return all
    }
    const view = bytes => new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
    const u32 = (bytes, at) => view(bytes).getUint32(at)
    const u64 = (bytes, at) => view(bytes).getBigUint64(at)
    function number64(value) { const bytes = new Uint8Array(8); view(bytes).setBigUint64(0, BigInt(value)); return bytes }
    const same = (a, b) => a.length === b.length && a.every((x, i) => x === b[i])
    function base64(text) {
        let raw
        try { raw = atob(text) } catch { return null }
        // Only the one way to write it counts.
        return btoa(raw) === text ? ascii(raw) : null
    }

    // --- Keys ---

    const subtle = globalThis.crypto.subtle
    /** From here on the key can be used, but not read. */
    const secret = bytes => subtle.importKey("raw", bytes, "HKDF", false, ["deriveKey"])
    const derive = (key, salt, label, use, usages) => subtle.deriveKey({ name: "HKDF", hash: "SHA-512", salt, info: join(ascii(label), new Uint8Array(1)) }, key, use, false, usages)
    const aes = (key, salt, label) => derive(key, salt, label, { name: "AES-GCM", length: 256 }, ["decrypt"])
    async function decrypt(key, nonce, sealed, about, reason) {
        try { return new Uint8Array(await subtle.decrypt({ name: "AES-GCM", iv: nonce, additionalData: about, tagLength: 128 }, key, sealed)) } catch { throw new Refused(reason) }
    }
    async function unseal(key, sealed, about) {
        need(sealed.length >= 28, "size")
        return decrypt(key, sealed.subarray(0, 12), sealed.subarray(12), about, "tag")
    }
    const sha = async (name, bytes) => new Uint8Array(await subtle.digest(name, bytes))

    // --- JSON, strict: one meaning for each text, and nothing the app would not write ---

    function parseJSON(bytes) {
        let text, at = 0
        // The mark at the beginning of some files is not taken away: it is an error here.
        try { text = new TextDecoder("utf-8", { fatal: true, ignoreBOM: true }).decode(bytes) } catch { throw new Refused("json") }
        const space = /[ \t\n\r]*/y, number = /(?:0|[1-9][0-9]{0,15})(?![0-9.eE+-])/y
        const skip = () => { space.lastIndex = at; at += space.exec(text)[0].length }
        function take(pattern) {
            pattern.lastIndex = at
            const found = pattern.exec(text)
            need(found, "json")
            at += found[0].length
            return found[0]
        }
        function words() {
            // A loop and no pattern: Safari's patterns give up at a million letters.
            need(text[at] === '"', "json")
            let end = at + 1, value
            for (let c; (c = text.charCodeAt(end)) !== 0x22; end += c === 0x5c ? 2 : 1) need(c >= 0x20, "json")
            try { value = JSON.parse(text.slice(at, end + 1)) } catch { throw new Refused("json") }
            at = end + 1
            // Half of a pair is not text.
            need(!/[\ud800-\udfff]/u.test(value), "json")
            return value
        }
        function value(depth) {
            need(depth <= 32, "json")
            skip()
            const first = text[at]
            if (first === '"') return words()
            if (first === "{" || first === "[") {
                need(depth < 32, "json")
                const isList = first === "[", end = isList ? "]" : "}", all = isList ? [] : Object.create(null)
                at++
                skip()
                if (text[at] === end) { at++; return all }
                for (;;) {
                    if (isList) all.push(value(depth + 1))
                    else {
                        skip()
                        need(text[at] === '"', "json")
                        const key = words()
                        need(/^[\x00-\x7f]*$/.test(key), "json")
                        need(!(key in all), "duplicate")
                        skip()
                        need(text[at++] === ":", "json")
                        all[key] = value(depth + 1)
                    }
                    skip()
                    const next = text[at++]
                    if (next === end) return all
                    need(next === ",", "json")
                }
            }
            for (const [name, meant] of [["true", true], ["false", false], ["null", null]]) if (text.startsWith(name, at)) { at += name.length; return meant }
            const found = Number(take(number))
            need(found <= Number.MAX_SAFE_INTEGER, "json")
            return found
        }
        const all = value(0)
        skip()
        need(at === text.length && isFields(all), "json")
        return all
    }
    const isFields = x => typeof x === "object" && x !== null && !Array.isArray(x)

    // --- What a payload must have. Fields that are not named belong to a newer version ---

    const matches = (x, pattern) => typeof x === "string" && pattern.test(x)
    const sizeOfFile = padded => STREAM_HEADER + padded + 16 * Math.ceil(padded / CHUNK)
    function isFileSize(size) {
        const padded = size - STREAM_HEADER - 16 * Math.ceil((size - STREAM_HEADER) / (CHUNK + 16))
        return padded > 0 && padded <= 2 ** 40 && padded % UNIT === 0 && sizeOfFile(padded) === size
    }
    const is = {
        id: x => matches(x, /^[0-9a-f]{32}$/),
        name: x => is.id(x) && !/^0+$/.test(x),
        u64: x => matches(x, /^(?:0|[1-9][0-9]{0,19})$/) && BigInt(x) < 1n << 64n,
        int: x => typeof x === "number",
        date: x => matches(x, /^(?:0|-?[1-9][0-9]{0,15})$/) && Math.abs(Number(x)) <= Number.MAX_SAFE_INTEGER,
        text: x => typeof x === "string",
        size: x => is.int(x) && isFileSize(x),
        bytes: count => x => typeof x === "string" && base64(x)?.length === count,
        list: (inner, most) => x => Array.isArray(x) && x.length <= most && x.every(y => fits(y, inner)),
    }
    const fits = (x, shape) => typeof shape === "function" ? shape(x) : isFields(x) && Object.entries(shape).every(([key, inner]) => {
        const name = key.replace("?", "")
        return name in x ? fits(x[name], inner) : name !== key
    })
    const FILE = { name: is.name, size: is.size, sha384: is.bytes(48), fid: is.id, fk: is.bytes(60) }
    const ENTRY = { id: is.id, file: FILE, name: is.text, kind: is.text, size: is.int, "created?": is.date, path: is.text, "note?": is.text, "motionOf?": is.id }
    const MANIFEST = { package: is.id, counter: is.u64, written: is.int, items: is.list(ENTRY, ENTRIES_MOST), "retired?": is.list({ name: is.id, at: is.int }, Infinity) }
    const LETTER = { text: is.text, "written?": is.int }

    // --- package.vlegacy ---

    /** What can be read without a key. Only the packageID and the counter are bound to the rest. */
    function readPackage(data) {
        need(data.length >= HEADER + 2 * 32, "size")
        need(same(data.subarray(0, 4), ascii("VLG1")), "magic")
        need(data[4] === 0 && data[5] === 1, "version")
        need(data[7] === 0, "header")
        let at = HEADER
        const sealed = [MANIFEST_MOST, LETTER_MOST].map(most => {
            need(data.length >= at + 4, "size")
            const size = u32(data, at)
            need(size >= 28 && size <= most + 28 && size <= data.length - at - 4, "size")
            at += 4 + size
            return data.subarray(at - size, at)
        })
        need(at === data.length, "size")
        return { option: data[6], package: data.slice(8, 24), counter: u64(data, 24), manifest: sealed[0], letter: sealed[1] }
    }

    /** `key`: the Legacy key from `secret`. The manifest, then the letter. */
    async function openPackage(data, key) {
        const file = readPackage(data), about = part => join(ascii("VLG1"), file.package, number64(file.counter), ascii(part))
        const own = await aes(key, file.package, "vault/v1/legacy-manifest")
        const manifest = parseJSON(await unseal(own, file.manifest, about("manifest")))
        need(fits(manifest, MANIFEST), "json")
        need(manifest.package === hex(file.package) && BigInt(manifest.counter) === file.counter, "input")
        for (const names of [manifest.items.map(x => x.id), [...manifest.items.map(x => x.file.name), ...(manifest.retired ?? []).map(x => x.name)]]) need(new Set(names).size === names.length, "duplicate")
        const letter = parseJSON(await unseal(own, file.letter, about("letter")))
        need(fits(letter, LETTER), "json")
        return { package: file.package, counter: file.counter, manifest, letter }
    }

    // --- Items ---

    /** The content of one item, as a list of pieces for a Blob. `stored`: a Blob with the item's file. `progress` gets a part of 1. */
    async function openItem(entry, stored, key, packageID, progress = () => {}) {
        const file = entry.file, fid = unhex(file.fid)
        need(stored.size === file.size, "size")
        need(stored.size <= FILE_MOST, "large")
        {
            const all = await stored.arrayBuffer()
            need(same(await sha("SHA-384", all), base64(file.sha384)), "checksum")
        }
        progress(0.3)
        const own = await aes(key, packageID, "vault/v1/legacy-content")
        const raw = await unseal(own, base64(file.fk), join(packageID, fid, ascii("legacy-fk")))
        const fk = await secret(raw)
        raw.fill(0)

        const bytes = async (from, to) => new Uint8Array(await stored.slice(from, to).arrayBuffer())
        const header = await bytes(0, STREAM_HEADER)
        need(header.length === STREAM_HEADER, "size")
        need(same(header.subarray(0, 4), ascii("VLT1")), "magic")
        need(header[4] === 0 && header[5] === 1, "version")
        need(header[6] === 0 && header[7] === 1, "algorithm")
        const zero = [...header.subarray(24, 28), ...header.subarray(36, 40)].every(b => b === 0), padded = Number(u64(header, 28))
        need(zero && padded > 0 && padded <= 2 ** 40 && padded % UNIT === 0, "header")
        need(same(header.subarray(8, 24), fid), "fileID")
        const mac = await derive(fk, fid, "vault/v1/stream-header", { name: "HMAC", hash: "SHA-384", length: 256 }, ["verify"])
        need(await subtle.verify("HMAC", mac, header.subarray(40), header.subarray(0, 40)), "mac")
        const count = Math.ceil(padded / CHUNK)
        need(stored.size === sizeOfFile(padded), "size")

        const content = await aes(fk, fid, "vault/v1/stream-content"), digest = await sha("SHA-384", header), pieces = []
        let length = 0, left = 0
        for (let i = 0; i < count; i++) {
            const isLast = i === count - 1 ? 1 : 0, start = STREAM_HEADER + i * (CHUNK + 16)
            const nonce = join(new Uint8Array(3), number64(i), Uint8Array.of(isLast)), about = join(digest, number64(i), Uint8Array.of(isLast))
            let plain = await decrypt(content, nonce, await bytes(start, Math.min(start + CHUNK + 16, stored.size)), about, "chunk")
            if (i === 0) {
                const said = u64(plain, 0)
                need(said <= BigInt(padded - 8), "length")
                length = left = Number(said)
                need(Math.ceil((length + 8) / UNIT) * UNIT === padded, "length")
                plain = plain.subarray(8)
            }
            const own = Math.min(left, plain.length)
            need(plain.subarray(own).every(b => b === 0), "padding")
            if (own > 0) pieces.push(plain.slice(0, own))
            left -= own
            progress(0.3 + 0.7 * (i + 1) / count)
        }
        need(length === entry.size, "length")
        return pieces
    }

    // --- key.vlegacykey ---

    function readKey(data) {
        need(data.length >= 24, "size")
        need(same(data.subarray(0, 4), ascii("VLK1")), "magic")
        need(data[4] === 0 && data[5] === 1, "version")
        need((data[6] === PASSPHRASE || data[6] === CLOUD) && data[7] === 0, "header")
        need(data.length === (data[6] === PASSPHRASE ? 112 : 56), "size")
        return { option: data[6], package: data.slice(8, 24), rest: data.slice(24) }
    }

    /** The bytes of the Legacy key. `argon2id`: from libsodium, see `sodiumArgon2id`. */
    async function openKey(data, packageID, passphrase, argon2id) {
        const file = readKey(data)
        need(same(file.package, packageID), "input")
        if (file.option === CLOUD) return file.rest
        const [memory, passes, lanes] = [16, 20, 24].map(at => u32(file.rest, at))
        // The limits come first, so that a hostile file can't take all of the memory.
        need(memory >= 64 * 1024 && memory <= 1 << 20 && passes >= 1 && passes <= 10 && lanes === 1, "parameters")
        const typed = passphraseBytes(passphrase ?? ""), hashed = await argon2id(typed, file.rest.slice(0, 16), memory, passes)
        const key = await subtle.importKey("raw", hashed, "AES-GCM", false, ["decrypt"])
        hashed.fill(0)
        typed.fill(0)
        return unseal(key, file.rest.subarray(28), join(packageID, ascii("legacy-pass")))
    }

    // The Unicode White_Space property. JavaScript's own \s has U+FEFF as well and lacks U+0085.
    const WHITE = /[\t-\r \u0085\u00a0\u1680\u2000-\u200a\u2028\u2029\u202f\u205f\u3000]+/
    function passphraseBytes(text) {
        need(!/[\ud800-\udfff]/u.test(text), "input")
        const parts = text.normalize("NFKC").split(WHITE).filter(Boolean)
        need(parts.length > 0, "input")
        return utf8("passphrase/v1\0" + parts.join(" "))
    }

    /** `sodium`: libsodium's module, ready. */
    const sodiumArgon2id = sodium => async (password, salt, memory, passes) => {
        const give = bytes => { const at = sodium._malloc(bytes.length); need(at, "memory"); sodium.HEAPU8.set(bytes, at); return at }
        const [typed, salted, out] = [give(password), give(salt), give(new Uint8Array(32))]
        try {
            // 64-bit numbers are BigInt here. The last number is Argon2id, version 1.3.
            const result = sodium._crypto_pwhash(out, 32n, typed, BigInt(password.length), salted, BigInt(passes), memory * 1024, sodium._crypto_pwhash_alg_argon2id13())
            need(result === 0, "memory")
            return sodium.HEAPU8.slice(out, out + 32)
        } finally {
            for (const [at, count] of [[typed, password.length], [salted, 16], [out, 32]]) { sodium.HEAPU8.fill(0, at, at + count); sodium._free(at) }
        }
    }

    /** The bytes of the Legacy key from the 24 words of the kit. `list`: the 2048 words. */
    async function wordsToKey(text, list) {
        const words = text.split(WHITE).filter(Boolean).map(word => word.toLowerCase()), places = words.map(word => list.indexOf(word))
        need(words.length === 24 && !places.includes(-1), "input")
        const bits = places.reduce((all, place) => all << 11n | BigInt(place), 0n)
        const raw = unhex(bits.toString(16).padStart(66, "0")), key = raw.slice(0, 32)
        need((await sha("SHA-256", key))[0] === raw[32], "checksum")
        return key
    }

    // --- A download from Apple or Google: files, and ZIP files in one part or several ---

    const matters = name => /\.(?:vlt|vlegacy|vlegacykey)$/.test(name)
    const DIRECTORY_MOST = 256 << 20, NAMES_MOST = 200_000, PACKAGES_MOST = 100

    /** What of a ZIP file can belong to a package. Nothing in it is trusted before the package itself has been opened. */
    async function readZip(zip) {
        const broken = condition => need(condition, "zip")
        const at = async (from, count) => {
            broken(from >= 0 && count >= 0 && from + count <= zip.size)
            return new Uint8Array(await zip.slice(from, from + count).arrayBuffer())
        }
        const two = (b, i) => view(b).getUint16(i, true), four = (b, i) => view(b).getUint32(i, true)
        const eight = (b, i) => { const n = view(b).getBigUint64(i, true); broken(n <= BigInt(zip.size)); return Number(n) }
        broken(zip.size >= 22)
        // The end can have a comment.
        const count = Math.min(zip.size, 22 + 65_535), tail = await at(zip.size - count, count)
        let end = count - 22
        while (end >= 0 && !(four(tail, end) === 0x06054b50 && end + 22 + two(tail, end + 20) <= count)) end--
        broken(end >= 0)
        let size = four(tail, end + 12), start = four(tail, end + 16)
        const place = zip.size - count + end
        if ((start === 0xffffffff || size === 0xffffffff || two(tail, end + 10) === 0xffff) && place >= 20) {
            const locator = await at(place - 20, 20)
            if (four(locator, 0) === 0x07064b50) {
                const large = await at(eight(locator, 8), 56)
                broken(four(large, 0) === 0x06064b50)
                ;[size, start] = [eight(large, 40), eight(large, 48)]
            }
        }
        broken(size <= DIRECTORY_MOST && start <= place && size <= place - start)
        const list = await at(start, size), found = []
        for (let i = 0; i + 46 <= list.length && four(list, i) === 0x02014b50;) {
            const flags = two(list, i + 8), method = two(list, i + 10), [name, extra, comment] = [28, 30, 32].map(n => two(list, i + n))
            broken(i + 46 + name + extra + comment <= list.length)
            const path = new TextDecoder().decode(list.subarray(i + 46, i + 46 + name)), values = { size: four(list, i + 24), packed: four(list, i + 20), header: four(list, i + 42) }
            const rest = list.subarray(i + 46 + name, i + 46 + name + extra)
            i += 46 + name + extra + comment
            if (!matters(path)) continue
            for (let j = 0; j + 4 <= rest.length && j + 4 + two(rest, j + 2) <= rest.length; j += 4 + two(rest, j + 2)) {
                if (two(rest, j) !== 1) continue
                let from = j + 4
                for (const key of ["size", "packed", "header"]) if (values[key] === 0xffffffff) {
                    broken(from + 8 <= j + 4 + two(rest, j + 2))
                    // An item can be larger than the ZIP file if somebody made it to do harm. Then it is refused here.
                    values[key] = key === "size" ? Number(view(rest).getBigUint64(from, true)) : eight(rest, from)
                    from += 8
                }
            }
            if (flags & 1 || !(method === 0 && values.size === values.packed || method === 8)) continue
            broken(found.length < NAMES_MOST)
            found.push({
                path, size: values.size, open: async () => {
                    const head = await at(values.header, 30)
                    broken(four(head, 0) === 0x04034b50)
                    const from = values.header + 30 + two(head, 26) + two(head, 28)
                    broken(from + values.packed <= zip.size)
                    const packed = zip.slice(from, from + values.packed)
                    if (method === 0) return packed
                    // Never more than what was announced, whatever is in there.
                    need(values.size <= FILE_MOST, "large")
                    const reader = packed.stream().pipeThrough(new DecompressionStream("deflate-raw")).getReader(), pieces = []
                    let done = 0
                    try {
                        for (let next; !(next = await reader.read()).done;) {
                            done += next.value.length
                            if (done > values.size) { reader.cancel().catch(() => {}); break }
                            pieces.push(next.value)
                        }
                    } catch { throw new Refused("zip") }
                    broken(done === values.size)
                    return new Blob(pieces)
                },
            })
        }
        return found
    }

    /**
     * `files`: what somebody chose, each `{path, file}` with a File or Blob. Finds every package, the newest first.
     * One that is damaged does not hide the others: `problem` says what was wrong if nothing was found, and `unread` names
     * what could not be read, as `{path, reason}`: something may be missing although another package was found.
     */
    async function look(files) {
        const pieces = [], items = new Map(), keys = [], packages = [], seen = new Set()
        let problem = null
        const unread = []
        for (const { path, file } of files) {
            if (/\.zip$/i.test(path)) { try { for (const piece of await readZip(file)) pieces.push(piece) } catch { problem ??= "zip"; unread.push({ path, reason: "zip" }) } }
            else if (matters(path)) pieces.push({ path, size: file.size, open: async () => file })
        }
        const all = async (piece, most) => {
            need(piece.size <= most, "size")
            return new Uint8Array(await (await piece.open()).arrayBuffer())
        }
        for (const piece of pieces) {
            const cut = piece.path.lastIndexOf("/") + 1, name = piece.path.slice(cut)
            piece.folder = piece.path.slice(0, cut)
            if (name.endsWith(".vlt")) {
                const known = name.slice(0, 32)
                if (is.id(known)) items.has(known) ? items.get(known).push(piece) : items.set(known, [piece])
            } else if (name.endsWith(".vlegacykey")) {
                if (keys.length < PACKAGES_MOST) try { const data = await all(piece, 1024); keys.push({ folder: piece.folder, data, ...readKey(data) }) } catch { /* Of no use. */ }
            } else packages.push(piece)
        }
        const found = []
        for (const piece of packages.slice(0, PACKAGES_MOST)) {
            try {
                const read = () => all(piece, HEADER + 2 * 32 + MANIFEST_MOST + LETTER_MOST), data = await read(), file = readPackage(data), mark = hex(await sha("SHA-256", data))
                if (seen.has(mark)) continue
                seen.add(mark)
                // Beside it, or in another part of the download.
                const near = keys.filter(key => same(key.package, file.package)).sort((a, b) => (b.folder === piece.folder) - (a.folder === piece.folder))
                // Not kept in memory: there can be many, and nobody has shown a key yet.
                found.push({ read, package: file.package, counter: file.counter, keys: near, hasPassphrase: near.some(x => x.option === PASSPHRASE), isOpenToAll: near.some(x => x.option === CLOUD) })
            } catch (e) {
                const reason = e.reason === "version" ? "newer" : "damaged"
                problem = problem === "newer" ? problem : reason
                unread.push({ path: piece.path, reason })
            }
        }
        found.sort((a, b) => a.counter < b.counter ? 1 : a.counter > b.counter ? -1 : 0)
        return { found, items, problem, unread }
    }

    /** One item of a package. A download can have its file twice: any whole one will do. */
    async function openFrom(entry, items, key, packageID, progress) {
        let problem = new Refused("missing")
        for (const piece of items.get(entry.file.name) ?? []) {
            try { need(piece.size === entry.file.size, "size"); return await openItem(entry, await piece.open(), key, packageID, progress) } catch (e) { problem = e }
        }
        throw problem
    }

    // --- Names on a disk ---

    const CONTROL = /[\u0000-\u001f\u007f-\u009f\u200e\u200f\u202a-\u202e\u2066-\u2069]/g
    const RESERVED = /^(?:con|prn|aux|nul|com[1-9]|lpt[1-9])$/i
    const sameName = name => name.normalize("NFC").toLowerCase().toUpperCase().toLowerCase().normalize("NFC")
    const sizeOf = text => utf8(text).length
    const last = new WeakMap()
    /** It never leaves its folder, hides, or replaces a file. `taken`: what is in the folder already. */
    function safeName(name, taken) {
        let letters = Array.from(name)
        if (letters.length > 400) letters = [...letters.slice(0, 200), ...letters.slice(-200)]
        let clean = letters.join("").replace(CONTROL, "_").replace(/[/\\:*?"<>|]/g, "_").replace(/^[ .]+|[ .]+$/g, "") || "file"
        if (RESERVED.test(clean.split(".")[0].trim())) clean = "_" + clean
        const dot = clean.lastIndexOf("."), hasEnd = dot >= 0 && sizeOf(clean.slice(dot + 1)) <= 16
        let stem = Array.from(hasEnd ? clean.slice(0, dot) : clean)
        const end = hasEnd ? clean.slice(dot) : ""
        while (sizeOf(stem.join("") + end) > 200) stem.pop()
        stem = stem.join("")
        let result = stem + end
        // A package can have thousands of one name: the next one begins where the last one ended.
        if (!last.has(taken)) last.set(taken, new Map())
        const first = sameName(result), known = last.get(taken)
        let n = known.get(first) ?? 1
        while (taken.has(sameName(result))) result = `${stem} ${++n}${end}`
        known.set(first, n)
        taken.add(sameName(result))
        return result
    }
    const ENDINGS = {
        "image/jpeg": "jpg", "image/png": "png", "image/gif": "gif", "image/webp": "webp", "image/heic": "heic", "image/heif": "heif", "image/avif": "avif", "image/tiff": "tiff", "image/bmp": "bmp",
        "video/mp4": "mp4", "video/quicktime": "mov", "video/webm": "webm", "video/3gpp": "3gp", "video/x-m4v": "m4v", "audio/mpeg": "mp3", "audio/mp4": "m4a", "audio/x-m4a": "m4a", "audio/aac": "aac", "audio/wav": "wav", "audio/x-wav": "wav",
        "application/pdf": "pdf", "text/plain": "txt", "text/csv": "csv", "text/rtf": "rtf", "application/rtf": "rtf", "text/vcard": "vcf", "application/json": "json", "application/zip": "zip", "application/epub+zip": "epub",
        "application/msword": "doc", "application/vnd.ms-excel": "xls", "application/vnd.ms-powerpoint": "ppt",
        "application/vnd.openxmlformats-officedocument.wordprocessingml.document": "docx", "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet": "xlsx", "application/vnd.openxmlformats-officedocument.presentationml.presentation": "pptx",
    }
    /** With the ending that another program needs. The moving part of a photo has the photo's own name, and is a film. */
    function fileName(entry) {
        const known = Object.hasOwn(ENDINGS, entry.kind) ? ENDINGS[entry.kind] : null, has = /\.(?=\d*[a-z])[a-z0-9]{1,5}$/i
        if (entry.motionOf) return `${entry.name.replace(has, "")}.${known ?? "mov"}`
        return known && !has.test(entry.name) ? `${entry.name}.${known}` : entry.name
    }
    /** For the page: nothing in a name may hide what it is. */
    const shown = name => name.replace(CONTROL, "\ufffd")

    /** The text of a note. `nameOf`: the name of an attached item, or undefined. */
    function noteText(bytes, nameOf = () => undefined) {
        need(bytes.length <= NOTE_MOST, "size")
        const note = parseJSON(bytes)
        need(Array.isArray(note.blocks), "json")
        let number = 0
        return note.blocks.filter(isFields).map(block => {
            number = block.t === "ol" ? number + 1 : 0
            if (block.t === "item") { const name = nameOf(block.item); return name === undefined ? "[An attached item that is not here]" : `[Attached: ${name}]` }
            const before = { p: "", h: "", li: "\u2022 ", ol: `${number}. `, check: block.done === true ? "[x] " : "[ ] " }
            if (!Object.hasOwn(before, block.t)) return "[Made with a newer Ownstow]"
            return before[block.t] + (Array.isArray(block.s) ? block.s : []).map(run => typeof run?.x === "string" ? run.x : "").join("")
        }).join("\n")
    }

    return { KIT, PASSPHRASE, CLOUD, NOTE, Refused, secret, readPackage, openPackage, openItem, readKey, openKey, sodiumArgon2id, wordsToKey, readZip, look, openFrom, safeName, sameName, fileName, shown, noteText, parseJSON, hex, unhex }
})()
