# Third-party notices

Project Manager's own code is under the MIT license in [`LICENSE`](LICENSE). It is built from the open-source inputs below, each of which keeps its own license. This file records the ones whose license asks for a notice, or whose terms a user of the app should know about.

## Code copied into the repo

| Input | License | Where |
|---|---|---|
| [Hubble](https://github.com/bholmesdev/hubble.md) by Ben Holmes: the editor core, the core and commands packages, EditorView and the search palette, copied at commit `c08f9e4` | MIT, © 2026 Ben Holmes | [`packages/editor`](packages/editor/LICENSE) and [`packages/editor-ui`](packages/editor-ui/LICENSE), each with Hubble's `LICENSE` |
| [T3 Code](https://github.com/pingdotgg/t3code) by T3 Tools Inc.: its Base UI primitives and standalone chat components, copied at commit `54edf6af` (v0.1.18) | MIT, © 2026 T3 Tools Inc. | [`packages/chat-ui`](packages/chat-ui/LICENSE), with T3's `LICENSE` |
| [MingCute icons](https://github.com/Richard9394/MingCute), via `@iconify-json/mingcute` 1.2.7 | [Apache-2.0](https://www.apache.org/licenses/LICENSE-2.0) | `packages/editor-ui/src/icons.tsx`, generated once from the icon set's data |

### MingCute icons: Apache-2.0 notice

The icon data in `packages/editor-ui/src/icons.tsx` is from MingCute, copyright MingCute Design (Richard9394), and is used under the Apache License, Version 2.0. You may obtain a copy of the License at <https://www.apache.org/licenses/LICENSE-2.0>. Unless required by applicable law or agreed to in writing, software distributed under the License is distributed on an "AS IS" BASIS, WITHOUT WARRANTIES OR CONDITIONS OF ANY KIND, either express or implied. The icons are unmodified apart from being wrapped as React components.

## npm dependencies that need a mention

| Package | License | Notes |
|---|---|---|
| `ical.js` 2.2.1 | [MPL-2.0](https://www.mozilla.org/en-US/MPL/2.0/) | Used unmodified, at runtime, to read calendar data. MPL-2.0 is file-level copyleft: if any of its own files is ever edited, that file stays under MPL-2.0 and its source must be made available. The app's code that calls it is unaffected. |
| `@anthropic-ai/claude-agent-sdk` 0.3.337 | Proprietary: © Anthropic PBC, all rights reserved | Not open source. Use is subject to Anthropic's legal agreements at <https://code.claude.com/docs/en/legal-and-compliance>. The MIT license on this repo does not and cannot cover it: anyone who builds or distributes the app is bound by Anthropic's terms for that part. |

## All npm dependencies, by license

From `pnpm licenses list` over the 613 installed packages (2026-12-23). Every license is permissive apart from the two rows above.

| License | Count | Examples |
|---|---|---|
| MIT | 512 | React, Electron, Tiptap, Excalidraw, dockview, xterm, node-pty, tsdav, zod |
| ISC | 49 | lucide-react, yaml |
| Apache-2.0 | 23 | sherpa-onnx-node, parts of mermaid |
| BSD-3-Clause | 11 | highlight.js, diff |
| MIT OR Apache-2.0 | 3 | the three IronCalc packages |
| MPL-2.0 | 3 | `ical.js` (runtime); `lightningcss` and its darwin-arm64 binary (build time only, via Tailwind) |
| MPL-2.0 OR Apache-2.0 | 1 | dompurify, via mermaid |
| Other permissive | 11 | BSD-2-Clause, 0BSD, Unlicense, BlueOak-1.0.0, CC0-1.0, CC-BY-4.0, MIT AND Zlib (pako) |
| Proprietary | 1 | `@anthropic-ai/claude-agent-sdk` |

pnpm reports `khroma` as Unknown; its license file is MIT.

## Downloaded at runtime, not shipped

The local voice model is [Kokoro v1.0](https://github.com/k2-fsa/sherpa-onnx/releases), fetched from the sherpa-onnx GitHub release by `apps/desktop/src/main/localVoiceModel.ts` on first use of Read aloud. Kokoro is Apache-2.0. The repo does not redistribute it; each user downloads it.
