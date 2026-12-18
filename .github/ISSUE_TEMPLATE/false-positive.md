---
name: False positive
about: diff-vet flagged code that is actually fine
title: "[false positive] <rule id>: <one line>"
labels: false-positive
---

**Rule id**
<!-- e.g. silent-deletion/guard -->

**Minimal diff that reproduces it**
```diff
<!-- a git diff of a scratch repo is perfect; shorter is better -->
```

**Why this is fine**
<!-- what the code actually does, and what the tool misunderstood -->

**diff-vet version and Node version**
<!-- npx @anglecompany/diff-vet --version ; node -v -->

**Command used**
<!-- e.g. npx @anglecompany/diff-vet --base origin/main --format json -->
