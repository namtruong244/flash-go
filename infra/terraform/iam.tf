locals {
  functions   = toset(["api", "maintenance", "presignup"])
  ssm_names   = ["ORIGIN_VERIFY", "AES_KEY", "R2_ACCESS_KEY_ID", "R2_SECRET_ACCESS_KEY", "WORKERS_AI_TOKEN", "PEXELS_API_KEY"]
  role_prefix = "arn:aws:ssm:ap-southeast-1:${data.aws_caller_identity.current.account_id}:parameter${local.ssm_prefix}"
}

resource "aws_cloudwatch_log_group" "lambda" {
  for_each          = local.functions
  name              = "/aws/lambda/${var.project_name}-${each.key}"
  retention_in_days = 7
}

resource "aws_iam_role" "lambda" {
  for_each = local.functions
  name     = "${var.project_name}-${each.key}"
  assume_role_policy = jsonencode({
    Version = "2012-10-17"
    Statement = [{
      Action    = "sts:AssumeRole"
      Effect    = "Allow"
      Principal = { Service = "lambda.amazonaws.com" }
    }]
  })
}

resource "aws_iam_role_policy" "logs" {
  for_each = local.functions
  name     = "function-logs"
  role     = aws_iam_role.lambda[each.key].id
  policy = jsonencode({
    Version = "2012-10-17"
    Statement = [{
      Effect   = "Allow"
      Action   = ["logs:CreateLogStream", "logs:PutLogEvents"]
      Resource = "${aws_cloudwatch_log_group.lambda[each.key].arn}:*"
    }]
  })
}

# The signup trigger has no database or parameter-store access.
resource "aws_iam_role_policy" "app" {
  for_each = toset(["api", "maintenance"])
  name     = "flash-go-storage"
  role     = aws_iam_role.lambda[each.key].id
  policy = jsonencode({
    Version = "2012-10-17"
    Statement = [
      {
        Effect = "Allow"
        Action = [
          "dynamodb:Query", "dynamodb:GetItem", "dynamodb:PutItem",
          "dynamodb:UpdateItem", "dynamodb:DeleteItem", "dynamodb:ConditionCheckItem"
        ]
        Resource = [aws_dynamodb_table.flash.arn, "${aws_dynamodb_table.flash.arn}/index/*"]
      },
      {
        Effect   = "Allow"
        Action   = ["ssm:GetParameters"]
        Resource = [for name in local.ssm_names : "${local.role_prefix}/${name}"]
      }
    ]
  })
}

resource "aws_iam_role_policy" "enumerate" {
  role = aws_iam_role.lambda["maintenance"].id
  name = "enumerate-pool-for-daily-purge"
  policy = jsonencode({
    Version = "2012-10-17"
    Statement = [{
      Effect   = "Allow"
      Action   = "cognito-idp:ListUsers"
      Resource = aws_cognito_user_pool.users.arn
    }]
  })
}
