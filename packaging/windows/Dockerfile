# Werkzeuge, um den Windows-Installer (NSIS) unter Linux zu bauen (Cross-Compile mit cargo-xwin).
# Rust selbst kommt aus dem Home-Verzeichnis des Hosts (~/.cargo, ~/.rustup), siehe build-windows.sh.
FROM debian:trixie-slim
RUN apt-get update && apt-get install -y --no-install-recommends \
      clang lld llvm nsis nasm cmake ca-certificates curl pkg-config file osslsigncode \
    && rm -rf /var/lib/apt/lists/* \
    && for t in clang-cl lld-link llvm-lib llvm-rc llvm-ar; do \
         p=$(ls /usr/bin/$t-* 2>/dev/null | head -1); [ -e /usr/bin/$t ] || [ -z "$p" ] || ln -s "$p" /usr/bin/$t; done
# clang verhält sich als „clang-cl“, wenn es unter diesem Namen aufgerufen wird
RUN ln -sf /usr/lib/llvm-19/bin/clang /usr/bin/clang-cl
ENV PATH=/usr/lib/llvm-19/bin:$PATH
