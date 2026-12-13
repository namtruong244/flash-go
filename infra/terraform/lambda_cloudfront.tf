resource "aws_lambda_function" "presignup" {
  function_name    = "${var.project_name}-presignup"
  role             = aws_iam_role.lambda["presignup"].arn
  architectures    = ["arm64"]
  runtime          = "provided.al2023"
  handler          = "bootstrap"
  memory_size      = 128
  timeout          = 5
  filename         = "${local.build_dir}/presignup.zip"
  source_code_hash = filebase64sha256("${local.build_dir}/presignup.zip")
  environment {
    variables = { ALLOWED_EMAILS = local.allowlist }
  }
  lifecycle {
    ignore_changes = [source_code_hash]
    precondition {
      condition     = var.open_registration == (length(var.allowed_emails) == 0)
      error_message = "Set a personal email allowlist, or explicitly opt into open registration."
    }
  }
  depends_on = [aws_iam_role_policy.logs]
}

resource "aws_lambda_function" "service" {
  for_each = {
    api         = { zip = "lambda", timeout = 55 }
    maintenance = { zip = "maintenance", timeout = 300 }
  }
  function_name    = "${var.project_name}-${each.key}"
  role             = aws_iam_role.lambda[each.key].arn
  architectures    = ["arm64"]
  runtime          = "provided.al2023"
  handler          = "bootstrap"
  memory_size      = 512
  timeout          = each.value.timeout
  filename         = "${local.build_dir}/${each.value.zip}.zip"
  source_code_hash = filebase64sha256("${local.build_dir}/${each.value.zip}.zip")
  environment {
    variables = {
      R2_GC_ENABLED        = tostring(each.key == "maintenance" && var.enable_r2_gc)
      DYNAMODB_TABLE       = aws_dynamodb_table.flash.name
      SSM_PREFIX           = local.ssm_prefix
      COGNITO_USER_POOL_ID = aws_cognito_user_pool.users.id
      COGNITO_CLIENT_ID    = aws_cognito_user_pool_client.web.id
      COGNITO_DOMAIN       = local.auth_origin
      ALLOWED_EMAILS       = local.allowlist
      ALLOWED_ORIGIN       = local.app_origin
      R2_BUCKET            = cloudflare_r2_bucket.media.name
      R2_PRIVATE_BUCKET    = cloudflare_r2_bucket.private.name
      MEDIA_BASE_URL       = "https://${local.media_host}"
      R2_ACCOUNT_ID        = var.cloudflare_account_id
    }
  }
  lifecycle {
    ignore_changes = [source_code_hash]
  }
  depends_on = [aws_iam_role_policy.app, aws_iam_role_policy.logs, aws_iam_role_policy.enumerate]
}

# The pinned AWS provider attaches the two invoke permissions for NONE.
# The Go middleware, not Lambda URL CORS, owns all Access-Control-* headers.
resource "aws_lambda_function_url" "api" {
  function_name      = aws_lambda_function.service["api"].function_name
  authorization_type = "NONE"
}

resource "aws_acm_certificate" "api" {
  provider          = aws.edge
  domain_name       = local.api_host
  validation_method = "DNS"
  lifecycle {
    create_before_destroy = true
  }
}

resource "cloudflare_dns_record" "acm" {
  zone_id = var.cloudflare_zone_id
  name    = trimsuffix(one(aws_acm_certificate.api.domain_validation_options).resource_record_name, ".")
  content = trimsuffix(one(aws_acm_certificate.api.domain_validation_options).resource_record_value, ".")
  type    = "CNAME"
  ttl     = 300
  proxied = false
}

resource "aws_acm_certificate_validation" "api" {
  provider                = aws.edge
  certificate_arn         = aws_acm_certificate.api.arn
  validation_record_fqdns = [cloudflare_dns_record.acm.name]
}

data "aws_cloudfront_cache_policy" "uncached" {
  name = "Managed-CachingDisabled"
}

# Forward Authorization, query strings and device-session headers. Force the
# origin Host to the Function URL rather than the viewer's api.<domain>.
data "aws_cloudfront_origin_request_policy" "api" {
  name = "Managed-AllViewerExceptHostHeader"
}

resource "aws_cloudfront_distribution" "api" {
  enabled         = true
  is_ipv6_enabled = true
  aliases         = [local.api_host]
  http_version    = "http2and3"
  origin {
    domain_name = split("/", aws_lambda_function_url.api.function_url)[2]
    origin_id   = "flash-go-api"
    custom_header {
      name  = "X-Origin-Verify"
      value = data.aws_ssm_parameter.origin.value
    }
    custom_origin_config {
      http_port              = 80
      https_port             = 443
      origin_protocol_policy = "https-only"
      origin_ssl_protocols   = ["TLSv1.2"]
      origin_read_timeout    = 60
    }
  }
  default_cache_behavior {
    target_origin_id         = "flash-go-api"
    viewer_protocol_policy   = "https-only"
    allowed_methods          = ["GET", "HEAD", "OPTIONS", "PUT", "PATCH", "POST", "DELETE"]
    cached_methods           = ["GET", "HEAD"]
    cache_policy_id          = data.aws_cloudfront_cache_policy.uncached.id
    origin_request_policy_id = data.aws_cloudfront_origin_request_policy.api.id
    compress                 = true
  }
  restrictions {
    geo_restriction {
      restriction_type = "none"
    }
  }
  viewer_certificate {
    acm_certificate_arn      = aws_acm_certificate_validation.api.certificate_arn
    ssl_support_method       = "sni-only"
    minimum_protocol_version = "TLSv1.2_2021"
  }
}

resource "aws_iam_role" "scheduler" {
  name = "${var.project_name}-scheduler"
  assume_role_policy = jsonencode({
    Version = "2012-10-17"
    Statement = [{
      Effect    = "Allow"
      Principal = { Service = "scheduler.amazonaws.com" }
      Action    = "sts:AssumeRole"
      Condition = {
        StringEquals = { "aws:SourceAccount" = data.aws_caller_identity.current.account_id }
        ArnEquals    = { "aws:SourceArn" = aws_scheduler_schedule_group.maintenance.arn }
      }
    }]
  })
}

resource "aws_iam_role_policy" "scheduler" {
  name = "run-maintenance"
  role = aws_iam_role.scheduler.id
  policy = jsonencode({
    Version = "2012-10-17"
    Statement = [{
      Effect   = "Allow"
      Action   = "lambda:InvokeFunction"
      Resource = aws_lambda_function.service["maintenance"].arn
    }]
  })
}

resource "aws_scheduler_schedule_group" "maintenance" {
  name = "${var.project_name}-daily"
}

resource "aws_scheduler_schedule" "maintenance" {
  name                         = "${var.project_name}-purge"
  group_name                   = aws_scheduler_schedule_group.maintenance.name
  schedule_expression          = "cron(15 2 * * ? *)"
  schedule_expression_timezone = "Asia/Ho_Chi_Minh"
  flexible_time_window {
    mode = "OFF"
  }
  target {
    arn      = aws_lambda_function.service["maintenance"].arn
    role_arn = aws_iam_role.scheduler.arn
    input    = jsonencode({ kind = "daily" })
    retry_policy {
      maximum_retry_attempts       = 2
      maximum_event_age_in_seconds = 3600
    }
  }
  depends_on = [aws_iam_role_policy.scheduler]
}
