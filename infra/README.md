# Flash Go infrastructure

Nothing in the local workflow publishes artifacts, changes DNS, or requires an AWS account. Run commands from the checkout root. The project intentionally keeps generated binaries, credentials, plans and Terraform state out of Git.

## Local repository integration

Requirements: Docker Compose, curl 7.75+ with SigV4, jq, Bash and the Go toolchain specified by `backend/go.mod`. The emulator listens on loopback only and is **in-memory**: stopping the container loses the test data. Do not point this setup at a real table.

```sh
docker compose -f infra/compose.yaml up -d
infra/scripts/init-dynamodb.sh
(cd backend && DYNAMODB_TEST_ENDPOINT=http://127.0.0.1:8000 go test -count=1 -run TestDynamoLocal -v ./internal/store)
(cd backend && FLASH_GO_DEV_AUTH=1 DYNAMODB_TABLE=flash-go DYNAMODB_ENDPOINT=http://127.0.0.1:8000 go run ./cmd/server)
# When done:
docker compose -f infra/compose.yaml down
```

For the [standalone DynamoDB Local JAR](https://docs.aws.amazon.com/amazondynamodb/latest/developerguide/DynamoDBLocal.DownloadingAndRunning.html) instead of Docker, start it in an isolated development environment using `-sharedDb -inMemory -disableTelemetry` and configure `DYNAMODB_LOCAL_PORT` if not 8000. The initializer uses dummy credentials exclusively, is safe to rerun, checks both GSIs, enables TTL and refuses to drop an incompatible table. The schema in `dynamodb.json` is also consumed by Terraform.

## Build and verify without deploying

Use Go from `backend/go.mod`, Python 3.9+, and Terraform 1.10+ (1.x). Run with a clean Go environment. Check in the provider lock, **not** the provider binaries.

```sh
infra/scripts/build-lambdas.sh
infra/scripts/test-release.sh
terraform -chdir=infra/terraform fmt -check -recursive
terraform -chdir=infra/terraform init -backend=false -input=false -lockfile=readonly
terraform -chdir=infra/terraform validate
```

The build script cross-compiles `cmd/lambda`, `cmd/maintenance` and `cmd/presignup` as Linux/arm64 with no CGO, no local path, build ID or VCS metadata. Each archive in `infra/build/` contains only an executable `bootstrap` with a deterministic timestamp. It checks the ELF architecture and archive sizes and prints the SHA-256 digests. Keep the source, Go, Python and zlib versions fixed to compare builds. Rebuild after changing Go code.

## Production prerequisites (operator only)

* Use a dedicated account without competing reserved capacity, a Cloudflare-managed zone you own and have checked for existing `api`, `app` and `media` records, and a globally unique Pages/Cognito project name. The project uses **Pages Direct Upload** with production branch `main`, not an auto-deploying Pages Git integration. Only the approved Actions release can publish a new site build through this workflow.
* Use an AWS deployment role and set `CLOUDFLARE_API_TOKEN` through secure tooling with narrowly scoped R2, Pages and DNS permissions. Never commit credentials. Create a Google OAuth web client with redirect URI `https://<project_name>.auth.ap-southeast-1.amazoncognito.com/oauth2/idpresponse`. The Cognito client redirects to `https://app.<domain>/auth/callback`; the frontend uses authorization code with PKCE and no client secret. The personal allowlist is required unless the operator deliberately sets `open_registration=true` with an empty list. Lite with Google is the default. Email OTP is not enabled: it requires a separate pool/client policy, email configuration and cost review. Do **not** set any dev auth bypass in Lambda or Pages.
* In **ap-southeast-1**, create AWS Systems Manager Parameter Store **Standard SecureString** values under `/flash-go/`. Use the default SSM encryption key unless separately configuring a customer-managed key and permissions. Keep secrets outside command history. Configure `GOOGLE_CLIENT_SECRET` and `ORIGIN_VERIFY` (at least 32 random URL-safe characters) before planning. Before use, also set `AES_KEY` (base64 of exactly 32 random bytes; back it up securely and do not rotate without re-encrypting existing keys), `WORKERS_AI_TOKEN`, and optional `PEXELS_API_KEY`. Set `R2_ACCESS_KEY_ID` and `R2_SECRET_ACCESS_KEY` for a credential restricted to object read/write on the two provisioned buckets before testing uploads or exports. If these credentials are only available after bucket creation, recycle the API Lambda execution environments after setting the parameters. Runtime secrets are read on cold start.
* **Protect Terraform state and all plans.** Although the runtime AES and R2 secrets are not read by Terraform, CloudFront and the Cognito Google provider require values that enter Terraform state. Configure private, encrypted, locked state and restrict access before any plan/apply. Do not publish state, plan files, screenshots containing headers, or debug logs. Use a fresh plan and a coordinated Lambda refresh when rotating the origin header.
* Copy `infra/terraform/terraform.tfvars.example` to ignored `infra/terraform/terraform.tfvars` and replace all placeholders. After building the Lambda artifacts and choosing a secure state backend, initialize Terraform with the backend enabled, validate and review a plan before authorizing any changes. The stack is for a **new** deployment; reconcile existing names through state import or a separate account first. A real apply creates public DNS entries and a public API, starts the scheduled purge, and can incur charges. The website needs a separate Direct Upload release. Never run it as an unreviewed test.

## Runtime boundaries and release checks

Singapore hosts the Go functions, Cognito, DynamoDB and the 02:15 Asia/Ho_Chi_Minh daily maintenance schedule. ACM for CloudFront is in us-east-1. The scheduler can invoke only the maintenance Lambda. Only that Lambda can enumerate the configured Cognito pool. The API has no DynamoDB Scan permission. The Pre Sign-up function has logs only.

The Lambda URL uses the specified `NONE` mode behind CloudFront with an origin header, not IAM OAC. The pinned AWS provider adds the required URL invoke permissions. This blocks unauthorized data access in the application, **not** raw invocation cost. Check that direct URL requests without the header are rejected and that CloudFront passes the Bearer and device-session headers without caching. Check PKCE sign-in, rejection of uninvited addresses, and cross-origin preflight from the app only.

Only approved media is published through `media.<domain>`; anyone with such a URL can view it. Keep R2's development URLs disabled. The separate private bucket has no custom domain; temporary `pending/` uploads and `exports/` backups are subject to one-day lifecycle policies including multipart cleanup. Expiry processing is asynchronous; short-lived signed URLs control access before deletion. Verify an uploaded image, private export and login before inviting users. Test a due Trash purge on disposable data, including restore and media reference accounting. The separate R2 orphan sweep is disabled by default; review candidates and recovery procedures before setting `enable_r2_gc=true`.

**Cost constraints are not a guarantee.** The table reserves 10/10 + 8/8 + 7/7 = 25 RCU and 25 WCU, leaving no account headroom under the spec's allowance. Neither autoscaling nor paid backups are enabled. The USD 1 AWS actual-cost alert is delayed, account-wide, and not a spending limit. Check the [DynamoDB](https://aws.amazon.com/dynamodb/pricing/provisioned/), [Cognito](https://aws.amazon.com/cognito/pricing/), [Lambda](https://aws.amazon.com/lambda/pricing/), [CloudFront](https://aws.amazon.com/cloudfront/pricing/), [R2](https://developers.cloudflare.com/r2/pricing/) and [Workers AI](https://developers.cloudflare.com/workers-ai/platform/pricing/) allowances for the deployment account. Both buckets share storage and operation allowances. Monitor traffic, logs, object growth, KMS/SSM requests, DNS/domain costs and optional upstream services separately; the AWS alert does not cover third parties.

## GitHub Actions: CI and manual releases

[Flash Go](../.github/workflows/flash-go.yml) runs on pushes and pull requests. Neither event deploys. CI runs Go vet and race tests with a disposable DynamoDB Local container, checks the API contract, builds the three ARM64 packages, exercises the publishing script with a fake AWS CLI, validates Terraform without a backend, and runs frontend lint, type checks, Vitest, Chromium end-to-end tests and a production build. Successful build jobs attach `web-dist` and `lambda-arm64` for three days. PRs need no cloud credentials. All third-party actions use full commit SHAs.

For deployments, finish provisioning separately, then configure **all** of the following in GitHub before dispatching:

1. Protect `main` with required reviews and both CI checks. Review workflow, dependency-lock and deployment script changes as privileged code. Create the **production** environment, limit deployment branches to **main** only, and require a reviewer. The environment restriction is essential because GitHub's environment-based OIDC subject does not include the branch.
2. In AWS, configure the GitHub OIDC provider with URL `https://token.actions.githubusercontent.com` and audience `sts.amazonaws.com`. To create the narrow release role, set Terraform `enable_github_deployer=true` after the environment restrictions are in place. The default [immutable subject](https://docs.github.com/en/actions/reference/security/oidc) matches this repository's numeric owner and repo IDs, not any matching name. For a fork, set `github_repository_identity` to its own `owner@owner_id/repository@repo_id` value. Do not replace the trust condition with a wildcard. The role can inspect configuration and update code for exactly three existing functions; it cannot create IAM or infrastructure.
3. Copy the non-secret `github_repository_variables` Terraform output into **repository Actions variables**: `VITE_API_BASE_URL`, `VITE_COGNITO_CLIENT_ID`, `VITE_COGNITO_DOMAIN`, `VITE_COGNITO_REDIRECT_URI`. They are public values embedded in the frontend, not secrets. OTP stays off. Never put private OAuth, provider, AWS or application keys under a `VITE_` prefix.
4. Copy `github_production_variables` into **production environment variables**: `AWS_DEPLOY_ROLE_ARN`, `FLASH_GO_PROJECT` (same project prefix for Pages and Lambda), and `CLOUDFLARE_ACCOUNT_ID`. Store only a scoped Cloudflare token with **Pages Edit** on the target account as the environment **secret** `CLOUDFLARE_PAGES_TOKEN`. Do not reuse the provisioning token. AWS authentication uses a 15-minute OIDC session, never static keys.
5. Once the workflow exists on the default branch, select **Actions → Flash Go → Run workflow → main**, explicitly check **Publish** and approve the protected jobs after reviewing the commit. An unchecked dispatch only verifies. Publication requires the tip of protected `main`, and the run checks this again after each approval. If a second approval is requested, verify the SHA is unchanged. Lambda code updates use revision guards and verify the new hashes. Only then does a **separate** runner without AWS/OIDC access upload that same run's tested web bundle via pinned Wrangler. No Terraform apply or database migration runs.

Terraform uses the local ZIPs for initial provisioning. The release workflow owns subsequent code changes; the Lambda resources ignore `source_code_hash` drift. A multi-function deployment is **not atomic**: on partial failure, inspect the run and rerun the same approved main revision (it skips identical Lambda code), or revert the change through a reviewed new main commit and dispatch it. A typical CI run does not test live credentials, actual provider billing, Google redirects, DNS propagation or deployment.
