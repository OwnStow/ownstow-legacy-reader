// The page. Everything that comes from a package reaches it as text only, never as HTML.
"use strict"
{
    const $ = id => document.getElementById(id)
    const list = JSON.parse($("words").textContent)
    const make = (kind, text, name) => { const one = document.createElement(kind); if (text !== undefined) one.textContent = text; if (name) one.className = name; return one }
    const show = (id, isThere = true) => { $(id).hidden = !isThere }
    const plural = (count, one) => `${count.toLocaleString()} ${one}${count === 1 ? "" : "s"}`
    const size = bytes => bytes < 1000 ? plural(bytes, "byte") : bytes < 1e6 ? `${Math.round(bytes / 1e3)} kB` : bytes < 1e9 ? `${(bytes / 1e6).toFixed(1)} MB` : `${(bytes / 1e9).toFixed(1)} GB`
    // Only what a browser shows as a picture, film or sound. Everything else can be saved, and is never opened here.
    const SHOWN = { "image/jpeg": "img", "image/png": "img", "image/gif": "img", "image/webp": "img", "image/heic": "img", "image/heif": "img", "image/avif": "img", "video/mp4": "video", "video/quicktime": "video", "video/webm": "video", "audio/mpeg": "audio", "audio/mp4": "audio", "audio/x-m4a": "audio", "audio/wav": "audio", "audio/aac": "audio" }
    const PROBLEMS = {
        nothing: "There is no Legacy package in it. Look for the “Ownstow Legacy” folder in the iCloud Drive or Google Drive part of the download, and choose all ZIP files together.",
        zip: "A ZIP file can’t be read, or is not whole. Try downloading it again.",
        damaged: "There is a Legacy package in it, but it is damaged. Try downloading it again, or look for a newer copy.",
        newer: "This package was made by a newer Ownstow. Get a newer version of this page, or use the Ownstow app.",
        wrong: "These words don’t open this package. Check that the page in front of you is a Legacy Kit and not a Recovery Kit, and that it belongs to this package. If they are right, look for a newer copy of the package.",
        typing: "These are not the 24 words of a Legacy Kit. One of them is mistyped or in the wrong place.",
        phrase: "This passphrase doesn’t open this package. Check capital letters and every word. If it is right, look for a newer copy of the package.",
        memory: "This browser has not enough memory for the passphrase. Close other pages and try again, or use another browser.",
        old: "This browser is too old, or doesn’t allow this page to decrypt. Try a current version of Safari, Chrome, Edge or Firefox.",
    }

    // Beside one that was found.
    const UNREAD = {
        zip: name => `“${name}” can’t be read, or is not whole. Download it again and choose all files once more, or something may be missing.`,
        damaged: name => `“${name}” is a package too, but it is damaged. It may be a newer copy: try downloading it again.`,
        newer: name => `“${name}” was made by a newer Ownstow, and this page can’t open it. It may be a newer copy: get a newer version of this page, or use the Ownstow app.`,
    }
    const mark = one => Legacy.hex(one.package)

    let look = null, chosen = null, opened = null, attached = null, key = null, isBusy = false, isStopped = false, shownItems = 0, address = null

    const say = text => { $("trouble").textContent = text ?? ""; show("trouble", !!text) }
    function progress(text, part) {
        show("working", text !== null)
        if (text !== null) $("working-text").textContent = text
        if (part === undefined) $("bar").removeAttribute("value"); else $("bar").value = part
    }
    /** One thing at a time. The browser draws what is said before a long one begins. */
    async function run(text, work, canStop = false) {
        if (isBusy) return
        isBusy = true
        isStopped = false
        say(null)
        progress(text)
        show("stop", canStop)
        const all = [...document.querySelectorAll("button, input, select, textarea")].filter(x => x.id !== "stop" && !x.disabled)
        for (const one of all) one.disabled = true
        await new Promise(done => setTimeout(done, 50))
        try { await work() } catch (e) { say(PROBLEMS[e.reason] ?? "That didn’t work. Nothing was lost. Try again.") } finally {
            for (const one of all) one.disabled = false
            progress(null)
            isBusy = false
        }
    }

    // 1. The package

    async function choose(files) {
        if (files.length === 0) return
        await run("Looking for the package…", async () => {
            for (const id of ["found", "unread", "several", "versions", "key", "inside"]) show(id, false)
            look = await Legacy.look(files.map(file => ({ path: file.webkitRelativePath || file.name, file })))
            if (look.found.length === 0) throw new Legacy.Refused(look.problem ?? "nothing")
            // Two vaults can have left one each. The newer one of them is no newer copy of the other.
            const all = [...new Set(look.found.map(mark))], newest = new Set(all.map(id => look.found.findIndex(one => mark(one) === id)))
            const name = (one, n) => `${all.length > 1 ? `Package ${all.indexOf(mark(one)) + 1}, version` : "Version"} ${one.counter}${newest.has(n) && look.found.length > all.length ? ", the newest" : ""}`
            $("version").replaceChildren(...look.found.map((one, n) => { const option = make("option", name(one, n)); option.value = n; return option }))
            $("unread").replaceChildren(...look.unread.slice(0, 20).map(({ path, reason }) => make("li", UNREAD[reason](Legacy.shown(path.split("/").slice(-2).join("/"))))))
            show("unread", look.unread.length > 0)
            show("several", all.length > 1)
            show("versions", look.found.length > 1)
            select(0)
        })
    }
    function select(n) {
        chosen = look.found[n]
        $("found").textContent = `Package found, version ${chosen.counter}.`
        for (const id of ["found", "key"]) show(id)
        show("inside", false)
        show("open-all", chosen.isOpenToAll)
        show("open-phrase", chosen.hasPassphrase)
    }
    // The same files can be chosen again.
    for (const id of ["folder", "zips"]) $(id).addEventListener("change", () => { const files = [...$(id).files]; $(id).value = ""; choose(files) })
    $("version").addEventListener("change", () => { say(null); select(Number($("version").value)) })

    // 2. The key

    // The kit numbers its words, and people write commas. Neither can be part of a word, and the checksum of the words still has to fit.
    const typedWords = () => $("words24").value.replace(/[\s\d.,;:]+/g, " ").trim()
    $("words24").addEventListener("input", () => { $("count").textContent = `${typedWords().split(" ").filter(Boolean).length} of 24 words` })

    async function open(raws, reason, isEach = false) {
        for (const raw of raws) {
            const own = await Legacy.secret(raw)
            raw.fill(0)
            // First the one that was chosen, then the newest of each of the others.
            const others = isEach ? look.found.filter((one, n) => mark(one) !== mark(chosen) && look.found.findIndex(x => mark(x) === mark(one)) === n) : []
            for (const one of [chosen, ...others]) try {
                opened = await Legacy.openPackage(await one.read(), own)
                key = own
                attached = new Map(opened.manifest.items.map(entry => [entry.id, Legacy.shown(entry.name)]))
                if (one !== chosen) { $("version").value = look.found.indexOf(one); select(look.found.indexOf(one)) }
                return inside()
            } catch (e) { if (!(e instanceof Legacy.Refused)) throw e }
        }
        throw new Legacy.Refused(reason)
    }
    const submit = (id, text, work) => $(id).addEventListener("submit", event => { event.preventDefault(); run(text, work) })
    submit("open-all", "Opening…", async () => {
        const raws = []
        for (const one of chosen.keys.filter(x => x.option === Legacy.CLOUD).slice(0, 3)) raws.push(await Legacy.openKey(one.data, chosen.package))
        await open(raws, "damaged")
    })
    submit("open-words", "Opening…", async () => {
        let raw
        try { raw = await Legacy.wordsToKey(typedWords(), list) } catch (e) { throw e instanceof Legacy.Refused ? new Legacy.Refused("typing") : e }
        await open([raw], "wrong", true)
    })
    submit("open-phrase", "Checking the passphrase. This is slow on purpose, and can take a minute.", async () => {
        try { await libsodium.ready } catch { throw new Legacy.Refused("old") }
        const argon2id = Legacy.sodiumArgon2id(libsodium)
        for (const one of chosen.keys.filter(x => x.option === Legacy.PASSPHRASE).slice(0, 3)) {
            let raw
            try { raw = await Legacy.openKey(one.data, chosen.package, $("phrase").value, argon2id) } catch (e) {
                // Another file may be the right one.
                if (e.reason === "tag") continue
                throw e.reason === "input" ? new Legacy.Refused("phrase") : e instanceof Legacy.Refused ? new Legacy.Refused(e.reason === "memory" ? "memory" : "damaged") : e
            }
            return open([raw], "damaged")
        }
        throw new Legacy.Refused("phrase")
    })

    // 3. What is inside

    const isNote = entry => entry.kind === Legacy.NOTE
    const isMissing = entry => !(look.items.get(entry.file.name) ?? []).some(piece => piece.size === entry.file.size)
    const folders = entry => entry.path.split("/").filter(Boolean).slice(0, 16)
    const nameOf = id => attached.get(id)
    const bytes = async blob => new Uint8Array(await blob.arrayBuffer())

    function inside() {
        const { manifest, letter } = opened
        $("words24").value = $("phrase").value = ""
        $("count").textContent = "0 of 24 words"
        for (const id of ["choose", "key"]) show(id, false)
        $("when").textContent = `Last updated ${new Date(manifest.written).toLocaleString()}, version ${opened.counter}`
        $("letter-text").textContent = letter.text
        show("letter", letter.text !== "")
        const gone = manifest.items.filter(isMissing).length
        $("missing").textContent = `${plural(gone, "item")} could not be recovered: the files are not in this download. If it came in several parts, choose all of them.`
        show("missing", gone > 0)
        $("items").replaceChildren()
        $("saved").replaceChildren()
        shownItems = 0
        if (manifest.items.length === 0) $("items").append(make("li", "There are no items, only what is above."))
        show("save-all", manifest.items.length > 0 || letter.text !== "")
        more()
        show("inside")
        $("inside").scrollIntoView()
    }
    function more() {
        const items = opened.manifest.items
        for (const entry of items.slice(shownItems, shownItems + 200)) $("items").append(row(entry))
        shownItems += 200
        show("more", shownItems < items.length)
    }
    function row(entry) {
        const line = make("li"), name = make("div", undefined, "name"), title = make("span", Legacy.shown(entry.motionOf ? Legacy.fileName(entry) : entry.name)), about = [isNote(entry) ? "Note" : size(entry.size)]
        title.dir = "auto"
        if (folders(entry).length > 0) about.unshift(Legacy.shown(folders(entry).join(" / ")))
        name.append(title, make("span", about.join(", "), "muted small"))
        if (entry.note) { const note = make("span", Legacy.shown(entry.note), "small"); note.dir = "auto"; name.append(note) }
        line.append(name)
        if (isMissing(entry)) { line.append(make("span", "This item could not be recovered", "warning small")); return line }
        const act = (text, work) => { const button = make("button", text, "quiet"); button.type = "button"; button.setAttribute("aria-label", `${text} ${Legacy.shown(entry.name)}`); button.addEventListener("click", work); line.append(button) }
        if (isNote(entry) || SHOWN[entry.kind]) act("Show", () => run("Opening…", () => view(entry)))
        act("Save", () => run("Opening…", async () => { const file = await content(entry); if (file) give(file.blob, Legacy.safeName(file.name, new Set())) }))
        return line
    }

    /** The content as an ordinary file. A note becomes text. Null, and the page says so, if it can't be opened. */
    async function content(entry, report = say) {
        try {
            const blob = new Blob(await Legacy.openFrom(entry, look.items, key, opened.package, part => progress($("working-text").textContent, part)), { type: "application/octet-stream" })
            return isNote(entry) ? { name: entry.name + ".txt", blob: new Blob([Legacy.noteText(await bytes(blob), nameOf)], { type: "text/plain;charset=utf-8" }) } : { name: Legacy.fileName(entry), blob }
        } catch (e) {
            report(e.reason === "large" ? `“${Legacy.shown(entry.name)}” is too large for this page. The Ownstow app opens it.` : `This item could not be recovered: ${Legacy.shown(entry.name)}`)
            return null
        }
    }
    async function view(entry) {
        const file = await content(entry)
        if (!file) return
        let one
        if (isNote(entry)) { one = make("pre", await file.blob.text()); one.dir = "auto" } else {
            one = make(SHOWN[entry.kind])
            address = URL.createObjectURL(new Blob([file.blob], { type: entry.kind }))
            one.addEventListener("error", () => { $("show-inside").replaceChildren(make("p", "This browser can’t show it. Save it, and open it with another program.")) })
            if (SHOWN[entry.kind] === "img") one.alt = Legacy.shown(entry.name); else one.controls = true
            one.src = address
        }
        $("show-name").textContent = Legacy.shown(entry.name)
        $("show-inside").replaceChildren(one)
        $("show").showModal()
    }
    $("show").addEventListener("close", () => { $("show-inside").replaceChildren(); if (address) URL.revokeObjectURL(address); address = null })
    $("show-close").addEventListener("click", () => $("show").close())
    $("more").addEventListener("click", more)
    $("close").addEventListener("click", () => location.reload())
    $("stop").addEventListener("click", () => { isStopped = true })

    function give(blob, name) {
        const link = make("a"), url = URL.createObjectURL(blob)
        link.href = url
        link.download = name
        document.body.append(link)
        link.click()
        link.remove()
        // The address stays until the page is closed: a browser can ask first, and nobody knows when it is done.
    }

    // Everything: into a folder if the browser can, otherwise as ZIP files.

    /** Each folder once, under a name that nothing else in it has. The path that belongs to an item. */
    function names() {
        const taken = new Map([["", new Set()]]), known = new Map()
        const next = (name, folder) => Legacy.safeName(name, taken.get(folder))
        return (path, name) => {
            let at = "", inside = []
            for (const part of path) {
                const id = JSON.stringify([at, part])
                if (!known.has(id)) { const own = next(part, at), full = at + own + "/"; known.set(id, [own, full]); taken.set(full, new Set()) }
                const [own, full] = known.get(id)
                inside.push(own)
                at = full
            }
            return [...inside, next(name, at)]
        }
    }
    async function saveAll(write) {
        const items = opened.manifest.items, place = names(), failed = []
        let saved = 0, inRow = 0, end = null
        // One that this browser refuses to write must not keep the others back.
        const keep = async (path, blob, name) => {
            try { await write(path, blob); inRow = 0; return true } catch (e) {
                failed.push(`It could not be written: ${Legacy.shown(name)}`)
                if (e.name === "QuotaExceededError") end = "There is not enough room there."; else if (++inRow >= 20) end = "Nothing can be written there any more."
                return false
            }
        }
        if (opened.letter.text) await keep(place([], "Letter.txt"), new Blob([opened.letter.text], { type: "text/plain;charset=utf-8" }), "Letter.txt")
        for (const [n, entry] of items.entries()) {
            if (isStopped || end) break
            progress(`Saving ${(n + 1).toLocaleString()} of ${items.length.toLocaleString()}…`)
            const file = await content(entry, text => failed.push(text))
            if (!file) continue
            if (await keep(place(folders(entry), file.name), file.blob, file.name)) saved++
        }
        return { saved, failed, end }
    }
    function report({ saved, failed, end }, where) {
        const all = opened.manifest.items.length
        $("saved").replaceChildren(make("p", `${isStopped ? "Stopped. " : end ? end + " " : ""}${saved.toLocaleString()} of ${plural(all, "item")} saved${where && " " + where}.`))
        if (failed.length > 0) {
            const list = make("ul", undefined, "warning")
            for (const text of failed.slice(0, 500)) list.append(make("li", text))
            if (failed.length > 500) list.append(make("li", `And ${plural(failed.length - 500, "more item")}.`))
            $("saved").append(list)
        }
    }
    async function toFolder(top) {
        let own, name
        // Never into a folder that is there already.
        for (let n = 1; ; n++) {
            name = n === 1 ? "Ownstow Legacy" : `Ownstow Legacy ${n}`
            let isThere = true
            try { await top.getDirectoryHandle(name) } catch (e) { if (e.name === "NotFoundError") isThere = false; else if (e.name !== "TypeMismatchError") throw e }
            if (!isThere) { own = await top.getDirectoryHandle(name, { create: true }); break }
        }
        report(await saveAll(async (path, blob) => {
            let folder = own
            for (const part of path.slice(0, -1)) folder = await folder.getDirectoryHandle(part, { create: true })
            const place = await folder.getFileHandle(path.at(-1), { create: true })
            let file = null
            try { file = await place.createWritable(); await file.write(blob); await file.close() } catch (e) {
                await file?.abort().catch(() => {})
                // An empty one would look like something that was saved.
                await folder.removeEntry(path.at(-1)).catch(() => {})
                throw e
            }
        }), `in the new folder “${name}”`)
    }
    async function toZips() {
        let zip = new ZipWriter(), count = 0
        const end = isLast => { if (zip.count === 0) return; count++; give(zip.blob(), isLast && count === 1 ? "Ownstow Legacy.zip" : `Ownstow Legacy ${count}.zip`); zip = new ZipWriter() }
        const result = await saveAll(async (path, blob) => {
            if (zip.count > 0 && (zip.size + blob.size > 500e6 || zip.count >= 60_000)) end(false)
            await zip.add(path.join("/"), blob)
        })
        end(true)
        report(result, count === 0 ? "" : count === 1 ? "in one ZIP file. Look for it in your downloads" : `in ${plural(count, "ZIP file")}. Your browser may have stopped some of them, so check that all ${count} are in your downloads`)
    }
    $("save-all").addEventListener("click", async () => {
        if (isBusy) return
        let top = null
        // It has to be asked for right after the click.
        if (window.showDirectoryPicker) try { top = await window.showDirectoryPicker({ mode: "readwrite" }) } catch (e) { if (e.name === "AbortError") return }
        await run("Saving…", () => top ? toFolder(top) : toZips(), true)
    })

    /** An ordinary ZIP file without compression. Its checksum is for finding mistakes, it protects nothing. */
    class ZipWriter {
        #parts = []
        #list = []
        size = 0
        count = 0
        static #table = Uint32Array.from({ length: 256 }, (_, n) => { for (let k = 0; k < 8; k++) n = n & 1 ? 0xedb88320 ^ n >>> 1 : n >>> 1; return n })
        static async #sum(blob) {
            let sum = 0xffffffff
            for (let at = 0; at < blob.size; at += 1 << 24) for (const byte of await bytes(blob.slice(at, at + (1 << 24)))) sum = ZipWriter.#table[(sum ^ byte) & 255] ^ sum >>> 8
            return ~sum >>> 0
        }
        static #numbers(...all) {
            const out = new DataView(new ArrayBuffer(all.reduce((n, [, count]) => n + count, 0)))
            let at = 0
            for (const [value, count] of all) { if (count === 4) out.setUint32(at, value, true); else out.setUint16(at, value, true); at += count }
            return out.buffer
        }
        async add(path, blob) {
            const name = new TextEncoder().encode(path), sum = await ZipWriter.#sum(blob)
            // Version 2.0, names in UTF-8, stored, 1 January 1980.
            const common = [[20, 2], [0x0800, 2], [0, 2], [0, 2], [0x21, 2], [sum, 4], [blob.size, 4], [blob.size, 4], [name.length, 2], [0, 2]]
            this.#list.push(ZipWriter.#numbers([0x02014b50, 4], [20, 2], ...common, [0, 2], [0, 2], [0, 2], [0, 4], [this.size, 4]), name)
            this.#parts.push(ZipWriter.#numbers([0x04034b50, 4], ...common), name, blob)
            this.size += 30 + name.length + blob.size
            this.count++
        }
        blob() {
            const list = new Blob(this.#list)
            return new Blob([...this.#parts, list, ZipWriter.#numbers([0x06054b50, 4], [0, 2], [0, 2], [this.count, 2], [this.count, 2], [list.size, 4], [this.size, 4], [0, 2])], { type: "application/zip" })
        }
    }

    if (!globalThis.crypto?.subtle || typeof DecompressionStream === "undefined" || !Object.hasOwn) { say(PROBLEMS.old); show("choose", false) }
}
