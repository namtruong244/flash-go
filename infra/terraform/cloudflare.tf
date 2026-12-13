# Only validated, published media is reachable by URL. Neither original
# uploads nor exports/backups should ever have a public bucket domain.
resource "cloudflare_r2_bucket" "media" {
  account_id    = var.cloudflare_account_id
  name          = "flash-go-media"
  location      = "apac"
  storage_class = "Standard"
  lifecycle {
    prevent_destroy = true
  }
}

resource "cloudflare_r2_bucket" "private" {
  account_id    = var.cloudflare_account_id
  name          = "flash-go-media-private"
  location      = "apac"
  storage_class = "Standard"
  lifecycle {
    prevent_destroy = true
  }
}

resource "cloudflare_r2_custom_domain" "media" {
  account_id  = var.cloudflare_account_id
  zone_id     = var.cloudflare_zone_id
  bucket_name = cloudflare_r2_bucket.media.name
  domain      = local.media_host
  min_tls     = "1.2"
  enabled     = true
}

resource "cloudflare_r2_bucket_lifecycle" "private" {
  account_id  = var.cloudflare_account_id
  bucket_name = cloudflare_r2_bucket.private.name
  rules = [for prefix in ["exports/", "pending/"] : {
    id         = "expire-${trimsuffix(prefix, "/")}-after-one-day"
    enabled    = true
    conditions = { prefix = prefix }
    delete_objects_transition = {
      condition = { type = "Age", max_age = 86400 }
    }
    abort_multipart_uploads_transition = {
      condition = { type = "Age", max_age = 86400 }
    }
  }]
}

resource "cloudflare_r2_bucket_cors" "media" {
  account_id  = var.cloudflare_account_id
  bucket_name = cloudflare_r2_bucket.media.name
  rules = [{
    allowed = {
      origins = [local.app_origin]
      methods = ["GET", "HEAD"]
      headers = ["Range"]
    }
    expose_headers  = ["ETag", "Content-Length", "Content-Range"]
    max_age_seconds = 600
  }]
}

resource "cloudflare_r2_bucket_cors" "private" {
  account_id  = var.cloudflare_account_id
  bucket_name = cloudflare_r2_bucket.private.name
  rules = [{
    allowed = {
      origins = [local.app_origin]
      methods = ["PUT", "GET", "HEAD"]
      headers = ["Content-Type", "Content-Length", "x-amz-checksum-sha256"]
    }
    expose_headers  = ["ETag", "Content-Length"]
    max_age_seconds = 300
  }]
}

resource "cloudflare_dns_record" "api" {
  zone_id = var.cloudflare_zone_id
  name    = local.api_host
  type    = "CNAME"
  content = aws_cloudfront_distribution.api.domain_name
  proxied = false
  ttl     = 300
}

locals {
  web_environment = {
    VITE_API_BASE_URL         = "https://${local.api_host}/v1"
    VITE_COGNITO_CLIENT_ID    = aws_cognito_user_pool_client.web.id
    VITE_COGNITO_DOMAIN       = local.auth_origin
    VITE_COGNITO_REDIRECT_URI = local.callback_url
    VITE_EMAIL_OTP            = "false"
  }
}

resource "cloudflare_pages_project" "web" {
  account_id        = var.cloudflare_account_id
  name              = var.project_name
  production_branch = "main"
  # Direct Upload only: GitHub Actions deploys after protected environment approval.
  depends_on = [cloudflare_dns_record.api]
}

resource "cloudflare_pages_domain" "web" {
  account_id   = var.cloudflare_account_id
  project_name = cloudflare_pages_project.web.name
  name         = local.app_host
}

resource "cloudflare_dns_record" "web" {
  zone_id = var.cloudflare_zone_id
  name    = cloudflare_pages_domain.web.name
  type    = "CNAME"
  content = cloudflare_pages_project.web.subdomain
  proxied = true
  ttl     = 1
}
