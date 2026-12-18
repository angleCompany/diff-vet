# templates

`diff-vet.yml` is this repository's own CI workflow: a Node 18/20/22 test matrix
plus a non-blocking dogfood run of `diff-vet` on each pull request.

It lives here rather than in `.github/workflows/` because the automation that
publishes this repository is not allowed to create workflow files. To enable CI,
copy it to `.github/workflows/diff-vet.yml` (GitHub web UI → *Add file*, or from
a machine with `workflows` permission) and commit.

Users of the tool do not need this file: `npx @anglecompany/diff-vet --init-action` writes an
equivalent workflow into your own repository.
