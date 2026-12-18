# Fremdkomponenten und Lizenzen

C-Connect selbst steht unter der MIT-Lizenz (siehe [LICENSE](LICENSE)). Mitgeliefert bzw. eingebaut
sind die folgenden fremden Komponenten. Alle Lizenzen sind mit MIT vereinbar; GPL-Code ist nicht enthalten.

Diese Datei wird mit `python3 packaging/third-party-notices.py` erzeugt.

## In der Oberfläche mitgeliefert (`ui/vendor/`)

### xterm.js und Fit-Addon – MIT-Lizenz

Dateien `ui/vendor/xterm.js`, `ui/vendor/xterm.css`, `ui/vendor/addon-fit.js` (unverändert),
Quelle: https://github.com/xtermjs/xterm.js

```
Copyright (c) 2017-2019, The xterm.js authors (https://github.com/xtermjs/xterm.js)
Copyright (c) 2014-2016, SourceLair Private Company (https://www.sourcelair.com)
Copyright (c) 2012-2013, Christopher Jeffrey (https://github.com/chjj/)

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in
all copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN
THE SOFTWARE.
```

### guacamole-common-js 1.5.0 – Apache License 2.0

Datei `ui/vendor/guacamole-common.min.js` (unverändert), Quelle: https://guacamole.apache.org/ ·
Lizenztext: [licenses/Apache-2.0.txt](licenses/Apache-2.0.txt)

NOTICE von Apache Guacamole:

```
Apache Guacamole
Copyright 2020 The Apache Software Foundation

This product includes software developed at
The Apache Software Foundation (https://www.apache.org/).
```

## Rust-Bibliotheken

Programm (`Cargo.lock`) und RDP/VNC-Modul `vm-remote` (`remote/Cargo.lock`) binden Crates von
https://crates.io unverändert ein (aufgeführt für alle Zielsysteme zusammen); ihre Lizenztexte liegen
den Quellpaketen bei. Bei Lizenzangaben mit „OR“ gilt für C-Connect jeweils die MIT- bzw. Apache-2.0-Variante.

Unter der Mozilla Public License 2.0 (dateibezogenes Copyleft) stehen cssparser, cssparser-macros, dtoa-short, option-ext, selectors. Sie werden unverändert verwendet; ihr Quelltext ist unter `https://crates.io/crates/<Name>` erhältlich (MPL-2.0, Abschnitt 3.2).

vm-remote enthält jpeg-encoder: This software is based in part on the work of the Independent JPEG Group.

### Programm (577 Crates)

