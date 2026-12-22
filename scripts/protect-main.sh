#!/usr/bin/env bash
# Apply standard main branch protection once the repository is Public (or on GitHub Pro).
set -euo pipefail

REPO="${1:-stveshawn1/kywoo-os}"

echo "Applying main branch protection to ${REPO}..."
gh api -X PUT "repos/${REPO}/branches/main/protection" \
  --input - <<'JSON'
{
  "required_status_checks": {
    "strict": true,
    "contexts": ["verify"]
  },
  "enforce_admins": false,
  "required_pull_request_reviews": {
    "dismiss_stale_reviews": true,
    "required_approving_review_count": 0
  },
  "restrictions": null,
  "allow_force_pushes": false,
  "allow_deletions": false
}
JSON

echo "Done! main branch is now protected on ${REPO}."
