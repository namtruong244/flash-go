terraform {
  required_version = ">= 1.10.0, < 2.0.0"

  required_providers {
    aws = {
      source  = "hashicorp/aws"
      version = "~> 6.0"
    }
    cloudflare = {
      source  = "cloudflare/cloudflare"
      version = "~> 5.0"
    }
  }
}

provider "aws" {
  region = "ap-southeast-1"
}

# CloudFront only accepts ACM certificates from us-east-1.
provider "aws" {
  alias  = "edge"
  region = "us-east-1"
}

# Read CLOUDFLARE_API_TOKEN from the deployment environment, never a .tfvars file.
provider "cloudflare" {}

locals {
  api_host     = "api.${var.domain}"
  media_host   = "media.${var.domain}"
  app_host     = "app.${var.domain}"
  app_origin   = "https://${local.app_host}"
  ssm_prefix   = "/flash-go"
  build_dir    = "${path.module}/../build"
  callback_url = "${local.app_origin}/auth/callback"
}

data "aws_caller_identity" "current" {}

# These two values are consumed by provider APIs, not output. Protect state
# (see infra/README.md). Application-only keys never enter the Terraform graph.
data "aws_ssm_parameter" "google_secret" {
  name            = "${local.ssm_prefix}/GOOGLE_CLIENT_SECRET"
  with_decryption = true
}

data "aws_ssm_parameter" "origin" {
  name            = "${local.ssm_prefix}/ORIGIN_VERIFY"
  with_decryption = true
  lifecycle {
    postcondition {
      condition     = self.type == "SecureString" && length(self.value) >= 32
      error_message = "Use a random SecureString of at least 32 characters for origin verification."
    }
  }
}