- **MIT OR Apache-2.0** (348): aead, aes, aes-gcm, android-native-keyring-store, android_system_properties, anyhow, apple-native-keyring-store, arboard, argon2, async-broadcast, async-channel, async-executor, async-io, async-lock, async-process, async-recursion, async-signal, async-task, async-trait, atomic-waker, autocfg, base16ct, base64, base64ct, bcrypt-pbkdf, bit-set, bit-vec, bitflags, blake2, block-buffer, block-padding, blocking, blowfish, bs58, bumpalo, camino, cargo-platform, cargo_toml, cbc, cc, cesu8, cfg-expr, cfg-if, chacha20, chrono, cipher, cmake, cmov, concurrent-queue, const-oid, cookie, core-foundation, core-foundation-sys, core-graphics, core-graphics-types, cpubits, cpufeatures, crc32fast, crossbeam-channel, crossbeam-utils, crypto-bigint, crypto-common, crypto-primes, ctor, ctr, ctutils, curve25519-dalek-derive, dbus, delegate, der, deranged, des, digest, dirs, dirs-sys, displaydoc, downcast-rs, dtoa, dyn-clone, ecdsa, ed25519, elliptic-curve, embed_plist, enum_dispatch, enumflags2, enumflags2_derive, equivalent, erased-serde, errno, event-listener, event-listener-strategy, fastrand, fdeflate, ff, field-offset, find-msvc-tools, fixedbitset, flate2, fnv, foreign-types, foreign-types-macros, foreign-types-shared, form_urlencoded, futures, futures-channel, futures-core, futures-executor, futures-io, futures-lite, futures-macro, futures-sink, futures-task, futures-util, getrandom, ghash, glob, gloo-timers, group, half, hashbrown, heck, hermit-abi, hex, hex-literal, hkdf, hmac, html5ever, http, httparse, hybrid-array, iana-time-zone, iana-time-zone-haiku, ident_case, idna, idna_adapter, image, indexmap, inout, ipnet, itoa, jni, jni-sys, jni-sys-macros, jobserver, js-sys, json-patch, jsonptr, keccak, kem, keyboard-types, keyring, keyring-core, lazy_static, libappindicator, libappindicator-sys, libc, libdbus-sys, link-section, lock_api, log, markup5ever, md5, mime, ml-kem, module-lattice, muda, ndk, ndk-context, ndk-sys, num, num-bigint, num-complex, num-conv, num-integer, num-iter, num-rational, num-traits, once_cell, ordered-stream, p256, p384, p521, parking, parking_lot, parking_lot_core, password-hash, pbkdf2, pem-rfc7468, percent-encoding, petgraph, phc, pin-project-lite, piper, pkcs1, pkcs5, pkcs8, pkg-config, png, polling, poly1305, polyval, portable-atomic, portable-atomic-util, powerfmt, primefield, primeorder, proc-macro-crate, proc-macro2, quick-error, quote, rand, rand_core, ref-cast, ref-cast-impl, regex, regex-automata, regex-syntax, reqwest, rfc6979, rsa, rustc-hash, rustc_version, rustversion, salsa20, scopeguard, scrypt, sec1, secret-service, security-framework, security-framework-sys, semver, serde, serde-untagged, serde_bytes, serde_core, serde_derive, serde_derive_internals, serde_json, serde_repr, serde_spanned, serde_with, serde_with_macros, serdect, serialize-to-javascript, serialize-to-javascript-impl, servo_arc, sha1, sha2, sha3, shake, shared_library, shell-words, shlex, signal-hook-registry, signature, siphasher, smallvec, socket2, softbuffer, spki, sponge-cursor, ssh-cipher, ssh-encoding, ssh-key, stable_deref_trait, string_cache, string_cache_codegen, swift-rs, syn, system-deps, tao-macros, tauri, tauri-build, tauri-codegen, tauri-macros, tauri-plugin, tauri-plugin-clipboard-manager, tauri-plugin-dialog, tauri-plugin-fs, tauri-plugin-opener, tauri-runtime, tauri-runtime-wry, tauri-utils, tempfile, tendril, thiserror, thiserror-impl, time, time-core, time-macros, toml, toml_datetime, toml_edit, toml_parser, toml_writer, tray-icon, typeid, typenum, unicode-segmentation, universal-hash, url, utf8_iter, utf_types, uuid, version_check, wasm-bindgen, wasm-bindgen-futures, wasm-bindgen-macro, wasm-bindgen-macro-support, wasm-bindgen-shared, wasm-streams, web-sys, web-time, web_atoms, weezl, winapi, winapi-i686-pc-windows-gnu, winapi-x86_64-pc-windows-gnu, window-vibrancy, windows, windows-collections, windows-core, windows-future, windows-implement, windows-interface, windows-link, windows-native-keyring-store, windows-numerics, windows-result, windows-strings, windows-sys, windows-targets, windows-threading, windows-version, windows_aarch64_gnullvm, windows_aarch64_msvc, windows_i686_gnu, windows_i686_msvc, windows_x86_64_gnu, windows_x86_64_gnullvm, windows_x86_64_msvc, wl-clipboard-rs, wnaf, wry, x11rb, x11rb-protocol, zbus-secret-service-keyring-store, zeroize
- **MIT** (130): atk, atk-sys, block2, bytes, cairo-rs, cairo-sys-rs, cargo_metadata, cfb, cfg_aliases, combine, crunchy, darling, darling_core, darling_macro, dashmap, data-encoding, derive_more, derive_more-impl, dlopen2, dlopen2_derive, dom_query, embed-resource, endi, fax, filedescriptor, fs_extra, gdk, gdk-pixbuf, gdk-pixbuf-sys, gdk-sys, gdkwayland-sys, gdkx11, gdkx11-sys, gio, gio-sys, glib, glib-macros, glib-sys, gobject-sys, gtk, gtk-sys, gtk3-macros, http-body, http-body-util, hyper, hyper-util, ico, infer, is-docker, is-wsl, javascriptcore-rs, javascriptcore-rs-sys, libredox, memoffset, mio, new_debug_unreachable, nix, nom, objc2, objc2-encode, objc2-foundation, open, os_pipe, pango, pango-sys, phf, phf_codegen, phf_generator, phf_macros, phf_shared, plist, portable-pty, precomputed-hash, quick-xml, redox_syscall, redox_users, rfd, schemars, schemars_derive, simd-adler32, slab, soup3, soup3-sys, strsim, synstructure, tauri-winres, tiff, tokio, tokio-macros, tokio-util, tower, tower-http, tower-layer, tower-service, tracing, tracing-attributes, tracing-core, tree_magic_mini, try-lock, uds_windows, urlpattern, version-compare, vswhom, vswhom-sys, want, wayland-backend, wayland-client, wayland-protocols, wayland-protocols-wlr, wayland-scanner, wayland-sys, webkit2gtk, webkit2gtk-sys, webview2-com, webview2-com-macros, webview2-com-sys, winnow, winreg, x11, x11-dl, zbus, zbus_macros, zbus_names, zbus_utils, zcheapstr, zmij, zruntime, zvariant, zvariant_derive, zvariant_utils
- **MIT OR Apache-2.0 OR Zlib** (23): bytemuck, dispatch2, miniz_oxide, objc2-app-kit, objc2-cloud-kit, objc2-core-data, objc2-core-foundation, objc2-core-graphics, objc2-core-image, objc2-core-location, objc2-core-text, objc2-exception-helper, objc2-io-surface, objc2-quartz-core, objc2-ui-kit, objc2-uniform-type-identifiers, objc2-user-notifications, objc2-web-kit, raw-window-handle, static_vcruntime, tinyvec, zune-core, zune-jpeg
- **Unicode-3.0** (18): icu_collections, icu_locale_core, icu_normalizer, icu_normalizer_data, icu_properties, icu_properties_data, icu_provider, litemap, potential_utf, tinystr, writeable, yoke, yoke-derive, zerofrom, zerofrom-derive, zerotrie, zerovec, zerovec-derive
- **MIT OR Unlicense** (12): aho-corasick, byteorder, byteorder-lite, jiff, jiff-core, jiff-static, jiff-tzdb, jiff-tzdb-platform, memchr, same-file, walkdir, winapi-util
- **Apache-2.0** (8): gethostname, pageant, russh, russh-cryptovec, russh-sftp, russh-util, sync_wrapper, tao
- **Apache-2.0 WITH LLVM-exception OR Apache-2.0 OR MIT** (5): linux-raw-sys, rustix, wasi, wasip2, wit-bindgen
- **BSD-3-Clause** (5): alloc-no-stdlib, alloc-stdlib, curve25519-dalek, ed25519-dalek, subtle
- **MPL-2.0** (5): cssparser, cssparser-macros, dtoa-short, option-ext, selectors
- **Apache-2.0 OR BSD-3-Clause** (2): moxcms, pxfm
- **BSL-1.0** (2): clipboard-win, error-code
- **MIT OR Apache-2.0 OR BSD-2-Clause** (2): zerocopy, zerocopy-derive
- **MIT OR Apache-2.0 OR BSD-3-Clause** (2): num_enum, num_enum_derive
- **Zlib** (2): foldhash, zlib-rs
- **(MIT OR Apache-2.0) AND Unicode-3.0** (1): unicode-ident
- **Apache-2.0 AND MIT** (1): dpi
- **Apache-2.0 OR BSD-2-Clause** (1): serial2
- **Apache-2.0 OR CC0-1.0 OR MIT-0** (1): dunce
- **Apache-2.0 WITH LLVM-exception** (1): target-lexicon
- **BSD-3-Clause AND MIT** (1): brotli
- **ISC** (1): libloading
- **ISC AND (Apache-2.0 OR ISC)** (1): aws-lc-rs
- **ISC AND (Apache-2.0 OR ISC) AND Apache-2.0 AND MIT AND BSD-3-Clause AND (Apache-2.0 OR ISC OR MIT) AND (Apache-2.0 OR ISC OR MIT-0)** (1): aws-lc-sys
- **MIT OR Apache-2.0 OR 0BSD** (1): adler2
- **MIT OR Apache-2.0 OR BSD-1-Clause** (1): fiat-crypto
- **MIT OR Apache-2.0 OR LGPL-2.1-or-later** (1): r-efi
- **MIT OR BSD-3-Clause** (1): brotli-decompressor

