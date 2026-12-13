#!/usr/bin/env python3
"""Compare the actual chi route inventory and in-process examples with OpenAPI.

From the repo root: python3 tools/verify_openapi.py
Requires the project's Go toolchain, Python >= 3.10, PyYAML and jsonschema >= 4.18.
The Go test suite uses a fresh in-memory tenant and no live provider credentials.
"""

import json
import os
import re
import subprocess
from pathlib import Path
from urllib.parse import parse_qs, unquote, urlsplit

import yaml
from jsonschema import Draft202012Validator, FormatChecker

ROOT = Path(__file__).resolve().parent.parent
SOURCE = ROOT / "specs/001-flash-go-app/contracts/openapi.yaml"
PREFIX = "FLASH_GO_FIXTURE "
METHODS = {"get", "post", "put", "patch", "delete", "trace", "options", "head"}


class UniqueKeys(yaml.SafeLoader):
    def construct_mapping(self, node, deep=False):
        mapping = super().construct_mapping(node, deep)
        if len(mapping) != len(node.value):
            raise ValueError(f"Duplicate mapping key at line {node.start_mark.line + 1}")
        return mapping


def normalize(value):
    # This 3.1 document still uses OpenAPI 3.0's nullable:true annotation.
    # Interpret that annotation explicitly; 2020-12 otherwise ignores it.
    if isinstance(value, list):
        return [normalize(v) for v in value]
    if not isinstance(value, dict):
        return value
    data = {k: normalize(v) for k, v in value.items()}
    if data.pop("nullable", False):
        return {"anyOf": [data, {"type": "null"}]}
    return data


def check_references(value, root):
    if isinstance(value, list):
        for child in value:
            check_references(child, root)
    if isinstance(value, dict):
        if "$ref" in value:
            pointer = value["$ref"]
            if not pointer.startswith("#/components/"):
                raise ValueError(f"Only local components are allowed: {pointer}")
            node = root
            for part in pointer[2:].split("/"):
                node = node[part.replace("~1", "/").replace("~0", "~")]
        for child in value.values():
            check_references(child, root)


def validators(spec):
    """Validate schema syntax, including handlers not making live provider calls."""
    if not spec["openapi"].startswith("3.1."):
        raise ValueError("The validators expect OpenAPI 3.1")
    check_references(spec, spec)
    for schema in spec["components"]["schemas"].values():
        Draft202012Validator.check_schema(schema)
    result = {}
    for path, entry in spec["paths"].items():
        for verb, op in entry.items():
            if verb not in METHODS:
                continue
            label = (verb.upper(), "/v1" + path)
            params = entry.get("parameters", []) + op.get("parameters", [])
            actual = {p["name"] for p in params if p["in"] == "path" and p.get("required")}
            if actual != set(re.findall(r"{([^}]+)}", path)):
                raise ValueError(f"{label}: incorrect path parameters")
            for param in params:
                Draft202012Validator.check_schema(param["schema"])
            if not any(str(k).startswith("2") for k in op["responses"]):
                raise ValueError(f"{label}: missing success status")
            for source in [op.get("requestBody", {}), *op["responses"].values()]:
                for content in source.get("content", {}).values():
                    Draft202012Validator.check_schema(content["schema"])
            result[label] = (op, params)
    return result


def fixtures():
    cmd = ["go", "test", "-count=1", "-v", "-run", "^TestOpenAPI", "./internal/httpapi"]
    result = subprocess.run(
        cmd, cwd=ROOT / "backend", text=True, stdout=subprocess.PIPE,
        env={**os.environ, "FLASH_GO_CONTRACT_FIXTURES": "1"},
    )
    lines = result.stdout.splitlines()
    if result.returncode:
        print("\n".join(line for line in lines if not line.startswith(PREFIX)))
        raise SystemExit(result.returncode)
    for line in lines:
        if line.startswith(PREFIX):
            yield json.loads(line[len(PREFIX):])


def check_example(spec, op, params, example):
    def validate(schema, data, part):
        # Local component refs are available to both inline and reusable schemas.
        target = {"components": spec["components"], "allOf": [schema]}
        rule = Draft202012Validator(target, format_checker=FormatChecker())
        for error in rule.iter_errors(data):
            raise ValueError(f"{part}{error.json_path[1:]}: {error.message[:300]}")

    status = example["status"]
    if not example["authenticated"]:
        secured = op.get("security", spec.get("security", []))
        if (status == 401) != bool(secured):
            raise ValueError("Bearer auth differs from declared operation security")
    else:
        url = urlsplit(example["url"])
        query = parse_qs(url.query, keep_blank_values=True)
        path_params = {
            key[1:-1]: unquote(value)
            for key, value in zip(example["route"].split("/"), url.path.split("/"), strict=True)
            if key.startswith("{")
        }
        for param in params:
            name = param["name"]
            if param["in"] == "path":
                value = path_params[name]
            elif param["in"] == "query":
                if name not in query and not param.get("required"):
                    continue
                value = query[name][0]
            else:
                continue
            if param["schema"].get("type") == "integer":
                value = int(value)
            validate(param["schema"], value, name)
        body = op.get("requestBody", {})
        if body.get("required") or example["request"] is not None:
            validate(body["content"]["application/json"]["schema"], example["request"], "request")

    if status >= 400:
        validate(spec["components"]["schemas"]["ErrorResponse"], example["response"], "error")
        return False
    response = op["responses"][str(status)]
    if "content" in response:
        schema = response["content"]["application/json"]["schema"]
        validate(schema, example["response"], "response")
        return True
    # Some v1 operations only specify a status code. Report separately.
    return False


def main():
    with SOURCE.open(encoding="utf-8") as source:
        spec = normalize(yaml.load(source, Loader=UniqueKeys))
    routes = validators(spec)
    probes, checked, success, schemas = set(), set(), set(), set()
    errors = []
    for example in fixtures():
        label = (example["method"], example["route"])
        if label not in routes:
            errors.append(f"{label}: unexpected operation")
            continue
        op, params = routes[label]
        if example["authenticated"]:
            checked.add(label)
        else:
            probes.add(label)
        if 200 <= example["status"] < 300:
            success.add(label)
        try:
            if check_example(spec, op, params, example):
                schemas.add(label)
        except (ValueError, KeyError, TypeError) as exc:
            errors.append(f"{label}: {exc}")
    for label in sorted(routes.keys() - probes):
        errors.append(f"{label}: missing route or unauthenticated check")
    for label, (op, _) in routes.items():
        if op.get("security", spec["security"]) and label not in checked:
            errors.append(f"{label}: no authenticated fixture")
    if errors:
        raise SystemExit("\n".join(errors))
    print(f"{len(probes)} operations checked against chi and auth policy.")
    print(f"{len(success)} successful operations ({len(schemas)} with declared JSON schemas).")
    if probes - success:
        print("Negative/disabled paths only: " + ", ".join(
            f"{method} {route}" for method, route in sorted(probes - success)))


if __name__ == "__main__":
    main()
