variable "domain" {
  type        = string
  description = "Cloudflare-managed zone apex (no protocol, path or trailing dot)."
  validation {
    condition     = can(regex("^[a-z0-9][a-z0-9.-]+[.][a-z]{2,}$", var.domain))
    error_message = "Expected a lower-case domain name, e.g. example.com."
  }
}

variable "cloudflare_account_id" {
  type = string
  validation {
    condition     = can(regex("^[0-9a-f]{32}$", var.cloudflare_account_id))
    error_message = "Use the 32 hexadecimal character account ID."
  }
}

variable "cloudflare_zone_id" {
  type = string
  validation {
    condition     = can(regex("^[0-9a-f]{32}$", var.cloudflare_zone_id))
    error_message = "Use the 32 hexadecimal character zone ID."
  }
}

variable "project_name" {
  type        = string
  description = "Globally unique lower-case prefix for the Pages and Cognito domains."
  validation {
    condition     = can(regex("^[a-z][a-z0-9-]{2,38}[a-z0-9]$", var.project_name))
    error_message = "Use 4–40 lower-case letters, numbers and internal hyphens."
  }
}

variable "google_client_id" {
  type        = string
  description = "Public Google OAuth web client ID. Secret is read from SSM."
}

variable "allowed_emails" {
  type        = set(string)
  description = "Nonempty personal allowlist. Explicitly opt in below to accept any verified account."
  validation {
    condition     = alltrue([for address in var.allowed_emails : can(regex("^[^, @]+@[^, @]+[.][^, @]+$", address))])
    error_message = "Supply valid email addresses."
  }
}

variable "open_registration" {
  type        = bool
  description = "Only set true with an empty allowed_emails set for an intentionally open deployment."
  default     = false
}

variable "budget_email" {
  type        = string
  description = "Recipient for the monthly USD 1 actual-cost alert."
}

variable "github_repository_identity" {
  type        = string
  description = "Exact immutable owner@id/repo@id GitHub OIDC subject segment."
  default     = "namtruong244@66022445/flash-go@1495195012"
  validation {
    condition     = can(regex("^[A-Za-z0-9-]+@[0-9]+/[A-Za-z0-9._-]+@[0-9]+$", var.github_repository_identity))
    error_message = "Use GitHub's immutable repository identity with both numeric IDs."
  }
}

variable "enable_r2_gc" {
  type        = bool
  description = "Opt into maintenance cleanup of unreferenced media after the grace period."
  default     = false
}

variable "enable_github_deployer" {
  type        = bool
  description = "Create the production release role. Requires the GitHub OIDC provider and protected GitHub environment."
  default     = false
}
