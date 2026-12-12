# Provenance

This folder is a vendored, unmodified copy of the **unslop** skill.

| | |
|---|---|
| Work | unslop, the `skills/unslop` folder of the upstream repository |
| Author | Damir Sokolovsky ([@heydamir](https://x.com/heydamir)) |
| Source | <https://github.com/heydamir/unslop> |
| Version | commit `8091f22aaf303843caf45528541f746b4767e3de` (2026-12-04). Upstream publishes no tags. |
| Upstream tree | `skills/unslop` is git tree `caa4a8f64b538616a2e1cf37505f419195efc27e` (17 files) |
| Licence | [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/). The full text is in [LICENSE](LICENSE). |
| Changes | None. The 17 upstream files are byte-identical. `LICENSE`, copied from the upstream repository root, and this file were added beside them. |

## Credit

The licence asks for credit to Damir Sokolovsky and a link back to the upstream repository. Keep the credit paragraph at the top of `SKILL.md`, this file and `LICENSE` in any copy.

Work produced with the skill carries this line in its report or pull request description:

> The polish pass follows the unslop skill by Damir Sokolovsky (CC BY 4.0).

## Keeping the copy unmodified

Do not edit the files in this folder. An edited file is an adaptation, and the licence requires adaptations to say what changed. Cue2Code's own rules for running the skill live in [`../ui-polish/`](../ui-polish/SKILL.md).

To update, replace the 17 files with the `skills/unslop` folder of a newer upstream commit, copy that commit's `LICENSE`, then change the version and tree above and the row in `tools/generate-third-party-notices.mjs` (which writes `THIRD-PARTY-NOTICES.md`).

To check the copy, compare blob hashes with upstream:

```sh
git ls-files -s .agents/skills/unslop | grep -v -e LICENSE -e PROVENANCE.md
gh api "repos/heydamir/unslop/git/trees/caa4a8f64b538616a2e1cf37505f419195efc27e?recursive=1" \
  --jq '.tree[] | select(.type == "blob") | "\(.mode) \(.sha) \(.path)"'
```
