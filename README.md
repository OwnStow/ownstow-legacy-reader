# Ownstow Legacy Reader

Someone left you a folder called **Ownstow Legacy**. This page opens it, on a computer, in a browser. You don't need the Ownstow app, an account or the internet.

## If you want to open a package

1. Download **`legacy-reader.html`** from the **Releases** of this project, and only from there or through a link on ownstow.com. A false copy could steal the words.
2. If you can, compare its checksum, a kind of fingerprint of the file (see below). If this means nothing to you, somebody who knows computers can do it in a minute.
3. Double-click the file. It opens in your browser. You can switch off the internet first if you like.
4. Choose the "Ownstow Legacy" folder, or the ZIP files that you got from Apple or Google, all parts together.
5. Type the 24 words from the printed Legacy Kit, or the passphrase that they left you. Some packages were left without a key and open right away.

You can then read the letter, look at the photos, films and notes, and save everything.

**Nobody from Ownstow will ever ask you for the 24 words or the passphrase.** We can't open a package without them either.

### Comparing the checksum

The result has to be the same as in `legacy-reader.html.sha384`.

- **Mac:** open Terminal and enter `shasum -a 384 ~/Downloads/legacy-reader.html`
- **Windows:** open Command Prompt and enter `certutil -hashfile "%USERPROFILE%\Downloads\legacy-reader.html" SHA384`
- **Linux:** `sha384sum ~/Downloads/legacy-reader.html`

### What it can't do

- It can't open a package that was locked with a key if you don't have that key. Nobody can.
- A single file above 1 GiB can't be opened here. Use the Ownstow app for it.
- It shows notes itself, and photos, films and sound if your browser can. Many browsers can't show photos in the iPhone's HEIC format. Everything else can be saved and opened with another program.
- The page is in English.

## Why the source is public

You type the key to somebody's private papers into this page. You should be able to check what it does with it, or ask somebody who can. And it has to work even if Ownstow no longer exists.

- **One file, nothing to load, nothing sent.** The page has a rule that the browser enforces: only the scripts in the file run, and they can't load anything or open a connection (`connect-src 'none'`). Browsers have no rule against going to another address, so `build.py` refuses code that would do it. You can also just switch off the internet.
- **What you read is what runs.** The scripts here are plain JavaScript, put into the page letter for letter. Nothing is compiled or shortened. Only libsodium comes as its makers built it.
- **No encryption of our own.** Everything is the browser's Web Crypto, except Argon2id for passphrases, which is libsodium's official build, unchanged.

It has not been examined by an outside company.

| File | What it is |
|---|---|
| `legacy-reader.html` | The finished page |
| `format.js` | Reads and decrypts the package |
| `page.html`, `page.css`, `page.js` | What you see |
| `libsodium-sumo.js` | libsodium.js 0.9.0, with libsodium 1.0.23 inside, from the npm package `libsodium-sumo` |
| `bip39-english.txt` | The 2,048 words that the 24 are taken from |
| `build.py` | Puts these into the one file |
| `LICENSES.txt` | The licenses of what comes from others |
| `test/` | Tests, with made-up packages |

## Building and testing it yourself

You need Python 3.9 or later, and Node.js 22.2 or later for the tests.

```bash
python3 build.py --check       # the finished page is exactly what these files make
node test/test.js              # samples, ZIP files, and hostile input
node test/test_chrome.js       # the page in Chrome; give the path of Edge or another Chrome if you like
node test/test_firefox.js      # the page in Firefox; needs geckodriver
swift test/test_page.swift     # the page in Safari's engine, on a Mac
```

The packages, words and passphrases in `test/` are made up. They open nothing real.

## Found a mistake?

If somebody could misuse it, please don't open a public issue. See [SECURITY.md](SECURITY.md).

## License

[Apache License 2.0](LICENSE). You may use, change and share the code. The license doesn't cover the name Ownstow: if you publish a changed version, give it another name, so that nobody takes it for ours. What comes from others has [licenses of its own](LICENSES.txt).