### RDP/VNC-Modul vm-remote (305 Crates)

- **MIT OR Apache-2.0** (228): addchain, aead, aes, aes-gcm, aes-kw, anyhow, asn1-rs, asn1-rs-derive, asn1-rs-impl, async-recursion, atomic-polyfill, autocfg, base16ct, base64, base64ct, bit_field, bitflags, block-buffer, block-padding, bumpalo, cbc, cc, cfg-if, chacha20, cipher, cmake, cmov, const-oid, cpubits, cpufeatures, crc32fast, critical-section, crypto-bigint, crypto-common, crypto-mac, crypto-primes, ctr, ctutils, curve25519-dalek-derive, der, der-parser, der_derive, deranged, des, digest, displaydoc, ecdsa, ed25519, elliptic-curve, errno, fdeflate, ff, find-msvc-tools, flate2, form_urlencoded, futures, futures-channel, futures-core, futures-executor, futures-io, futures-macro, futures-sink, futures-task, futures-util, getrandom, ghash, group, hash32, heapless, hex, hkdf, hmac, http, httparse, hybrid-array, idna, idna_adapter, inout, ironrdp, ironrdp-async, ironrdp-bulk, ironrdp-cliprdr, ironrdp-connector, ironrdp-core, ironrdp-displaycontrol, ironrdp-dvc, ironrdp-error, ironrdp-graphics, ironrdp-input, ironrdp-pdu, ironrdp-session, ironrdp-svc, ironrdp-tls, ironrdp-tokio, iso7816, itoa, jobserver, js-sys, keccak, libc, libz-sys, lock_api, log, md-5, md4, minimal-lexical, num-bigint, num-conv, num-derive, num-integer, num-traits, oid, once_cell, p256, p384, p521, parking_lot, parking_lot_core, pbkdf2, pem-rfc7468, percent-encoding, picky, picky-asn1, picky-asn1-der, picky-asn1-x509, picky-krb, pin-project-lite, pin-utils, pkcs1, pkcs8, pkg-config, png, polyval, powerfmt, ppv-lite86, primefield, primeorder, proc-macro2, quote, rand, rand_chacha, rand_core, rc2, rfc6979, rsa, rustc_version, rustcrypto-ff, rustcrypto-ff_derive, rustcrypto-group, rusticata-macros, rustls-pki-types, rustversion, scopeguard, sec1, secrecy, semver, serde, serde_bytes, serde_core, serde_derive, serde_json, serdect, sha1, sha2, sha3, shlex, signal-hook-registry, signature, smallvec, socket2, spki, sponge-cursor, sspi, stable_deref_trait, syn, thiserror, thiserror-impl, time, time-core, time-macros, tls_codec, tls_codec_derive, tokio-rustls, tungstenite, typenum, universal-hash, url, utf8_iter, utf_types, uuid, vcpkg, version_check, vnc-rs, wasm-bindgen, wasm-bindgen-futures, wasm-bindgen-macro, wasm-bindgen-macro-support, wasm-bindgen-shared, widestring, winapi, winapi-i686-pc-windows-gnu, winapi-x86_64-pc-windows-gnu, windows, windows-collections, windows-core, windows-future, windows-implement, windows-interface, windows-link, windows-numerics, windows-registry, windows-result, windows-strings, windows-sys, windows-targets, windows-threading, windows_aarch64_gnullvm, windows_aarch64_msvc, windows_i686_gnu, windows_i686_gnullvm, windows_i686_msvc, windows_x86_64_gnu, windows_x86_64_gnullvm, windows_x86_64_msvc, winscard, x509-cert, zeroize, zeroize_derive
- **MIT** (26): async-dnssd, bitvec, bytes, data-encoding, fs_extra, funty, generic-array, mio, nom, radium, redox_syscall, simd-adler32, slab, spin, synstructure, tap, tokio, tokio-macros, tokio-stream, tokio-tungstenite, tokio-util, tracing, tracing-attributes, tracing-core, wyz, zmij
- **Unicode-3.0** (18): icu_collections, icu_locale_core, icu_normalizer, icu_normalizer_data, icu_properties, icu_properties_data, icu_provider, litemap, potential_utf, tinystr, writeable, yoke, yoke-derive, zerofrom, zerofrom-derive, zerotrie, zerovec, zerovec-derive
- **BSD-3-Clause** (4): curve25519-dalek, ed25519-dalek, subtle, x25519-dalek
- **ISC** (4): iso7816-tlv, libloading, rustls-webpki, untrusted
- **Apache-2.0** (3): cryptoki, cryptoki-sys, flagset
- **Apache-2.0 WITH LLVM-exception OR Apache-2.0 OR MIT** (3): wasi, wasip2, wit-bindgen
- **MIT OR Apache-2.0 OR BSD-2-Clause** (2): zerocopy, zerocopy-derive
- **MIT OR Apache-2.0 OR Zlib** (2): bytemuck, miniz_oxide
- **MIT OR Unlicense** (2): byteorder, memchr
- **(MIT OR Apache-2.0) AND IJG** (1): jpeg-encoder
- **(MIT OR Apache-2.0) AND Unicode-3.0** (1): unicode-ident
- **Apache-2.0 AND ISC** (1): ring
- **Apache-2.0 OR BSD-3-Clause** (1): yuv
- **Apache-2.0 OR CC0-1.0 OR MIT-0** (1): dunce
- **ISC AND (Apache-2.0 OR ISC)** (1): aws-lc-rs
- **ISC AND (Apache-2.0 OR ISC) AND Apache-2.0 AND MIT AND BSD-3-Clause AND (Apache-2.0 OR ISC OR MIT) AND (Apache-2.0 OR ISC OR MIT-0)** (1): aws-lc-sys
- **MIT OR Apache-2.0 OR 0BSD** (1): adler2
- **MIT OR Apache-2.0 OR BSD-1-Clause** (1): fiat-crypto
- **MIT OR Apache-2.0 OR ISC** (1): rustls
- **MIT OR Apache-2.0 OR LGPL-2.1-or-later** (1): r-efi
- **Unlicense** (1): async_io_stream
- **Zlib** (1): zlib-rs
