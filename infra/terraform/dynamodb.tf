# The exact same create-table document is exercised by DynamoDB Local.
locals {
  schema       = jsondecode(file("${path.module}/../dynamodb.json"))
  indexes      = { for i in local.schema.GlobalSecondaryIndexes : i.IndexName => i }
  total_reads  = local.schema.ProvisionedThroughput.ReadCapacityUnits + sum([for i in local.indexes : i.ProvisionedThroughput.ReadCapacityUnits])
  total_writes = local.schema.ProvisionedThroughput.WriteCapacityUnits + sum([for i in local.indexes : i.ProvisionedThroughput.WriteCapacityUnits])
}

resource "aws_dynamodb_table" "flash" {
  name                        = local.schema.TableName
  billing_mode                = local.schema.BillingMode
  hash_key                    = local.schema.KeySchema[0].AttributeName
  range_key                   = local.schema.KeySchema[1].AttributeName
  read_capacity               = local.schema.ProvisionedThroughput.ReadCapacityUnits
  write_capacity              = local.schema.ProvisionedThroughput.WriteCapacityUnits
  deletion_protection_enabled = true

  dynamic "attribute" {
    for_each = local.schema.AttributeDefinitions
    content {
      name = attribute.value.AttributeName
      type = attribute.value.AttributeType
    }
  }

  dynamic "global_secondary_index" {
    for_each = local.indexes
    content {
      name            = global_secondary_index.key
      projection_type = global_secondary_index.value.Projection.ProjectionType
      read_capacity   = global_secondary_index.value.ProvisionedThroughput.ReadCapacityUnits
      write_capacity  = global_secondary_index.value.ProvisionedThroughput.WriteCapacityUnits
      dynamic "key_schema" {
        for_each = global_secondary_index.value.KeySchema
        content {
          attribute_name = key_schema.value.AttributeName
          key_type       = key_schema.value.KeyType
        }
      }
    }
  }

  ttl {
    attribute_name = "ttl"
    enabled        = true
  }

  lifecycle {
    prevent_destroy = true
    precondition {
      condition     = local.schema.BillingMode == "PROVISIONED" && local.total_reads <= 25 && local.total_writes <= 25
      error_message = "DynamoDB base table and all indexes combined must stay within 25 RCU and 25 WCU."
    }
  }
}
