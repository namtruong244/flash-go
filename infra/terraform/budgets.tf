# Account-wide notification only. AWS Budgets is not a hard spend cutoff.
resource "aws_budgets_budget" "monthly" {
  provider     = aws.edge
  name         = "flash-go-account-cost"
  budget_type  = "COST"
  limit_amount = "1.00"
  limit_unit   = "USD"
  time_unit    = "MONTHLY"

  notification {
    comparison_operator        = "GREATER_THAN"
    threshold                  = 100
    threshold_type             = "PERCENTAGE"
    notification_type          = "ACTUAL"
    subscriber_email_addresses = [var.budget_email]
  }
}
