# Reuse the existing account-wide GitHub OIDC provider; do not take
# ownership of a shared provider used by other repositories.
data "aws_iam_openid_connect_provider" "github" {
  count = var.enable_github_deployer ? 1 : 0
  url   = "https://token.actions.githubusercontent.com"
}

resource "aws_iam_role" "github" {
  count = var.enable_github_deployer ? 1 : 0
  name  = "${var.project_name}-github-release"
  assume_role_policy = jsonencode({
    Version = "2012-10-17"
    Statement = [{
      Effect    = "Allow"
      Principal = { Federated = data.aws_iam_openid_connect_provider.github[0].arn }
      Action    = "sts:AssumeRoleWithWebIdentity"
      Condition = {
        StringEquals = {
          "token.actions.githubusercontent.com:aud" = "sts.amazonaws.com"
          "token.actions.githubusercontent.com:sub" = "repo:${var.github_repository_identity}:environment:production"
        }
      }
    }]
  })
}

resource "aws_iam_role_policy" "release" {
  count = var.enable_github_deployer ? 1 : 0
  role  = aws_iam_role.github[0].id
  name  = "update-existing-function-code"
  policy = jsonencode({
    Version = "2012-10-17"
    Statement = [{
      Effect = "Allow"
      Action = ["lambda:GetFunctionConfiguration", "lambda:UpdateFunctionCode"]
      Resource = [
        aws_lambda_function.service["api"].arn,
        aws_lambda_function.service["maintenance"].arn,
        aws_lambda_function.presignup.arn
      ]
    }]
  })
}
