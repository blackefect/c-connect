#!/usr/bin/env python3
"""Erzeugt THIRD-PARTY-NOTICES.md: mitgelieferte Fremdkomponenten und die Lizenzen aller Rust-Crates.

Aufruf (im Repo, nach Abhängigkeits-Updates erneut): python3 packaging/third-party-notices.py
Liest Cargo.lock beider Workspaces über `cargo metadata` (alle Zielplattformen).
"""
import collections, json, os, subprocess

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
PRODUCT = json.load(open(os.path.join(ROOT, "tauri.conf.json"), encoding="utf-8"))["productName"]

XTERM_LICENSE = """Copyright (c) 2017-2019, The xterm.js authors (https://github.com/xtermjs/xterm.js)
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
THE SOFTWARE."""

GUAC_NOTICE = """Apache Guacamole
Copyright 2020 The Apache Software Foundation

This product includes software developed at
The Apache Software Foundation (https://www.apache.org/)."""


def crates(workspace):
    meta = json.loads(subprocess.run(["cargo", "metadata", "--format-version", "1", "--locked"],
                                     cwd=os.path.join(ROOT, workspace), capture_output=True, text=True,
                                     check=True).stdout)
    used = {n["id"] for n in meta["resolve"]["nodes"]}
    out = {}
    for p in meta["packages"]:
        if p["source"] is None or p["id"] not in used:
            continue
        out[p["name"]] = normalize(p.get("license") or "siehe Lizenzdatei des Pakets")
    return out


def normalize(lic):
    """„MIT/Apache-2.0“, „Apache-2.0 OR MIT“ usw. einheitlich schreiben, damit sie zusammen gruppiert werden."""
    lic = " ".join(lic.replace("/", " OR ").split())
    if "(" in lic or " AND " in lic or " WITH " in lic:
        return lic
    order = ["MIT", "Apache-2.0"]
    return " OR ".join(sorted(lic.split(" OR "), key=lambda t: (order.index(t) if t in order else 2, t)))


def section(title, pkgs):
    groups = collections.defaultdict(set)
    for name, lic in pkgs.items():
        groups[lic].add(name)
    lines = [f"### {title} ({len(pkgs)} Crates)", ""]
    for lic, names in sorted(groups.items(), key=lambda kv: (-len(kv[1]), kv[0])):
        lines.append(f"- **{lic}** ({len(names)}): " + ", ".join(sorted(names)))
    return "\n".join(lines)


main, remote = crates("."), crates("remote")
mpl = sorted(n for n, l in {**main, **remote}.items() if "MPL" in l and "OR" not in l)
doc = f"""# Fremdkomponenten und Lizenzen

{PRODUCT} selbst steht unter der MIT-Lizenz (siehe [LICENSE](LICENSE)). Mitgeliefert bzw. eingebaut
sind die folgenden fremden Komponenten. Alle Lizenzen sind mit MIT vereinbar; GPL-Code ist nicht enthalten.

Diese Datei wird mit `python3 packaging/third-party-notices.py` erzeugt.

## In der Oberfläche mitgeliefert (`ui/vendor/`)

### xterm.js und Fit-Addon – MIT-Lizenz

Dateien `ui/vendor/xterm.js`, `ui/vendor/xterm.css`, `ui/vendor/addon-fit.js` (unverändert),
Quelle: https://github.com/xtermjs/xterm.js

```
{XTERM_LICENSE}
```

### guacamole-common-js 1.5.0 – Apache License 2.0

Datei `ui/vendor/guacamole-common.min.js` (unverändert), Quelle: https://guacamole.apache.org/ ·
Lizenztext: [licenses/Apache-2.0.txt](licenses/Apache-2.0.txt)

NOTICE von Apache Guacamole:

```
{GUAC_NOTICE}
```

## Rust-Bibliotheken

Programm (`Cargo.lock`) und RDP/VNC-Modul `vm-remote` (`remote/Cargo.lock`) binden Crates von
https://crates.io unverändert ein (aufgeführt für alle Zielsysteme zusammen); ihre Lizenztexte liegen
den Quellpaketen bei. Bei Lizenzangaben mit „OR“ gilt für {PRODUCT} jeweils die MIT- bzw. Apache-2.0-Variante.
{"" if not mpl else chr(10) + "Unter der Mozilla Public License 2.0 (dateibezogenes Copyleft) stehen " + ", ".join(mpl) + ". Sie werden unverändert verwendet; ihr Quelltext ist unter `https://crates.io/crates/<Name>` erhältlich (MPL-2.0, Abschnitt 3.2)." + chr(10)}
{"" if "jpeg-encoder" not in remote else "vm-remote enthält jpeg-encoder: This software is based in part on the work of the Independent JPEG Group." + chr(10)}
{section("Programm", main)}

{section("RDP/VNC-Modul vm-remote", remote)}
"""
open(os.path.join(ROOT, "THIRD-PARTY-NOTICES.md"), "w", encoding="utf-8").write(doc)
print(f"THIRD-PARTY-NOTICES.md: {len(main)} + {len(remote)} Crates, MPL-2.0: {', '.join(mpl) or '–'}")
