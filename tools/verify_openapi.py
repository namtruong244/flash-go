#!/usr/bin/env python3
"""Compare the actual chi route inventory and in-process examples with OpenAPI.

From the repo root: python3 tools/verify_openapi.py
Requires the project's Go toolchain, Python >= 3.10, PyYAML and jsonschema >= 4.18.
The Go test suite uses a fresh in-memory tenant, mocked provider transports
and no live credentials. R2 data operations are isolated in the storage tests.
"""

import json
import os
import re
import subprocess
from datetime import datetime
from pathlib import Path
from urllib.parse import parse_qs, unquote, urlsplit

import yaml
from jsonschema import Draft202012Validator, FormatChecker

ROOT = Path(__file__).resolve().parent.parent
SOURCE = ROOT / "specs/001-flash-go-app/contracts/openapi.yaml"
PREFIX = "FLASH_GO_FIXTURE "
METHODS = {"get", "post", "put", "patch", "delete", "trace", "options", "head"}


# These handlers use the dedicated S3 SDK client. A disabled/missing-object
# error here is deliberate. Removing any other successful example is a failure.
R2_OPERATIONS = {
    ("POST", "/v1/media/{mediaId}/complete"),
    ("POST", "/v1/media/search/images/import"),
    ("POST", "/v1/media/search/audio/import"),
}


# The base jsonschema package silently skips these two formats without
# optional dependencies. Check the shapes used by this API in minimal CI.
FORMATS = FormatChecker()


@FORMATS.checks("date-time", raises=ValueError)
def timestamp(value):
    if not isinstance(value, str):
        return True
    if not re.fullmatch(r"\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d+)?(?:Z|[+-]\d\d:\d\d)", value):
        return False
    # Python 3.10 cannot parse arbitrary subsecond precision (Go emits nanoseconds).
    whole_seconds = re.sub(r"\.\d+", "", value).replace("Z", "+00:00")
    return datetime.fromisoformat(whole_seconds).tzinfo is not None


@FORMATS.checks("uri", raises=ValueError)
def absolute_uri(value):
    if not isinstance(value, str):
        return True
    url = urlsplit(value)
    if re.search(r"\s", value):
        return False
    if url.scheme == "data":
        return "," in url.path
    return url.scheme in {"https", "http"} and bool(url.hostname)


class UniqueKeys(yaml.SafeLoader):
    def construct_mapping(self, node, deep=False):
        mapping = super().construct_mapping(node, deep)
        if len(mapping) != len(node.value):
            raise ValueError(f"Duplicate mapping key at line {node.start_mark.line + 1}")
        return mapping


def check_references(value, root):
    if isinstance(value, list):
        for child in value:
            check_references(child, root)
    if isinstance(value, dict):
        if "nullable" in value:
            raise ValueError("Use an explicit null type instead of the OpenAPI 3.0 nullable annotation")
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
    schemes = spec["components"]["securitySchemes"]
    if schemes["CognitoBearerAuth"]["scheme"] != "bearer":
        raise ValueError("Expected Cognito bearer tokens")
    if (schemes["DeviceSession"]["in"], schemes["DeviceSession"]["name"]) != ("header", "X-Device-Session-Id"):
        raise ValueError("Expected device session header")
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
            successful = [v for k, v in op["responses"].items() if str(k).startswith("2")]
            if not successful or any("schema" not in v.get("content", {}).get("application/json", {})
                                     for v in successful):
                raise ValueError(f"{label}: missing success status or application/json schema")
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
        rule = Draft202012Validator(target, format_checker=FORMATS)
        for error in rule.iter_errors(data):
            raise ValueError(f"{part}{error.json_path[1:]}: {error.message[:300]}")

    status = example["status"]
    security = op.get("security", spec["security"])
    if example["probe"] == "bearer":
        if (status == 401) != bool(security):
            raise ValueError("Bearer auth differs from declared operation security")
    elif example["probe"] == "device":
        if security != [{"CognitoBearerAuth": [], "DeviceSession": []}] or status != 401:
            raise ValueError("Device-session gate differs from declared operation security")
    else:
        if bool(security) != example["authenticated"]:
            raise ValueError("Fixture authentication differs from declared operation security")
        if security and not example["device"] and security != [{"CognitoBearerAuth": []}]:
            raise ValueError("Request must include a device session")
        url = urlsplit(example["url"])
        query = parse_qs(url.query, keep_blank_values=True)
        path_params = {
            key[1:-1]: unquote(value)
            for key, value in zip(example["route"].split("/"), url.path.split("/"), strict=True)
            if key.startswith("{")
        }
        declared_headers = {p["name"] for p in params if p["in"] == "header"}
        for name, value in example["headers"].items():
            if value and name not in declared_headers:
                raise ValueError(f"Undocumented request header: {name}")
        for param in params:
            name = param["name"]
            if param["in"] == "path":
                value = path_params[name]
            elif param["in"] == "header":
                value = example["headers"].get(name, "")
                if not value and not param.get("required"):
                    continue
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
        response = op["responses"].get(str(status))
        if response and "$ref" in response:
            response = spec["components"]["responses"][response["$ref"].split("/")[-1]]
        schema = (response["content"]["application/json"]["schema"] if response
                  else spec["components"]["schemas"]["ErrorResponse"])
        validate(schema, example["response"], "error")
        return False
    response = op["responses"][str(status)]
    schema = response["content"]["application/json"]["schema"]
    validate(schema, example["response"], "response")
    return True


def main():
    with SOURCE.open(encoding="utf-8") as source:
        spec = yaml.load(source, Loader=UniqueKeys)
    routes = validators(spec)
    probes, session_checks, checked, success = set(), set(), set(), set()
    negative = 0
    errors = []
    for example in fixtures():
        label = (example["method"], example["route"])
        if label not in routes:
            errors.append(f"{label}: unexpected operation")
            continue
        op, params = routes[label]
        if example["probe"] == "bearer":
            probes.add(label)
        elif example["probe"] == "device":
            session_checks.add(label)
        else:
            checked.add(label)
            negative += int(example["status"] >= 400)
        try:
            if check_example(spec, op, params, example):
                success.add(label)
        except (ValueError, KeyError, TypeError) as exc:
            errors.append(f"{label}: {exc}")
    for label in sorted(routes.keys() - probes):
        errors.append(f"{label}: missing route or unauthenticated check")
    for label, (op, _) in routes.items():
        if any("DeviceSession" in req for req in op.get("security", spec["security"])) and label not in session_checks:
            errors.append(f"{label}: no session guard check")
        if label not in checked:
            errors.append(f"{label}: no request example beyond auth checks")
        elif label not in success and label not in R2_OPERATIONS:
            errors.append(f"{label}: no successful response example")
    if errors:
        raise SystemExit("\n".join(errors))
    print(f"{len(probes)} operations checked against chi and auth policy; {len(session_checks)} device guards.")
    print(f"{len(success)} operations with valid success schemas (offline, including mocked providers).")
    print(f"{negative} additional error responses validated.")
    if probes - success:
        print("Negative/disabled paths only: " + ", ".join(
            f"{method} {route}" for method, route in sorted(probes - success)))


if __name__ == "__main__":
    main()
