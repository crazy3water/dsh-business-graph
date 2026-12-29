# The market submission

The DSH plugin market is the list of plugins a user browses before installing
one. This file is everything that is needed to put `dsh-business-graph` in it,
kept next to the code it describes so the two cannot drift apart.

The list itself lives in
[awesome-dsh-plugin/awesome-dsh-plugin](https://github.com/awesome-dsh-plugin/awesome-dsh-plugin);
the rules below are the ones that apply to this plugin, and the guide they
come from is that repository's `contributing.md`.

## The entry

The whole submission is **one file**, `data/plugins/crazy3water__dsh-business-graph.yml`,
whose content is [`market-entry.yml`](market-entry.yml) in this directory. Copy
it there; do not edit the generated READMEs.

| Field | Value | Why |
| --- | --- | --- |
| `url` | `https://github.com/crazy3water/dsh-business-graph` | The repository as GitHub shows it. |
| `name` | `crazy3water/dsh-business-graph` | The link text: `owner/repo`. |
| `category` | `agi` | It gives the agent a capability — the business rules of the repository it is working in — and an evidence discipline, next to `dsh-reqtrace` (requirement-to-evidence) and `dsh-cog-runtime` (task evidence). |
| `description.en` | one line, ends with a period | What the plugin does, checked against the code by the reviewer. |
| `description.zh` | one line | Optional, but the list is bilingual and a maintainer would otherwise write it for us. |
| `icon` | `assets/icon-180.png` | A 180×180 raster on GitHub, which is what the marketplace draws. |

No `tarball` field yet — the plugin is published on npm, so it installs from
the registry. See "Later" below for when to add one.

## What is already true

- **`dsh.bundle` manifest** — `package.json` declares `dsh.bundle.patch`
  pointing at `cordis.patch.yml` in the repository root, and the `dsh.client`
  manifest for the browser half. This is what the submission gate checks
  first; a plugin that declares only `dsh.client` is not installable.
- **Published on npm** — `dsh-business-graph@0.1.0`, with `repository` in its
  `package.json` pointing at this repository, so the list links the two
  automatically and shows the download count.
- **Real code** — the repository is the plugin: nine agent tools, fifteen IPC
  routes, a sidebar panel, and the tests that hold them.

## What is still open

**One thing: the pull request.** Everything else the list asks for is true of
this repository today.

- The **`dsh-plugin` topic** is on `crazy3water/dsh-business-graph` and on
  `crazy3water/business-graph` (set on 2026-12-29).
- The **`dsh.bundle` manifest** is declared in `package.json` and is what the
  gate fetches from the repository's own raw file — it is there today.
- The plugin is **published on npm**, so the list resolves the package
  automatically: it reads the repository's `package.json`, finds
  `dsh-business-graph` on the registry and checks that the package's
  `repository` points back at this repository. Both are true.
- **The repository must be one day old.** It was created on 2026-12-28 at
  14:05:54 UTC (22:05:54 Beijing), so the pull request can be opened after
  **2026-12-29 14:05:54 UTC (22:05:54 Beijing)**. The check is automatic and
  it is not a judgement — it only filters out repositories created minutes
  before the pull request. It re-runs by itself, so a pull request opened
  too early is not thrown away: it clears when the day is up.

## The pre-check, run on this machine

The list's own checks were run against this entry on 2026-12-28, with the
market repository checked out next to it and the entry copied to
`data/plugins/crazy3water__dsh-business-graph.yml`:

| Check | Result |
| --- | --- |
| `node scripts/generate-readme.mjs` | 17,894 entries regenerated in both locales, the new row in each |
| `validateEntries()` from `scripts/lib/entries.mjs` | 0 problems across all 17,894 entries |
| `node --test scripts/*.test.mjs` (the seven token-free suites CI runs) | 61 pass, 0 fail |
| `npx awesome-lint` | 390 warnings and 1 error — **the same counts without the entry**, so the entry adds neither (the one error is the local checkout not being a GitHub repository) |
| `SKIP_PUBLISH_CHECKS=1 node scripts/build-site.mjs` | exit 0, 17,894 rows × 2 locales |

What cannot be run here is `scripts/check-submission.mjs`, the gate that walks
the GitHub API: it needs `GITHUB_TOKEN`, and it checks that the repository
declares a `dsh.bundle` manifest, is not archived and is at least one day old.
The first two are true and were verified against the live repository; the
third is a date, and it is the only thing between this entry and a pull
request.



## How to submit

```bash
# 1. fork the list on GitHub, then clone your fork
git clone git@github.com:<your-user>/awesome-dsh-plugin.git
cd awesome-dsh-plugin

# 2. branch
git checkout -b add/crazy3water-dsh-business-graph

# 3. copy the entry
mkdir -p data/plugins
cp /path/to/dsh-business-graph/docs/market-entry.yml \
   data/plugins/crazy3water__dsh-business-graph.yml

# 4. check it the way the CI checks it
npm ci && node scripts/generate-readme.mjs

# 5. commit and push
git add data/plugins/crazy3water__dsh-business-graph.yml
git commit -m "Add crazy3water/dsh-business-graph"
git push origin add/crazy3water-dsh-business-graph
```

Step 4 is the local pre-check: it runs the same entry validation CI runs and
exits non-zero when something is wrong, so a filename or URL mistake shows up
on the machine instead of as a red cross.

The pull request itself is described below, under "The pull request".

### The same thing without a terminal

The list's repository can be forked and edited in the browser; no git, no
token, no clone. It is the same submission.

**1.** Open <https://github.com/awesome-dsh-plugin/awesome-dsh-plugin> and press
**Fork**. GitHub creates `crazy3water/awesome-dsh-plugin`.

**2.** In your fork, go to
<https://github.com/crazy3water/awesome-dsh-plugin/tree/main/data/plugins>
and press **Add file → Create new file**.

**3.** Type the file name exactly — two underscores between the owner and the
repository, because the list reads files by that name and a single underscore
would leave the entry invisible:

```
crazy3water__dsh-business-graph.yml
```

**4.** Paste the content of [`market-entry.yml`](market-entry.yml) — the same
seven lines:

```yaml
url: https://github.com/crazy3water/dsh-business-graph
name: crazy3water/dsh-business-graph
category: agi
description:
  en: Turns a code repository into a graph of business rules, each with the file and line it was read from, and lets the agent look them up and see what is still unrecorded.
  zh: 把代码仓库变成一张业务规则图：每条规则都记着它来自哪个文件的哪一行，智能体可以查，也能看见还有哪些没记下来。
icon: https://raw.githubusercontent.com/crazy3water/dsh-business-graph/main/assets/icon-180.png
```

**5.** Scroll down, write a commit message ("Add crazy3water/dsh-business-graph")
and press **Commit changes**.

**6.** GitHub offers "Create pull request" right there. The base repository must
be `awesome-dsh-plugin/awesome-dsh-plugin` and the base branch `main` —
that is the default when you forked it. Write the title
"Add crazy3water/dsh-business-graph", paste the body from "The pull
request" below, and press **Create pull request**.

The generated READMEs are not part of the pull request: the list rebuilds them
on `main` after the merge.

## Later

Two additions are worth making once they are true, each one a small commit on
the same branch:

- **A `tarball` field** — attach the published package to a GitHub release
  and point at it with
  `tarball: https://github.com/crazy3water/dsh-business-graph/releases/download/v0.1.0/dsh-business-graph-0.1.0.tgz`.
  The marketplace then offers a prebuilt download instead of a build from
  source. Keep the filename version-free if the URL uses `latest/download/`;
  a version in the filename is fine when the tag is pinned, as above.

  The exact bytes of that release are the ones npm serves, so they are
  already on disk:

  ```bash
  # ~/Downloads/dsh-business-graph-0.1.0.tgz
  # sha1 2ae093acd5cc588fb3702a0ab85c67d399fb54df
  gh release create v0.1.0 \
      --repo crazy3water/dsh-business-graph \
      --title "v0.1.0" \
      --notes "The published plugin. npm: dsh-business-graph@0.1.0" \
      ~/Downloads/dsh-business-graph-0.1.0.tgz
  ```

  Then add one line to the entry file and commit it to the same branch:

  ```yaml
  tarball: https://github.com/crazy3water/dsh-business-graph/releases/download/v0.1.0/dsh-business-graph-0.1.0.tgz
  ```

- **`screenshots.json`** in the repository root, listing one to eight images
  the marketplace shows as an App Store gallery. Paths are relative to the
  file and may not leave the plugin's directory. Without it the marketplace
  falls back to the images in the README.

## The pull request

The entry file is the submission; the generated READMEs are rebuilt on the
list's `main` after the merge, so the branch carries the `.yml` and nothing
else. The pull request body can be short — the file is the submission:

> Adds `dsh-business-graph`: it turns a code repository into a graph of
> business rules, each with the file and line it was read from, and lets the
> agent look them up and see what is still unrecorded. The plugin is
> published on npm (`dsh-business-graph@0.1.0`) and its `package.json`
> declares the `dsh.bundle` manifest.

```bash
# with the GitHub CLI
gh pr create --repo awesome-dsh-plugin/awesome-dsh-plugin \
  --base main --head add/crazy3water-dsh-business-graph \
  --title "Add crazy3water/dsh-business-graph" \
  --body "Adds dsh-business-graph: it turns a code repository into a graph of business rules, each with the file and line it was read from, and lets the agent look them up and see what is still unrecorded. The plugin is published on npm (dsh-business-graph@0.1.0) and its package.json declares the dsh.bundle manifest."
```

