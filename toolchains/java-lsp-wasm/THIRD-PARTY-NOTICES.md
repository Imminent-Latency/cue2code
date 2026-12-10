# Third-Party Notices (`@cue2code/java-lsp-wasm`)

`@cue2code/java-lsp-wasm` compiles OpenJDK 25 `javac` (`jdk.compiler`) and Cue2Code's Java Language Server front-end into WasmGC via TeaVM 0.14.1, paired with a stripped OpenJDK 25 `java.base` API signature archive (`jdk25-api-stubs.bin`).

## Components & Licenses

1. **TeaVM `0.14.1` & `teavm-javac` Shims**
   - **License**: `Apache-2.0`
   - **Upstream**: <https://github.com/konsoletyper/teavm>, <https://github.com/konsoletyper/teavm-javac>, <https://github.com/Vsprocessing/teavm-javac>
   - **Notes**: `Patches.java`, `FileData.java`, `FileManagerImpl.java`, `ArchiveReader.java`, `ArchiveBuilder.java`, `TURLClassLoader.java`, and `TNormalizer.java` are adapted from `Vsprocessing/teavm-javac` (`Apache-2.0`, Copyright Alexey Andreev).

2. **OpenJDK 25 `jdk.compiler` & `java.base` API Stubs**
   - **License**: `GPL-2.0-only WITH Classpath-exception-2.0`
   - **Upstream**: <https://github.com/openjdk/jdk25u> (commit `6c48f4ed707bf0b15f9b6098de30db8aae6fa40f`) & Eclipse Temurin 25 (`java.base`)
   - **Notes**: `java-lsp.wasm` and `jdk25-api-stubs.bin` embed `javac` and `java.base` API signatures from OpenJDK 25 under GPL v2 with the Classpath Exception.

3. **ASM (`org.ow2.asm:asm:9.8`)**
   - **License**: `BSD-3-Clause`
   - **Upstream**: <https://gitlab.ow2.org/asm/asm>
