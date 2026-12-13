output "app_url" {
  value = local.app_origin
}
output "api_url" {
  value = "https://${local.api_host}/v1"
}
output "google_redirect_uri" {
  value = "${local.auth_origin}/oauth2/idpresponse"
}
output "dynamodb_provisioned" {
  value = { rcu = local.total_reads, wcu = local.total_writes }
}

# All web settings are intended to be embedded in the public JS bundle.
output "github_repository_variables" {
  value = local.web_environment
}

output "github_production_variables" {
  value = {
    AWS_DEPLOY_ROLE_ARN   = one(aws_iam_role.github[*].arn)
    FLASH_GO_PROJECT      = cloudflare_pages_project.web.name
    CLOUDFLARE_ACCOUNT_ID = var.cloudflare_account_id
  }
}
