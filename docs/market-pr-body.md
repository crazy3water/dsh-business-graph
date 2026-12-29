# The pull request, ready to paste

The branch is already pushed to the fork. Opening the pull request is the
only thing left, and it is one page.

## The link

<https://github.com/awesome-dsh-plugin/awesome-dsh-plugin/compare/main...crazy3water:awesome-dsh-plugin:add/crazy3water-dsh-business-graph>

Open it while logged in as `crazy3water`. The page shows the one added file
and a **Create pull request** button.

Check the two dropdowns before creating it:

| Field | Value |
| --- | --- |
| base repository | `awesome-dsh-plugin/awesome-dsh-plugin` |
| base branch | `main` |
| compare branch | `crazy3water/awesome-dsh-plugin` → `add/crazy3water-dsh-business-graph` |

## The title

```
Add crazy3water/dsh-business-graph
```

## The body

```
Adds `dsh-business-graph`: it turns a code repository into a graph of
business rules, each with the file and line it was read from, and lets the
agent look them up and see what is still unrecorded. The plugin is
published on npm (`dsh-business-graph@0.1.0`) and its `package.json`
declares the `dsh.bundle` manifest.
```

## What the pull request contains

Exactly one file, one line of change per field:

```
A  data/plugins/crazy3water__dsh-business-graph.yml
```

The generated READMEs are not part of it — the list rebuilds them on `main`
after the merge.

## When the gate will pass

The repository was created on 2026-12-28 at 14:05:54 UTC, and the list
requires it to be at least one day old. Until **2026-12-29 14:05:54 UTC
(22:05:54 Beijing)** the "Submission gate" check is red with a message that
says the repository is too young — that is the clock, not a judgement.

Two ways past it:

- open the pull request after 22:06 Beijing and the first run passes, or
- open it now, and after 22:06 Beijing press **Re-run failed jobs** on the
  red check.

The list re-runs the gate on its own every six hours as well, so the red
clears without help; the re-run button just makes it happen on your clock.
