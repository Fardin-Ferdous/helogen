# Branch protection (set in GitHub settings, cannot be done from code)

Apply to `main` via Settings → Rules → Rulesets:

- [ ] Require a pull request before merging; at least **1 approving review** from CODEOWNERS (2 for `packages/ledger`, `apps/admin-app`, `.github/`)
- [ ] Dismiss stale approvals when new commits are pushed
- [ ] Require status checks to pass: `ci / test`, `ci / ui-audit`, `ci / typecheck`, `ci / policy`, `ci / gitleaks`, `ci / audit`, `ci / codeql`, `ci / semgrep`, `ci / container`
- [ ] Require branches to be up to date before merging
- [ ] Require signed commits
- [ ] Require linear history
- [ ] Block force pushes and deletion
- [ ] Do not allow bypass, including administrators
- [ ] Enable secret scanning and push protection (Settings → Code security)
- [ ] Enable Dependabot alerts and security updates
- [ ] Restrict who can create environments; require reviewers for the `production` environment
- [ ] Actions: allow only GitHub-authored and verified actions; set default workflow token to read-only
